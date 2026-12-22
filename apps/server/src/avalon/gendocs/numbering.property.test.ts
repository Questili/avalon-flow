// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import { assert, layer, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AvalonAgentId, AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import { dayIn, financialYearOf } from "../work/money.ts";
import * as Vcs from "../../vcs/VcsProcess.ts";
import * as Workspace from "./workspace.ts";
import * as Spaces from "../spaces/AvalonSpaces.ts";
import { layer as gatewayLayer } from "../ui/AvalonUi.testkit.ts";
import { updateList } from "../work/ownerMoney.ts";
import { issueEntry } from "./amounts.ts";
import { ownerWriter } from "../work/ownerWork.ts";
import { presetDefinition, defineList, proposalFor } from "../work/registers.ts";
import { issue, numberPreview, unvoidEntry, voidEntry } from "./numbering.ts";

// Invented orgs and invoices only.
const ownerId = AvalonPersonId.make("owner");
const START = Date.parse("2026-11-12T06:00:00.000Z");
const DAY = 86_400_000;
const ZONE = "Asia/Kolkata";
const ENTRIES = 5;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const step = Arbitrary.all({
  op: Arbitrary.schema(Schema.Literals(["issue", "void", "unvoid", "later"])),
  entry: int(0, ENTRIES - 1),
  /** Days the clock moves for "later": enough to cross 31 March now and then. */
  days: int(0, 160),
});
const steps = Arbitrary.array(step, { minLength: 1, maxLength: 24 });

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId: AvalonOrgId.make("org-0"), personId: ownerId },
  isAgentThread: () => true,
  isLeadThread: () => true,
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
const testLayer = Layer.mergeAll(AvalonRecords.layer, identity, gate).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-numbering-" })),
  Layer.provideMerge(NodeServices.layer),
);

/** A fresh org per run, with an invoices list and five draft invoices of ₹1,000. */
const freshOrg = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_orgs`;
  const orgId = AvalonOrgId.make(`org-${count?.n ?? 0}`);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', '2026-11-11')`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, ${ZONE}, '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${`${orgId}-owner`}, ${orgId}, 'owner', 'Owner', '2026-11-11', 'owner')`;
  yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
      created_at, definition_json)
    VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "INR"))})`;
  for (let n = 1; n <= ENTRIES; n += 1)
    yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
        owner_id, created_by_kind, origin_key, created_at, updated_at, state, amount_minor,
        currency, sensitive)
      VALUES (${orgId}, ${`${orgId}-i${n}`}, 'invoices', ${`INV-${n}`}, ${`Invented retainer ${n}`},
        'person', ${`${orgId}-owner`}, 'system', ${`i${n}`}, ${START}, ${START}, 'open', 100000,
        'INR', 1)`;
  return orgId;
});

layer(testLayer)("issued numbers", (it) => {
  it.effect.prop(
    "continues the printed invoice series instead of defaulting to the list format",
    [
      int(1, 9998),
      int(4, 6),
      Arbitrary.schema(Schema.Literals(["BILL-", "B/2026-", "Q-2026-27/"])),
    ],
    ([seq, width, stem]) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const orgId = yield* freshOrg;
        const sql = yield* SqlClient.SqlClient;
        const last = stem + String(seq).padStart(width, "0");
        const expected = stem + String(seq + 1).padStart(width, "0");
        yield* sql`UPDATE avalon_records SET state = 'waiting',
          fields_json = json_set(fields_json, '$.number', ${last})
          WHERE org_id = ${orgId} AND key = 'INV-1'`;
        const writer = ownerWriter({
          _tag: "person",
          orgId,
          personId: AvalonPersonId.make(`${orgId}-owner`),
        });
        const preview = yield* numberPreview(orgId, "INV-2");
        assert.deepStrictEqual(preview, {
          number: expected,
          warning: { configuredNumber: "INV/26-27/001", lastNumber: last },
        });
        assert.strictEqual((yield* issue(orgId, writer, "INV-2")).number, expected);
        assert.strictEqual((yield* issue(orgId, writer, "INV-2")).number, expected);
      }),
  );

  it.effect("does not let an agent choose a new series or a stale confirmation issue", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const orgId = yield* freshOrg;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_records SET state = 'waiting',
        fields_json = json_set(fields_json, '$.number', 'BILL-0041')
        WHERE org_id = ${orgId} AND key = 'INV-1'`;
      const writer = ownerWriter({
        _tag: "person",
        orgId,
        personId: AvalonPersonId.make(`${orgId}-owner`),
      });
      const agent = {
        ...writer,
        actor: { _tag: "agent", agentId: AvalonAgentId.make("finance") },
      } as const;
      const refused = yield* Effect.flip(issue(orgId, agent, "INV-2"));
      assert.include(refused.message, "doesn't follow your earlier invoices (last: BILL-0041)");
      const shown = yield* numberPreview(orgId, "INV-2");
      assert.strictEqual(
        (yield* issue(orgId, writer, "INV-3", undefined, shown.number!)).number,
        "BILL-0042",
      );
      assert.include(
        (yield* Effect.flip(issue(orgId, writer, "INV-2", undefined, shown.number!))).message,
        "The next number changed",
      );
      const fresh = yield* numberPreview(orgId, "INV-2");
      assert.strictEqual(fresh.number, "BILL-0043");
      if (!("warning" in fresh) || fresh.warning === undefined)
        return assert.fail("The preview must preserve the configured choice");
      assert.strictEqual(
        (yield* issue(orgId, writer, "INV-2", undefined, fresh.warning.configuredNumber)).number,
        "INV/26-27/001",
      );
    }),
  );

  it.effect.prop(
    "numbers are unique, run 1, 2, 3… in each financial year in the order issued, and stay with their entry",
    [steps],
    ([run]) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const orgId = yield* freshOrg;
        const writer = ownerWriter({
          _tag: "person",
          orgId,
          personId: AvalonPersonId.make(`${orgId}-owner`),
        });
        const given = new Map<string, string>();
        const voided = new Set<string>();
        for (const { op, entry, days } of run) {
          const key = `INV-${entry + 1}`;
          if (op === "later") {
            yield* TestClock.adjust(days * DAY);
            continue;
          }
          const act = op === "issue" ? issue : op === "void" ? voidEntry : unvoidEntry;
          const done = yield* Effect.result(act(orgId, writer, key));
          if (done._tag === "Failure") {
            // Only a void entry is refused a number.
            assert.isTrue(op === "issue" && voided.has(key) && !given.has(key), `${op} ${key}`);
            continue;
          }
          const had = given.get(key);
          if (had !== undefined) assert.strictEqual(done.success.number, had, `${op} ${key} kept`);
          else if (done.success.number !== null) given.set(key, done.success.number);
          if (op === "void") voided.add(key);
          if (op === "unvoid") voided.delete(key);
        }
        const sql = yield* SqlClient.SqlClient;
        const issued = yield* sql<{
          number: string;
          series: string;
          seq: number;
          at: number;
          key: string;
          field: string | null;
        }>`SELECT n.number, n.series, n.seq, n.issued_at AS at, r.key,
            json_extract(r.fields_json, '$.number') AS field
          FROM avalon_issued_numbers n JOIN avalon_records r
            ON r.org_id = n.org_id AND r.record_id = n.record_id
          WHERE n.org_id = ${orgId} ORDER BY n.issued_at, n.seq`;
        assert.deepStrictEqual(
          new Map(issued.map((one) => [one.key, one.number])),
          given,
          "what each issue answered is what was kept",
        );
        assert.strictEqual(new Set(issued.map((one) => one.number)).size, issued.length);
        const bySeries = Map.groupBy(issued, (one) => one.series);
        for (const [series, rows] of bySeries) {
          assert.deepStrictEqual(
            rows.map((one) => one.seq),
            rows.map((_, index) => index + 1),
            series,
          );
          for (const one of rows) {
            assert.strictEqual(series, `INV|${financialYearOf(dayIn(one.at, ZONE)).slice(4)}`);
            assert.strictEqual(one.field, one.number, `${one.key} shows its number`);
          }
        }
      }),
  );
});

const governedLayer = Workspace.layer.pipe(
  Layer.provide(Vcs.layer),
  Layer.provideMerge(gatewayLayer),
);
const issuance = Arbitrary.all({
  route: Arbitrary.schema(Schema.Literals(["billing", "action", "plain"])),
  fail: Arbitrary.schema(Schema.Boolean),
  voided: Arbitrary.schema(Schema.Boolean),
});
it.effect.prop(
  "interleaved billing and governed issues keep contiguous, visible numbers through rollback and void",
  [Arbitrary.array(issuance, { minLength: 2, maxLength: 8 }), int(2, 5)],
  ([generated, width]) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const sql = yield* SqlClient.SqlClient;
      const { owner } = yield* AvalonIdentity;
      const { orgId } = owner;
      const writer = ownerWriter(owner);
      const caller = Spaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if ("_tag" in caller) return yield* caller;
      const create = Effect.fnUntraced(function* (plain: boolean) {
        const name = plain ? "Permits" : "Dispatches";
        const prefix = plain ? "PT" : "DS";
        const list = plain ? "permits" : "dispatches";
        const rev = 1;
        yield* defineList(
          orgId,
          yield* proposalFor(orgId, {
            id: list,
            name,
            autoPrefix: true,
            team: true,
            amount: !plain,
            sensitive: false,
            fields: [],
          }),
          0,
        );
        yield* updateList([owner], {
          orgId,
          list,
          rev,
          ...(!plain && { numbering: { prefix, series: "running" as const, width } }),
          actions: [
            {
              id: "issue",
              label: "Issue",
              gate: "owner_level",
              requiresConfirm: true,
              patch: plain ? { state: "done" } : {},
              issueNumber: { prefix },
            },
          ],
        });
        const space = plain ? "team-permits000000001" : "team-dispatches000001";
        const ref = `list:${list}` as const;
        const made = yield* Spaces.shape(caller, {
          orgId,
          space: "tasks",
          team: true,
          rev: 0,
          create: { id: space, name, list: ref },
        });
        assert.isTrue(made.ok);
        return { space, list: ref, prefix };
      });
      const billing = yield* create(false);
      const plain = yield* create(true);
      const run = [
        { route: "billing", voided: true, fail: false },
        { route: "action", voided: false, fail: true },
        ...generated,
        { route: "plain", voided: false, fail: false },
        { route: "action", voided: false, fail: false },
      ];
      const issued = new Map<string, string>();
      const heads = new Map<string, number>();
      for (const [i, { route, voided, fail }] of run.entries()) {
        const { space, list, prefix } = route === "plain" ? plain : billing;
        const row = yield* Spaces.change(caller, {
          orgId,
          space,
          change: {
            _tag: "add",
            list,
            clientRequestId: "draft-" + i,
            values: {
              title: "Draft " + i,
              ...(route !== "plain" && { amount: { minor: 100, currency: "EUR" } }),
            },
          },
        });
        const seq = (heads.get(prefix) ?? 0) + 1;
        const expected = prefix + "/" + String(seq).padStart(route === "plain" ? 3 : width, "0");
        const input = { orgId, space, list, key: row.key, rev: row.rev, actionId: "issue" };
        const issueNow = Effect.gen(function* () {
          if (route === "billing") {
            assert.strictEqual((yield* issueEntry(orgId, writer, row.key)).number, expected);
            return;
          }
          const held = yield* Spaces.proposeAction([owner], input);
          if (held._tag !== "held") return assert.fail("expected held");
          assert.include(held.effects?.[0]?.detail ?? "", expected);
          const result = yield* Spaces.confirmAction([owner], {
            ...input,
            opId: held.opId,
            expectedPayloadHash: held.payloadHash,
          });
          assert.strictEqual(result._tag, "done");
        });
        if (fail) {
          yield* sql`CREATE TEMP TRIGGER reject_issue AFTER INSERT ON avalon_issued_numbers
          BEGIN SELECT RAISE(ABORT,'injected issue failure'); END`;
          yield* Effect.flip(issueNow);
          yield* sql`DROP TRIGGER reject_issue`;
          const draft = yield* (yield* AvalonRecords.AvalonRecords).get(orgId, row.key);
          assert.strictEqual(draft?.rev, row.rev);
          continue;
        }
        yield* issueNow;
        heads.set(prefix, seq);
        issued.set(row.key, expected);
        if (voided && route !== "plain")
          assert.strictEqual((yield* voidEntry(orgId, writer, row.key)).number, expected);
      }
      const ledger = yield* sql<{
        key: string;
        number: string;
        series: string;
        seq: number;
        visible: number;
      }>`
      SELECT r.key,n.number,n.series,n.seq,COALESCE(json_extract(r.fields_json,'$.number')=n.number,0)
        OR EXISTS(SELECT 1 FROM avalon_record_changes c,json_each(c.fields_json) f
          WHERE c.org_id=r.org_id AND c.record_id=r.record_id
          AND json_extract(f.value,'$.field')='number' AND json_extract(f.value,'$.to')=n.number) AS visible
      FROM avalon_issued_numbers n JOIN avalon_records r ON n.org_id=r.org_id AND n.record_id=r.record_id
      WHERE n.org_id=${orgId} ORDER BY n.series,n.seq`;
      assert.deepStrictEqual(new Map(ledger.map((one) => [one.key, one.number])), issued);
      assert.strictEqual(new Set(ledger.map((one) => one.number)).size, issued.size);
      assert.isTrue(
        ledger.every((one) => one.visible === 1),
        JSON.stringify(ledger),
      );
      const series = yield* sql<{
        series: string;
        last: number;
      }>`SELECT series,last_seq AS last FROM avalon_number_series WHERE org_id=${orgId}`;
      assert.strictEqual(series.length, heads.size);
      for (const { series: id, last } of series) {
        const rows = ledger.filter((row) => row.series === id);
        assert.deepStrictEqual(
          rows.map((r) => r.seq),
          rows.map((_, i) => i + 1),
        );
        assert.strictEqual(last, rows.at(-1)?.seq);
      }
    }).pipe(Effect.provide(governedLayer)),
  { arbitrary: { runs: 12 } },
);
