// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineSyncPlan } from "@t3tools/contracts/avalonEngineSync";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonChatHub from "../../chat/AvalonChatHub.ts";
import * as AvalonChatRepository from "../../chat/AvalonChatRepository.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import { readBell } from "../../bell/bell.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { fromOutside } from "../build/outside.ts";
import * as Tools from "../build/tools.ts";
import { rightsOf } from "../service/rights.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as SpaceTriggers from "../triggers/SpaceTriggers.ts";
import type { Cmd } from "../types.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { makeRowsService } from "./rowsService.testkit.ts";
import * as SpaceSync from "./SpaceSync.ts";

const orgId = AvalonOrgId.make("org");
const NOW = Date.parse("2026-12-22T10:00:00Z");
const YARD = `space: yard
name: Yard
kinds:
  crates:
    title: name
    words: { one: Crate, many: Crates, add: Add crate }
    currency: own
    same: [name]
    fields:
      name: { words: Name, type: text, need: true }
      step: { words: Step, type: choice, of: [waiting, moving, done] }
      count: { words: Count, type: number }
      worth: { words: Worth, type: money }
      since: { words: Waiting since, type: date, time: true }
      keeper: { words: Keeper, type: person, start: me }
      note: { words: Note, type: text }
    done: "step = 'done'"
    waits: { on: keeper, by: since, while: "step = 'waiting'" }
  slips:
    title: crate
    words: { one: Slip, many: Slips }
    fields:
      crate: { words: Crate, type: link, to: crates, need: true }
figures:
  waiting: "count(crates where step = 'waiting')"
roles:
  hand:
    crates: { see: all, show: all, do: [add, edit] }
screens:
  home:
    all: { list: crates, show: [name, step, count] }
`;
const PLAN: AvalonEngineSyncPlan = {
  space: "yard",
  kind: "crates",
  connectionId: "yard",
  tool: "records",
  ask: { kind: "crates" },
  id: "id",
  url: "url",
  fields: [
    { field: "name", from: "title" },
    { field: "step", from: "status" },
    { field: "count", from: "qty" },
    { field: "worth", from: "value" },
    { field: "since", from: "waitingSince" },
  ],
  every: 15,
};
const crate = (n: number, more: Record<string, unknown> = {}) => ({
  id: `c-${String(n).padStart(5, "0")}`,
  url: `https://yard.example/crates/${n}`,
  title: `Crate ${n}`,
  status: "Moving",
  qty: n,
  value: 12.5,
  currency: "USD",
  waitingSince: null,
  ...more,
});

const yard = makeRowsService();
const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
const testLayer = Layer.mergeAll(SpaceSync.layer, SpaceTriggers.layer).pipe(
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(yard.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonChatHub.layer),
  Layer.provideMerge(AvalonChatRepository.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-sync-" })),
  Layer.provideMerge(NodeServices.layer),
);

let sent = 0;
const actAs = Effect.fnUntraced(function* (
  name: string,
  owner: boolean,
  commands: ReadonlyArray<Cmd>,
) {
  const store = yield* SpaceRecords.SpaceRecords;
  return yield* store.act(
    orgId,
    yield* store.who(orgId, { id: AvalonPersonId.make(name), owner }),
    { requestId: `t-${(sent += 1)}`, via: "rpc", commands },
  );
});
const seed = Effect.gen(function* () {
  Object.assign(yard.state, {
    rows: [1, 2, 3].map((n) => crate(n)),
    page: 2,
    asOf: undefined,
    whole: true,
    instead: undefined,
    meanwhile: undefined,
    calls: [],
  });
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-12-22T00:00:00.000Z";
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
      ('meera', ${orgId}, 'meera', 'Meera Iyer', ${at}, 'co_owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, 'member'),
      ('tara', ${orgId}, 'tara', 'Tara Bose', ${at}, 'member')`;
  const store = yield* SpaceRecords.SpaceRecords;
  const published = yield* store.publish(orgId, {
    sources: [{ space: "yard", version: 1, body: YARD }],
    over: (yield* store.company(orgId)).definition,
    checkId: "check",
    by: "rhea",
  });
  assert.isTrue(published.ok, JSON.stringify(published));
  yield* store.setRoles(orgId, { space: "yard", person: "dev", roles: ["hand"], by: "rhea" });
  // What people had typed in before.
  yield* actAs("rhea", true, [
    { do: "add", kind: "crates", as: "a", with: { name: "Example A", step: "waiting" } },
    { do: "add", kind: "crates", with: { name: "Crate 2", step: "waiting" } },
    { do: "add", kind: "slips", with: { crate: "$a" } },
  ]);
});
/** Runs what is due, after this long. */
const later = Effect.fnUntraced(function* (minutes: number) {
  yield* TestClock.adjust(`${minutes} minutes`);
  yield* (yield* SpaceSync.SpaceSync).sweep;
});
const began = Effect.fnUntraced(function* (plan = PLAN, away = 2) {
  const sync = yield* SpaceSync.SpaceSync;
  const saved = yield* sync.save(as("meera"), { orgId, plan, away });
  yield* sync.sweep;
  return saved.syncId;
});
const crates = Effect.fnUntraced(function* (name = "rhea", owner = true) {
  const store = yield* SpaceRecords.SpaceRecords;
  const who = yield* store.who(orgId, { id: AvalonPersonId.make(name), owner });
  const { rows } = (yield* store.list(orgId, who, { kind: "crates", size: 50 }))!;
  return new Map(rows.map((row) => [String(row.cells["name"]), row]));
});
const counted = Effect.gen(function* () {
  const store = yield* SpaceRecords.SpaceRecords;
  const who = yield* store.who(orgId, { id: "rhea", owner: true });
  return (yield* store.list(orgId, who, { kind: "crates" }))!.count;
});
const names = Effect.map(crates(), (rows) => [...rows.keys()].toSorted());
const lineFor = Effect.fnUntraced(function* (name = "dev", record?: string) {
  const sync = yield* SpaceSync.SpaceSync;
  const all = yield* sync.sources(as(name), {
    orgId,
    space: "yard",
    ...(record === undefined ? {} : { record }),
  });
  return { ...all, line: all.lines[0]! };
});
const written = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_engine_changes`;
  return row!.n;
});
const no = (outcome: unknown) => (outcome as { readonly no?: string }).no;

describe("SpaceSync", () => {
  it.effect("keeps a kind in step: new, changed, gone and back, and writes nothing twice", () =>
    Effect.gen(function* () {
      yield* seed;
      const syncId = yield* began();
      assert.deepStrictEqual(yield* names, ["Crate 1", "Crate 2", "Crate 3"]);
      const first = (yield* crates()).get("Crate 1")!;
      assert.deepInclude(first.cells, { step: "moving", count: 1, keeper: null });
      assert.strictEqual(first.currency, "USD");
      assert.strictEqual(first.cells["worth"], 1250);

      // The same answer changes nothing, however often it is read.
      const before = yield* written;
      yield* later(15);
      yield* later(15);
      assert.strictEqual(yield* written, before);
      assert.strictEqual((yield* lineFor()).line.state, "current");

      // What people keep beside it stays theirs while the rest changes.
      assert.isUndefined(
        no(yield* actAs("dev", false, [{ do: "edit", id: first.id, with: { note: "Fragile" } }])),
      );
      yard.state.rows = [crate(1, { qty: 9 }), crate(3), crate(4)];
      yield* later(15);
      assert.deepStrictEqual(yield* names, ["Crate 1", "Crate 3", "Crate 4"]);
      const changed = (yield* crates()).get("Crate 1")!;
      assert.deepInclude(changed.cells, { count: 9, note: "Fragile" });
      assert.strictEqual(changed.rev, first.rev + 2);

      // Listed again, it is the same record.
      const store = yield* SpaceRecords.SpaceRecords;
      const gone = "crates:4";
      const owner = yield* store.who(orgId, { id: "rhea", owner: true });
      yard.state.rows = [1, 2, 3, 4].map((n) => crate(n, n === 2 ? { qty: 20 } : {}));
      yield* later(15);
      const back = (yield* crates()).get("Crate 2")!;
      assert.strictEqual(back.id, gone);
      assert.strictEqual(back.cells["count"], 20);
      const told = (yield* store.history(orgId, owner, gone))!.map((one) => one.op);
      assert.deepStrictEqual(told, ["add", "reverse", "edit", "edit"]);
      assert.strictEqual(
        (yield* lineFor("dev", gone)).record?.url,
        "https://yard.example/crates/2",
      );

      // Taken out again, what people had is back, with what belongs to it.
      yield* (yield* SpaceSync.SpaceSync).turn(as("rhea"), { orgId, syncId, to: "removed" });
      assert.deepStrictEqual(yield* names, ["Crate 2", "Example A"]);
      assert.strictEqual((yield* crates()).get("Crate 2")!.id, "crates:2");
      assert.lengthOf((yield* lineFor()).lines, 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an answer that broke off says so, changes nothing and takes nothing away", () =>
    Effect.gen(function* () {
      yield* seed;
      // Down when it is set up: what people had is still there.
      yard.state.instead = { from: 1, answer: { _tag: "none", why: "unreachable" } };
      yield* began();
      assert.deepStrictEqual(yield* names, ["Crate 2", "Example A"]);
      assert.deepInclude((yield* lineFor()).line, { state: "first", why: "unreachable" });
      yard.state.instead = undefined;
      yield* later(15);
      assert.lengthOf(yield* names, 3);

      yard.state.rows = [crate(1, { qty: 7 })];
      yard.state.instead = { from: 0, answer: { _tag: "none", why: "key_refused" } };
      yield* later(15);
      const { line } = yield* lineFor();
      assert.deepInclude(line, { state: "late", why: "key_refused", readAt: NOW + 15 * 60_000 });
      assert.lengthOf(yield* names, 3);
      // Each failure waits longer than the one before.
      const calls = yard.state.calls.length;
      yield* later(15);
      yield* later(15);
      assert.strictEqual(yard.state.calls.length, calls + 1);

      // The service says itself that it isn't all: what it lists counts, what it doesn't is no news.
      yard.state.instead = undefined;
      yard.state.whole = false;
      yield* later(60);
      assert.strictEqual((yield* crates()).get("Crate 1")!.cells["count"], 7);
      assert.lengthOf(yield* names, 3);
      assert.deepInclude((yield* lineFor()).line, { state: "late", why: "partial" });
      // One row without an id leaves nobody able to say what is missing.
      yard.state.whole = true;
      yard.state.rows = [crate(1, { qty: 7 }), { title: "No id" }];
      yield* later(15);
      assert.lengthOf(yield* names, 3);
      yard.state.rows = [crate(1, { qty: 7 })];
      yield* later(15);
      assert.deepStrictEqual(yield* names, ["Crate 1"]);
      assert.strictEqual((yield* lineFor()).line.state, "current");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("another list, or another id, goes on with the records that are still listed", () =>
    Effect.gen(function* () {
      yield* seed;
      const sync = yield* SpaceSync.SpaceSync;
      const syncId = yield* began();
      const first = (yield* crates()).get("Crate 1")!;
      yield* actAs("dev", false, [{ do: "edit", id: first.id, with: { note: "Fragile" } }]);
      /** As the page does it: told of what is here now that nothing keeps. */
      const change = Effect.fnUntraced(function* (plan: AvalonEngineSyncPlan) {
        const { kinds } = yield* sync.list(as("rhea"), { orgId, space: "yard" });
        const away = kinds.find((one) => one.kind === "crates")!.records;
        const saved = yield* sync.save(as("rhea"), { orgId, syncId, plan, away });
        assert.strictEqual(saved.syncId, syncId);
        yield* sync.sweep;
      });

      // An app adds up in more decimals than the currency has.
      yard.state.rows = [crate(1, { qty: 5, value: 12.3456 }), crate(4)];
      yield* change({ ...PLAN, ask: { kind: "open crates" } });
      assert.deepStrictEqual(yield* names, ["Crate 1", "Crate 4"]);
      const kept = (yield* crates()).get("Crate 1")!;
      assert.strictEqual(kept.id, first.id);
      assert.deepInclude(kept.cells, { count: 5, note: "Fragile", worth: 1235 });

      // By another id none of them is the same, and none stays behind twice.
      yield* change({ ...PLAN, ask: { kind: "open crates" }, id: "title" });
      assert.deepStrictEqual(yield* names, ["Crate 1", "Crate 4"]);
      assert.notStrictEqual((yield* crates()).get("Crate 1")!.id, first.id);
      assert.strictEqual(yield* counted, 2);

      // What people had before all of this still comes back.
      yield* sync.turn(as("rhea"), { orgId, syncId, to: "removed" });
      assert.deepStrictEqual(yield* names, ["Crate 2", "Example A"]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("what people had stays until something the service lists is really here", () =>
    Effect.gen(function* () {
      yield* seed;
      const all = [1, 2].map((n) => crate(n));
      const mine = ["Crate 2", "Example A"];
      // Rows without the id it was told to go by.
      yard.state.rows = all.map(({ id: _, ...row }) => row);
      const syncId = yield* began();
      assert.deepStrictEqual(yield* names, mine);
      assert.strictEqual((yield* lineFor()).line.why, "partial");
      // A whole list with nothing in it.
      yard.state.rows = [];
      yield* later(30);
      assert.deepStrictEqual(yield* names, mine);
      assert.isUndefined((yield* lineFor()).line.why);
      // Rows of which not one can be kept: each has to have a name.
      yard.state.rows = all.map((row) => ({ ...row, title: null }));
      yield* later(15);
      assert.deepStrictEqual(yield* names, mine);
      assert.strictEqual((yield* lineFor()).line.leftCount, 2);
      // It is tried less often while none of them can be kept.
      const before = yield* written;
      yield* later(15);
      assert.strictEqual(yield* written, before);
      yield* later(15);
      assert.isAbove(yield* written, before);
      const sync = yield* SpaceSync.SpaceSync;
      const { kinds, syncs } = yield* sync.list(as("rhea"), { orgId, space: "yard" });
      assert.strictEqual(kinds.find((one) => one.kind === "crates")?.records, 2);
      assert.deepInclude(syncs[0]!, { here: 0, away: 0 });

      // The first that are really here are still the first, and take their place.
      yard.state.rows = all;
      yield* later(60);
      assert.deepStrictEqual(yield* names, ["Crate 1", "Crate 2"]);
      const sql = yield* SqlClient.SqlClient;
      const roads = yield* sql<{ via: string }>`SELECT DISTINCT via FROM avalon_engine_changes
        WHERE via LIKE ${`%${syncId}%`} ORDER BY via`;
      assert.isFalse(roads.some((one) => one.via.startsWith("sync:")));
      yield* sync.turn(as("rhea"), { orgId, syncId, to: "removed" });
      assert.deepStrictEqual(yield* names, mine);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a value that can't be kept is left blank and named, never as it was", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* began();
      yard.state.rows = [crate(1, { status: "Sunk" }), crate(2, { title: null }), crate(3)];
      yield* later(15);
      const rows = yield* crates();
      assert.isNull(rows.get("Crate 1")!.cells["step"]);
      const sync = yield* SpaceSync.SpaceSync;
      const { syncs } = yield* sync.list(as("rhea"), { orgId, space: "yard" });
      assert.strictEqual(syncs[0]!.leftCount, 2);
      assert.include(syncs[0]!.left[0]!.say, "“Sunk”");
      assert.include(syncs[0]!.left[1]!.say, "Name");
      yard.state.rows = [1, 2, 3].map((n) => crate(n));
      yield* later(15);
      assert.strictEqual((yield* lineFor()).line.leftCount, 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "stops between two parts when it is paused, and goes on where it was after a restart",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yard.state.rows = Array.from({ length: 600 }, (_, n) => crate(n + 1));
        yard.state.page = 500;
        const sync = yield* SpaceSync.SpaceSync;
        const sql = yield* SqlClient.SqlClient;
        // Somebody pauses it while the second page is on its way.
        yard.state.meanwhile = (page) =>
          page === 1
            ? sql`UPDATE avalon_engine_syncs SET state = 'paused'`.pipe(Effect.asVoid, Effect.orDie)
            : Effect.void;
        const syncId = yield* began();
        assert.deepStrictEqual(yield* names, ["Crate 2", "Example A"]);
        yard.state.meanwhile = undefined;
        assert.strictEqual((yield* lineFor()).line.state, "paused");
        yield* later(60);
        assert.lengthOf(yield* names, 2);

        // The host goes down halfway through the first fill, its second part never saved.
        yield* sql`CREATE TRIGGER down BEFORE INSERT ON avalon_engine_sync_rows
        WHEN NEW.ext_id = 'c-00300' BEGIN SELECT RAISE(ABORT, 'down'); END`;
        yield* sync.turn(as("rhea"), { orgId, syncId, to: "on" });
        yield* sync.sweep;
        assert.deepInclude((yield* lineFor()).line, { state: "first", why: "failed" });
        assert.strictEqual(yield* counted, 250);
        yield* sql`DROP TRIGGER down`;
        yield* TestClock.adjust("15 minutes");
        const restarted = Context.get(yield* Layer.build(SpaceSync.layer), SpaceSync.SpaceSync);
        yield* restarted.sweep;
        assert.strictEqual(yield* counted, 600);
        assert.strictEqual((yield* lineFor()).line.state, "current");

        // Asked for before its time, it is due until it is done, so a restart goes on with that too.
        yield* TestClock.adjust("2 minutes");
        let due = 0;
        yard.state.meanwhile = () =>
          sql<{ at: number }>`SELECT next_at AS at FROM avalon_engine_syncs`.pipe(
            Effect.map(([row]) => void (due = row!.at)),
            Effect.orDie,
          );
        yield* sync.read(as("dev"), { orgId, syncId });
        yield* sync.sweep;
        const { line } = yield* lineFor();
        assert.strictEqual(due, line.readAt);
        assert.strictEqual(line.nextAt, due + 15 * 60_000);
      }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect("what the service says is changed there alone, by people and agents alike", () =>
    Effect.gen(function* () {
      yield* seed;
      const syncId = yield* began();
      const { id } = (yield* crates()).get("Crate 1")!;
      for (const [name, owner] of [
        ["rhea", true],
        ["dev", false],
      ] as const) {
        const tries: ReadonlyArray<Cmd> = [
          { do: "edit", id, with: { count: 5 } },
          { do: "add", kind: "crates", with: { name: "Mine" } },
          { do: "reverse", id },
        ];
        for (const cmd of tries)
          assert.isString(no(yield* actAs(name, owner, [cmd])), JSON.stringify(cmd));
      }
      assert.strictEqual(
        no(yield* actAs("dev", false, [{ do: "edit", id, with: { count: 5 } }])),
        "“Count” comes from Harbour yard. Change it there.",
      );
      const store = yield* SpaceRecords.SpaceRecords;
      const who = yield* store.who(orgId, { id: "rhea", owner: true });
      const sifted = yield* store.sift(orgId, who, {
        units: [
          [{ do: "edit", id, with: { count: 5 } }],
          [{ do: "edit", id, with: { note: "x" } }],
        ],
      });
      assert.deepStrictEqual(sifted.goes, [1]);
      assert.property(
        yield* store.takeBack(orgId, who, { via: "undo", records: [{ id, rev: 1 }] }),
        "no",
      );

      // Its words came from outside, wherever a model reads them.
      assert.isTrue((yield* fromOutside(orgId, [id])).has(id));

      // Disconnected, they stay and are people's again, and it says they are no longer kept up to date.
      yield* (yield* SpaceSync.SpaceSync).turn(as("rhea"), { orgId, syncId, to: "ended" });
      assert.isUndefined(no(yield* actAs("dev", false, [{ do: "edit", id, with: { count: 5 } }])));
      assert.strictEqual((yield* lineFor()).line.state, "ended");
      yield* later(60);
      assert.strictEqual((yield* crates()).get("Crate 1")!.cells["count"], 5);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("owners set it up; who opens the Space sees where it is from, and nobody else", () =>
    Effect.gen(function* () {
      yield* seed;
      const sync = yield* SpaceSync.SpaceSync;
      const refused = Effect.flip(sync.save(as("dev"), { orgId, plan: PLAN, away: 2 }));
      assert.strictEqual((yield* refused).reason, "not_allowed");
      // More is there than they were told is put away.
      const more = yield* Effect.flip(sync.save(as("rhea"), { orgId, plan: PLAN, away: 1 }));
      assert.include(more.message, "more records");
      const nameless = { ...PLAN, fields: PLAN.fields.slice(1) };
      const unfilled = yield* Effect.flip(
        sync.save(as("rhea"), { orgId, plan: nameless, away: 2 }),
      );
      assert.include(unfilled.message, "“Name”");
      const tried = yield* sync.tryOut(as("rhea"), {
        orgId,
        space: "yard",
        kind: "crates",
        connectionId: "yard",
        tool: "records",
        ask: { kind: "crates" },
      });
      assert.strictEqual(tried._tag, "rows");
      if (tried._tag === "rows") {
        assert.deepInclude(tried.fits, { id: "id", url: "url" });
        assert.deepInclude(tried.fits.fields, { field: "step", from: "status" });
      }

      const syncId = yield* began();
      assert.strictEqual((yield* lineFor("dev")).line.label, "Harbour yard");
      assert.strictEqual((yield* Effect.flip(lineFor("tara"))).reason, "not_found");
      const asked = yield* Effect.flip(sync.read(as("tara"), { orgId, syncId }));
      assert.strictEqual(asked.reason, "not_found");
      // Anyone who opens it may have it read now, once a minute.
      const calls = yard.state.calls.length;
      yield* TestClock.adjust("2 minutes");
      yield* sync.read(as("dev"), { orgId, syncId });
      yield* sync.read(as("dev"), { orgId, syncId });
      yield* sync.sweep;
      yield* Effect.yieldNow;
      assert.isAtMost(yard.state.calls.length - calls, 2);

      const bad = yield* Effect.flip(
        sync.link(as("rhea"), {
          orgId,
          space: "yard",
          link: { name: "Yard", url: "https://me:secret@yard.example" },
        }),
      );
      assert.strictEqual(bad.reason, "invalid_state");
      yield* sync.link(as("rhea"), {
        orgId,
        space: "yard",
        link: { name: "Yard", url: "https://yard.example" },
      });
      assert.strictEqual((yield* lineFor("dev")).link?.url, "https://yard.example/");

      // Nobody's access outlives their own: it stops when who set it up is no owner any more.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'meera'`;
      yield* later(15);
      assert.deepInclude((yield* lineFor("dev")).line, { state: "paused", why: "owner_left" });
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an agent finds them like any others, and is told when they are not today's", () =>
    Effect.gen(function* () {
      yield* seed;
      const syncId = yield* began();
      const store = yield* SpaceRecords.SpaceRecords;
      const turnOf = (personId: string) => ({
        build: { store } as unknown as Tools.SpaceTurn["build"],
        orgId,
        asker: { orgId, personId: AvalonPersonId.make(personId), owner: false, home: "USD" },
        own: false,
        wakeupId: null,
        woken: false,
      });
      const find = (input: Parameters<typeof Tools.findRecords>[1], who = "dev") =>
        Tools.findRecords(turnOf(who), input);
      yard.state.rows = [crate(1, { status: "Waiting" }), crate(2)];
      yield* later(15);
      const at = timeIn(NOW + 15 * 60_000, yield* ownerZone(orgId))
        .slice(0, 16)
        .replace("T", " ");
      const stuck = yield* find({ kind: "crates", is: { step: "waiting" } });
      assert.deepStrictEqual("rows" in stuck && stuck.rows.map((row) => row.title), ["Crate 1"]);
      assert.deepStrictEqual(stuck.from, [`crates: from Harbour yard, as of ${at}.`]);
      assert.strictEqual(
        (yield* Effect.flip(find({ kind: "crates" }, "tara")))._tag,
        "AvalonChatError",
      );

      yard.state.instead = { from: 0, answer: { _tag: "none", why: "unreachable" } };
      yield* later(15);
      const said = `from Harbour yard, NOT current (it can't be reached). Last read ${at}: say how old this is.`;
      const none = yield* find({ kind: "crates", is: { step: "done" } });
      assert.deepStrictEqual(none.from, [`crates: ${said}`]);
      const figure = yield* Tools.findRecords(
        { ...turnOf("rhea"), asker: { ...turnOf("rhea").asker, owner: true } },
        { figure: "yard.waiting" },
      );
      assert.deepStrictEqual(figure.from, [`yard.waiting: ${said}`]);

      const company = yield* store.company(orgId);
      const who = yield* store.who(orgId, { id: "dev", owner: false });
      const [kept] = Tools.mapOf(company, rightsOf(company.c, who)).spaces[0]!.kinds;
      assert.notInclude(kept!.youMay, "add");
      assert.strictEqual(
        kept!.from,
        "Harbour yard fills name, step, count, worth, since: changed there, not here",
      );

      // Disconnected, they are people's own, so their age is no longer the service's.
      const sync = yield* SpaceSync.SpaceSync;
      yield* sync.turn(as("rhea"), { orgId, syncId, to: "ended" });
      assert.deepStrictEqual((yield* find({ kind: "crates" })).from, [
        `crates: from Harbour yard until ${at}; people keep them here now.`,
      ]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("automations hear what is new, not what was there, and many at once as one", () =>
    Effect.gen(function* () {
      yield* seed;
      const triggers = yield* SpaceTriggers.SpaceTriggers;
      const sql = yield* SqlClient.SqlClient;
      for (const when of [
        { _tag: "added", kind: "crates" },
        { _tag: "late", kind: "crates", days: 3 },
      ] as const)
        yield* triggers.create(as("rhea"), {
          orgId,
          space: "yard",
          when,
          action: { _tag: "tell_person", personId: AvalonPersonId.make("rhea") },
        });
      yield* triggers.tickOrg(orgId);
      const waiting = (n: number, day: string) =>
        crate(n, { status: "waiting", waitingSince: `${day}T09:00:00Z` });
      yard.state.rows = Array.from({ length: 30 }, (_, n) => waiting(n + 1, "2026-12-01"));
      yield* began();
      yield* triggers.tickOrg(orgId);
      const told = Effect.gen(function* () {
        const rows = yield* sql<{ title: string }>`SELECT title FROM avalon_bell
          WHERE org_id = ${orgId} AND person_id = 'rhea' ORDER BY seq`;
        return rows.length;
      });
      assert.strictEqual(yield* told, 0);

      // One that passes its day from now on is told, and forty new ones are one line.
      yard.state.rows = [...yard.state.rows, waiting(31, "2026-12-20")];
      yield* later(15);
      yield* triggers.tickOrg(orgId);
      assert.strictEqual(yield* told, 1);
      const { id } = (yield* crates()).get("Crate 31")!;
      yield* actAs("dev", false, [{ do: "edit", id, with: { keeper: "dev" } }]);
      yield* later(2 * 24 * 60);
      yield* triggers.tickOrg(orgId);
      assert.strictEqual(yield* told, 2);
      yard.state.rows = [
        ...yard.state.rows,
        ...Array.from({ length: 40 }, (_, n) => crate(100 + n)),
      ];
      yield* later(15);
      yield* triggers.tickOrg(orgId);
      assert.strictEqual(yield* told, 3);
      const { items } = yield* readBell(orgId, AvalonPersonId.make("rhea"));
      assert.include(JSON.stringify(items), "40");
    }).pipe(Effect.provide(testLayer)),
  );
});
