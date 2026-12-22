// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonListDefineInput,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as AvalonRecords from "./AvalonRecords.ts";
import * as OwnerMoney from "./ownerMoney.ts";
import { listDef, proposalFor } from "./registers.ts";

const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("owner");
const coraId = AvalonPersonId.make("cora");
const zoyaId = AvalonPersonId.make("zoya");
const at = "2026-11-11T00:00:00.000Z";
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const as = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];

const touched: Array<string> = [];
const layer = Layer.mergeAll(
  AvalonRecords.layer,
  AvalonShell.layer,
  Layer.mock(AvalonIdentity)({
    owner: { _tag: "person" as const, orgId, personId: ownerId },
    isAgentThread: () => false,
    isLeadThread: () => false,
  }),
  Layer.succeed(AvalonRefreshObserver)({
    touch: (_orgId, topic) => Effect.sync(() => void touched.push(topic)),
  }),
).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-list-new-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

/** The owner, a co-owner and a member. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  touched.length = 0;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', ${at}, 'owner'),
      (${coraId}, ${orgId}, 'cora', 'Cora', ${at}, 'co_owner'),
      (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
  yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('s-zoya', ${orgId}, ${zoyaId}, ${at})`;
  yield* scopesNamed(orgId);
});

const leave: AvalonListDefineInput = {
  orgId,
  name: "Leave requests",
  fields: [
    { label: "Starts", type: "date" },
    { label: "Kind", type: "choice", choices: ["Sick", "Holiday"] },
  ],
  categories: ["Design"],
};

const refusal = <A, R>(effect: Effect.Effect<A, AvalonChatError, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.message));

describe("a list made with New list", () => {
  it.effect("is created at once from the owner's tap, with no proposal card", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const visibility = {
        place: "docs" as const,
        contactFields: ["kind"],
        requiresBooks: false,
        neverTeam: true,
      };
      const rollups = [{ name: "days", from: "attendance", via: "request" }];
      const input = { ...leave, visibility, rollups };
      yield* Effect.flip(OwnerMoney.defineList(as(zoyaId), input));
      const made = yield* OwnerMoney.defineList(as(ownerId), input);
      assert.deepStrictEqual(made.visibility, visibility);
      assert.deepStrictEqual(made.rollups, rollups);
      assert.strictEqual(made.list, "leave_requests");
      assert.strictEqual(made.name, "Leave requests");
      assert.strictEqual(made.prefix, "LEA");
      assert.deepStrictEqual(
        made.fields.map((field) => [field.key, field.type, field.choices ?? null]),
        [
          ["starts", "date", null],
          ["kind", "choice", ["Sick", "Holiday"]],
        ],
      );
      assert.deepStrictEqual(made.categories, ["Design"]);
      assert.isFalse(made.amount);
      assert.strictEqual((yield* listDef(orgId, "leave_requests"))?.name, "Leave requests");
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_list_proposals`, 0);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_widgets`, 0);
      assert.include(touched, "workLists");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "register settings require an owner and a current list revision, including explicit false",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const input = { ...leave, team: true, discussion: true, steps: true };
        yield* Effect.flip(OwnerMoney.defineList(as(zoyaId), input));
        const { list, rev } = yield* OwnerMoney.defineList(as(ownerId), input);
        const update = { orgId, list, rev, steps: false };
        yield* Effect.flip(OwnerMoney.updateList(as(zoyaId), update));
        const changed = yield* OwnerMoney.updateList(as(coraId), update);
        assert.isFalse(changed.steps);
        assert.isTrue(changed.discussion);
        assert.strictEqual(changed.rev, rev + 1);
        assert.strictEqual(
          (yield* Effect.flip(OwnerMoney.updateList(as(ownerId), { ...update, steps: true })))
            .reason,
          "conflict",
        );
        assert.isFalse((yield* listDef(orgId, list))?.steps);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a completed entry still makes Archive owner-only even with zero open entries", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* AvalonRecords.AvalonRecords;
      const { list, rev } = yield* OwnerMoney.defineList(as(zoyaId), leave);
      const read = OwnerMoney.lists(as(zoyaId), { orgId }).pipe(
        Effect.map(({ lists }) => lists.find((def) => def.list === list)),
      );
      const empty = yield* read;
      const actor = { _tag: "person" as const, personId: zoyaId };
      const writer = { actor, via: "owner" as const, teammate: true };
      const { row } = yield* records.create(orgId, writer, {
        list,
        title: "Friday leave",
        owner: actor,
        originKey: "leave-friday",
      });
      const open = yield* read;
      yield* records.update(orgId, writer, row.key, { state: "done" });
      const done = yield* read;
      assert.strictEqual(done?.open, 0);
      assert.isFalse(done?.canArchive);
      assert.isTrue(empty?.canArchive);
      assert.isFalse(open?.canArchive);
      const archive = { orgId, list, rev, archived: true };
      assert.strictEqual(
        yield* refusal(OwnerMoney.updateList(as(zoyaId), archive)),
        "Only an owner can archive a list that has entries.",
      );
      assert.isNotNull((yield* OwnerMoney.updateList(as(coraId), archive)).archivedAt);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("is the co-owner's to make too", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* OwnerMoney.defineList(as(coraId), {
        orgId,
        name: "Equipment",
        fields: [{ label: "Serial", type: "text" }],
        amount: true,
      });
      assert.strictEqual(made.list, "equipment");
      assert.isTrue(made.amount);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "lets a teammate define and change a team list, while keeping money, privacy and non-empty archive owner-level",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const records = yield* AvalonRecords.AvalonRecords;
        // Even with no Money place and no lists yet, Lists opens for a teammate.
        assert.deepStrictEqual((yield* OwnerMoney.lists(as(zoyaId), { orgId })).lists, []);

        const made = yield* OwnerMoney.defineList(as(zoyaId), leave);
        assert.strictEqual(made.list, "leave_requests");
        assert.isTrue(made.team);
        assert.isFalse(made.amount);
        assert.deepStrictEqual(
          (yield* OwnerMoney.lists(as(zoyaId), { orgId })).lists.map((one) => one.list),
          ["leave_requests"],
        );

        // Teammate can rename, relabel, retire/restore non-money fields, and archive when empty.
        const renamed = yield* OwnerMoney.updateList(as(zoyaId), {
          orgId,
          list: made.list,
          rev: made.rev,
          name: "Time off",
          retireFields: ["starts"],
        });
        assert.strictEqual(renamed.name, "Time off");
        assert.isTrue(renamed.fields.find((one) => one.key === "starts")?.retired);

        const archivedEmpty = yield* OwnerMoney.updateList(as(zoyaId), {
          orgId,
          list: made.list,
          rev: renamed.rev,
          archived: true,
        });
        assert.isNotNull(archivedEmpty.archivedAt);
        const restored = yield* OwnerMoney.updateList(as(zoyaId), {
          orgId,
          list: made.list,
          rev: archivedEmpty.rev,
          archived: false,
        });
        assert.isNull(restored.archivedAt);

        // Once the list has an entry, archiving it stays owner-level.
        yield* records.create(
          orgId,
          { actor: { _tag: "person", personId: zoyaId }, via: "owner", teammate: true },
          {
            list: made.list,
            title: "Zoya out Friday",
            owner: { _tag: "person", personId: zoyaId },
            originKey: "leave-1",
          },
        );
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.updateList(as(zoyaId), {
              orgId,
              list: made.list,
              rev: restored.rev,
              archived: true,
            }),
          ),
          "Only an owner can archive a list that has entries.",
        );
        // Changing who sees the list stays owner-level.
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.updateList(as(zoyaId), {
              orgId,
              list: made.list,
              rev: restored.rev,
              team: false,
            }),
          ),
          "Only an owner can change who sees a list.",
        );

        // Money columns, amounts, currency and private lists stay owner-level.
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.defineList(as(zoyaId), {
              orgId,
              name: "Travel spend",
              fields: [],
              amount: true,
            }),
          ),
          "Only an owner can make a list with amounts or money fields.",
        );
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.defineList(as(zoyaId), {
              orgId,
              name: "Vendor quotes",
              fields: [{ label: "Price", type: "money" }],
            }),
          ),
          "Only an owner can make a list with amounts or money fields.",
        );
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.defineList(as(zoyaId), {
              orgId,
              name: "Private notes",
              fields: [],
              team: false,
            }),
          ),
          "Only an owner can make a private list.",
        );
        // Retiring a money field on an owner-shared list stays owner-level.
        const priced = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "Gear",
          fields: [{ label: "Cost", type: "money" }],
          amount: true,
        });
        const sharedPriced = yield* OwnerMoney.updateList(as(ownerId), {
          orgId,
          list: priced.list,
          rev: priced.rev,
          team: true,
        });
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.updateList(as(zoyaId), {
              orgId,
              list: sharedPriced.list,
              rev: sharedPriced.rev,
              retireFields: ["cost"],
            }),
          ),
          "Only an owner can change a list's money or private fields.",
        );
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.updateList(as(zoyaId), {
              orgId,
              list: sharedPriced.list,
              rev: sharedPriced.rev,
              payments: true,
            }),
          ),
          "Only an owner can change a list's payment settings.",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuses a taken name and Avalon Flow's own lists, and picks a free prefix automatically",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const first = yield* OwnerMoney.defineList(as(ownerId), leave);
        assert.strictEqual(first.prefix, "LEA");
        assert.match(
          yield* refusal(OwnerMoney.defineList(as(ownerId), leave)),
          /^There is already a list called Leave requests\. Choose another name\.$/,
        );
        const leads = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "Leads",
          fields: [],
        });
        assert.strictEqual(leads.list, "leads");
        assert.strictEqual(leads.prefix, "LEAD");
        const lea = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "Lea",
          fields: [],
        });
        assert.strictEqual(lea.prefix, "LEA2");
        const builtInClash = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "W 2",
          fields: [],
        });
        assert.strictEqual(builtInClash.prefix, "W2");
        // `F-…` is a file in Files: no list takes that prefix, asked for or picked.
        const fleet = yield* OwnerMoney.defineList(as(ownerId), { orgId, name: "F 9", fields: [] });
        assert.strictEqual(fleet.prefix, "F2");
        assert.strictEqual(
          (yield* Effect.flip(proposalFor(orgId, { name: "Fx", prefix: "F", fields: [] }))).message,
          "The key prefix F is Avalon Flow's own. Propose another.",
        );
        assert.match(
          yield* refusal(
            OwnerMoney.defineList(as(ownerId), { orgId, name: "  leave REQUESTS ", fields: [] }),
          ),
          /^There is already a list called Leave requests/,
        );
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.defineList(as(ownerId), { orgId, name: "Projects", fields: [] }),
          ),
          "Projects is one of Avalon Flow's own lists already.",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a list whose section is turned off", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
        VALUES (${orgId}, ${JSON.stringify([{ id: "money", on: false }])}, 1, ${ownerId}, 0)`;
      assert.strictEqual(
        yield* refusal(OwnerMoney.defineList(as(ownerId), { orgId, name: "Expenses", fields: [] })),
        "Money is turned off for this company.",
      );
      assert.isUndefined(yield* listDef(orgId, "expenses"));
    }).pipe(Effect.provide(layer)),
  );
});
