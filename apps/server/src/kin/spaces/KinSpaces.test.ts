// @effect-diagnostics globalDate:off -- fixed invented dates.
// Loaded first: the chat and trigger modules import each other.
import "../chat/KinChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  KinChatError,
  KinOrgId,
  KinPersonId,
  KinSpaceBody,
  KinSpaceBodyRead,
  KinSpaceSetInput,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import * as RefreshHub from "../chat/KinRefreshHub.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as KinImport from "../work/KinImport.ts";
import * as KinRecords from "../work/KinRecords.ts";
import * as Money from "../work/ownerMoney.ts";
import * as MoneyAnswers from "../work/ownerMoneyAnswers.ts";
import * as KinSpaces from "./KinSpaces.ts";
import { KIN_SPACE_PRESETS } from "./presets.ts";

// Money's home as a stored space: one definition, changed only by the owner level over the revision
// read, drawn per viewer from that viewer's own reads and kept live. Invented org, people, amounts.

const orgId = KinOrgId.make("org");
const ownerId = KinPersonId.make("owner");
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const created = "2026-01-01T00:00:00.000Z";
const DAY = 86_400_000;
const decodeSetInput = Schema.decodeUnknownEffect(KinSpaceSetInput);
const writeBody = Schema.decodeUnknownExit(KinSpaceBody);
const readBody = Schema.decodeUnknownSync(KinSpaceBodyRead);
const day = (offset: number) => new Date(NOW + offset * DAY).toISOString().slice(0, 10);

/** The four roles: owner, co-owner, a lead (of the project) and members with and without Money. */
const PEOPLE = [
  ["owner", "owner", 0],
  ["cora", "co_owner", 0],
  ["dev", "member", 0],
  ["mate", "member", 1],
  ["zed", "member", 0],
] as const;
type Who = (typeof PEOPLE)[number][0];
const as = (who: Who): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId, personId: KinPersonId.make(who) },
];
const ownerWriter = {
  actor: { _tag: "person" as const, personId: ownerId },
  via: "owner" as const,
};

const identity = Layer.mock(KinIdentity)({
  owner: { _tag: "person" as const, orgId, personId: ownerId },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const gate = Layer.mock(KinLevelGate)({
  ask: () => Effect.fail(new KinChatError({ reason: "unavailable", message: "No chat here." })),
});
const testLayer = KinImport.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(KinRecords.layer, identity, gate)),
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-spaces-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  withFixtureClock(NOW),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Studio', ${created})`;
  yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [who, access, money] of PEOPLE)
    yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access,
        sees_docs, sees_clients, sees_money)
      VALUES (${who}, ${orgId}, ${who}, ${who}, ${created}, ${access}, 1, 1, ${money})`;
  const lines: Array<unknown> = [
    {
      format: "kin-import",
      version: 1,
      batch: "spaces",
      source: "spaces test",
      lists: [
        { list: "invoices", template: "invoices" },
        { list: "expenses", template: "expenses" },
      ],
    },
    { client: { source: "c0", name: "Invented Client", createdAt: day(-90) } },
    { project: { source: "p0", name: "Invented Project", client: "c0", createdAt: day(-60) } },
  ];
  for (let i = 0; i < 3; i++)
    lines.push({
      entry: {
        source: `i${i}`,
        list: "invoices",
        title: `Invoice ${i + 1}`,
        client: "c0",
        ...(i === 0 ? { project: "p0" } : {}),
        state: "waiting",
        date: day(-20 * i),
        due: day(-20 * i + 10),
        amount: `${10_000 + i * 1_000}.00`,
        number: `SP/${i + 1}`,
        createdAt: day(-20 * i),
      },
    });
  yield* (yield* KinImport.KinImport).apply(
    orgId,
    ownerId,
    Stream.fromIterable(lines.map((line) => JSON.stringify(line))),
  );
  // Dev leads the project, so Money reaches him for its invoice and nothing else.
  const [project] = yield* sql<{ key: string }>`SELECT key FROM kin_records
    WHERE org_id = ${orgId} AND register_id = 'projects'`;
  yield* (yield* KinRecords.KinRecords).update(orgId, ownerWriter, project!.key, {
    owner: { _tag: "person", personId: KinPersonId.make("dev") },
  });
});

const money = { orgId, space: "money" as const };
/** A read as its own RPC answers this viewer: the value, or null when it refuses them. */
const own = <A, R>(read: Effect.Effect<A, KinChatError, R>) =>
  read.pipe(
    Effect.map((value): A | null => value),
    Effect.catchIf(
      (error) => error.reason === "not_allowed",
      () => Effect.succeed(null),
    ),
  );
const settledJson = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value ?? null, (key, inner: unknown) =>
      key === "asOf" || key === "expected" ? undefined : inner,
    ),
  ) as unknown;
const owedOf = (view: KinSpaceView) => view.data.summary?.owed.total ?? null;

describe("Money as a space", () => {
  it.effect(
    "draws each role exactly its own reads: absent where its read refuses, never more",
    () =>
      Effect.gen(function* () {
        yield* seed;
        for (const [who] of PEOPLE) {
          const people = as(who);
          const view = yield* KinSpaces.view(people, money);
          const reads = {
            summary: yield* own(Money.money(people, { orgId, upcomingRows: false })),
            cash: yield* own(MoneyAnswers.cash(people, { orgId })),
            outlook: yield* own(MoneyAnswers.outlook(people, { orgId })),
            lists: yield* own(Money.lists(people, { orgId })),
          };
          for (const part of ["summary", "cash", "outlook", "lists"] as const)
            assert.deepStrictEqual(
              settledJson(view.data[part]),
              settledJson(reads[part]),
              `${who}: ${part} is what their own read gives`,
            );
        }
        // The roles differ as Money does today: the bank only at owner level; a lead sees his one
        // project's invoice; a member with the Money place sees money; one without sees none.
        const at = (who: Who) => KinSpaces.view(as(who), money);
        assert.isDefined((yield* at("owner")).data.cash);
        assert.isDefined((yield* at("cora")).data.cash);
        assert.isUndefined((yield* at("dev")).data.cash);
        assert.isUndefined((yield* at("mate")).data.cash);
        assert.isUndefined((yield* at("zed")).data.summary);
        assert.strictEqual((yield* at("dev")).data.summary?.owed.invoices, 1);
        assert.strictEqual((yield* at("owner")).data.summary?.owed.invoices, 3);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a definition grants nothing and presses nothing", () =>
    Effect.gen(function* () {
      yield* seed;
      // Keys that try to widen who sees a block, or to act, are not in the kit: decoding drops them.
      const widened = yield* decodeSetInput({
        ...money,
        rev: 0,
        body: {
          name: "Money",
          audience: { roles: ["member"] },
          blocks: [
            {
              id: "bank",
              type: "figure",
              of: "bank.balance",
              audience: ["member"],
              access: "owner_level",
            },
            { id: "recent", type: "list", of: "bank.recent", grant: "kin.work.cash" },
          ],
        },
      });
      assert.notProperty(widened.body, "audience");
      assert.notProperty(widened.body.blocks[0], "audience");
      assert.notProperty(widened.body.blocks[0], "access");
      yield* KinSpaces.set(as("owner"), widened);
      for (const who of ["dev", "mate", "zed"] as const) {
        const view = yield* KinSpaces.view(as(who), money);
        assert.isUndefined(view.data.cash, `${who} gets no bank figure from a definition`);
      }
      // A block that would act is no block: refused on write, and read back as one to update for.
      for (const actor of [
        { id: "pay", type: "actions", verbs: ["recordPayment"] },
        { id: "pay", type: "button", rpc: "kin.work.recordPayment" },
        { id: "ok", type: "figure", of: "approvals.confirm" },
      ]) {
        const written = writeBody({ name: "Money", blocks: [actor] });
        assert.isTrue(Exit.isFailure(written), `${actor.type} can't be written`);
      }
      const read = readBody({
        name: "Money",
        blocks: [{ id: "pay", type: "actions", verbs: ["recordPayment"] }],
      });
      assert.deepStrictEqual(read.blocks, [{ id: "pay", type: "actions" }]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("changes only by the owner level, over the revision read, every version kept", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const preset = KIN_SPACE_PRESETS.money;
      const renamed = {
        ...preset,
        blocks: preset.blocks.map((block) =>
          block.id === "owed" ? { ...block, title: "Owed either way" } : block,
        ),
      };
      for (const who of ["dev", "mate", "zed"] as const) {
        const refused = yield* Effect.flip(
          KinSpaces.set(as(who), { ...money, rev: 0, body: renamed }),
        );
        assert.strictEqual(refused.reason, "not_allowed", `${who} may not change a space`);
      }
      assert.deepStrictEqual(
        yield* KinSpaces.set(as("cora"), { ...money, rev: 0, body: renamed }),
        {
          rev: 1,
        },
      );
      const stale = yield* Effect.flip(
        KinSpaces.set(as("owner"), { ...money, rev: 0, body: preset }),
      );
      assert.strictEqual(stale.reason, "conflict");
      yield* KinSpaces.set(as("owner"), { ...money, rev: 1, body: preset, why: "undo the rename" });
      const versions = yield* sql<{ rev: number; setBy: string; why: string | null }>`SELECT rev,
          set_by AS "setBy", why FROM kin_definition_versions ORDER BY rev`;
      assert.deepStrictEqual(versions, [
        { rev: 1, setBy: "cora", why: null },
        { rev: 2, setBy: "owner", why: "undo the rename" },
      ]);
      const now = yield* KinSpaces.definition(orgId, "money");
      assert.strictEqual(now.rev, 2);
      assert.deepStrictEqual(now.body, preset);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("reads only what its shown blocks name", () =>
    Effect.gen(function* () {
      yield* seed;
      const preset = KIN_SPACE_PRESETS.money;
      const noBank = {
        ...preset,
        blocks: preset.blocks.map((block) =>
          block.type === "figure" || block.type === "list"
            ? { ...block, hidden: true as const }
            : block,
        ),
      };
      yield* KinSpaces.set(as("owner"), { ...money, rev: 0, body: noBank });
      const view = yield* KinSpaces.view(as("owner"), money);
      assert.isUndefined(view.data.cash, "no shown block reads the bank");
      assert.isDefined(view.data.summary);
      assert.isDefined(view.data.outlook);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an entry changed moves the figure on an open space, with no model and no wake", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const records = yield* KinRecords.KinRecords;
      const heard = yield* Queue.unbounded<KinSpaceView>();
      yield* KinSpaces.subscribe(as("owner"), money).pipe(
        Stream.take(3),
        Stream.runForEach((view) => Queue.offer(heard, view)),
        Effect.forkScoped,
      );
      const settle = TestClock.adjust(
        Duration.sum(RefreshHub.KIN_REFRESH_SETTLE, Duration.millis(100)),
      );
      yield* settle;
      const first = yield* Queue.take(heard);
      assert.deepStrictEqual(owedOf(first), [{ minor: 3_300_000, currency: "INR" }]);
      const wakeups = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM kin_wakeups`;

      const now = yield* Clock.currentTimeMillis;
      const [client] = yield* sql<{ id: string }>`SELECT record_id AS id FROM kin_records
        WHERE org_id = ${orgId} AND register_id = 'clients'`;
      yield* records.create(orgId, ownerWriter, {
        list: "invoices",
        title: "Invented invoice added",
        owner: { _tag: "person", personId: ownerId },
        state: "waiting",
        amount: { minor: 500_000, currency: "INR" },
        dateAt: now - DAY / 2,
        dueAt: now + 10 * DAY,
        partyId: client!.id,
        fields: { number: "SP/new" },
        originKey: "spaces:invoice:added",
      });
      yield* settle;
      const second = yield* Queue.take(heard);
      assert.deepStrictEqual(owedOf(second), [{ minor: 3_800_000, currency: "INR" }]);
      assert.strictEqual(second.data.summary?.owed.invoices, 4);

      // The definition changes: the open space hears it with no rebuild of anything.
      yield* KinSpaces.set(as("owner"), {
        ...money,
        rev: 0,
        body: {
          ...KIN_SPACE_PRESETS.money,
          blocks: KIN_SPACE_PRESETS.money.blocks.toReversed(),
        },
      });
      yield* settle;
      const third = yield* Queue.take(heard);
      assert.strictEqual(third.definition.rev, 1);
      assert.strictEqual(third.definition.body.blocks[0]?.id, "more");
      const after = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM kin_wakeups`;
      assert.deepStrictEqual(after, wakeups, "no agent woke for a figure");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );
});
