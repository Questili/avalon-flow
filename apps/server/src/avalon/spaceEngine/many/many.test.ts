import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonOrgId,
  AvalonPersonId,
  type AvalonEngineCommand,
  type AvalonEngineManyChange,
  type AvalonEngineManyPick,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as SpaceViews from "../views/SpaceViews.ts";
import * as SpaceMany from "./SpaceMany.ts";

const orgId = AvalonOrgId.make("org");
/** Invented: jobs with parts, a rule, a hidden price, one locked step and one that makes a slip. */
const YARD = {
  space: "yard",
  version: 1,
  body: JSON.stringify({
    space: "yard",
    name: "Yard",
    kinds: {
      jobs: {
        title: "name",
        words: { one: "Job", many: "Jobs", add: "Add job" },
        fields: {
          name: { type: "text", need: true },
          keeper: { type: "person", need: true, start: "me" },
          size: { type: "choice", of: ["small", "big"], start: "'small'" },
          crane: { type: "choice", of: ["yes", "no"], start: "'no'" },
          price: { type: "number" },
          paid_by: { type: "person" },
          secret: { type: "choice", of: ["yes", "no"], start: "'no'" },
        },
        stages: { open: {}, doing: {}, billed: {}, shut: { locks: true } },
        moves: {
          start: { from: ["open"], to: "doing" },
          stop: { from: ["doing", "billed"], to: "open" },
          bill: {
            from: ["open"],
            to: "billed",
            makes: { kind: "slips", link: "job", with: { name: "name" } },
          },
          shut: { from: ["open", "doing"], to: "shut", tap: true },
          pass_all: {
            from: ["open"],
            to: "open",
            makes: { kind: "passes", link: "job", once: true, each: { gate: "gates" } },
          },
        },
        rules: {
          big_crane: { say: "A big job needs a crane.", is: "size = 'small' or crane = 'yes'" },
        },
        waits: { due: { on: "keeper", while: "stage = 'open'", say: "Do the job" } },
        done: "stage = 'shut'",
      },
      steps: {
        title: "what",
        fields: {
          job: { type: "link", to: "jobs", need: true, part: true },
          what: { type: "text", need: true },
        },
      },
      slips: {
        title: "name",
        words: { one: "Slip", many: "Slips", add: "Add slip" },
        fields: { name: { type: "text", need: true }, job: { type: "link", to: "jobs" } },
      },
      gates: { title: "name", fields: { name: { type: "text", need: true } } },
      passes: {
        title: "gate",
        words: { one: "Pass", many: "Passes", add: "Add pass" },
        fields: {
          gate: { type: "link", to: "gates", need: true },
          job: { type: "link", to: "jobs" },
          note: { type: "text" },
        },
      },
      marks: {
        posted: true,
        title: "label",
        fields: { label: { type: "text", need: true } },
      },
    },
    roles: {
      hand: {
        jobs: {
          see: "secret = 'no' or keeper = me",
          show: ["name", "keeper", "size", "crane", "stage", "secret"],
          do: ["add"],
        },
      },
      mover: {
        jobs: {
          see: "keeper = me",
          show: ["name", "keeper", "size", "crane", "stage"],
          do: ["edit", "start"],
        },
      },
      porter: {
        jobs: { see: "secret = 'no'", show: ["name"], do: ["start"] },
        slips: { see: "all", show: ["name", "job"], do: ["add"] },
      },
    },
    screens: {
      home: {
        all: { list: "jobs", show: ["name", "keeper", "size", "stage"], as: ["rows", "table"] },
        marks: { list: "marks", show: ["label"] },
      },
    },
  }),
};
const SHED = {
  space: "shed",
  version: 1,
  body: JSON.stringify({
    space: "shed",
    name: "Shed",
    kinds: {
      tools: {
        title: "name",
        words: { one: "Tool", many: "Tools", add: "Add tool" },
        fields: { name: { type: "text", need: true }, holder: { type: "person" } },
      },
    },
  }),
};

const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-many-" })),
  Layer.provideMerge(NodeServices.layer),
);
const testLayer = SpaceMany.layer.pipe(
  Layer.provideMerge(SpaceViews.layer),
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(database),
);

const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
let reqSeq = 0;
const nextReq = () => `req-${(reqSeq += 1)}`;

const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<AvalonEngineCommand>,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const result = yield* engine.act(as(name), { orgId, requestId: nextReq(), commands });
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote;
});
const job = (as: string, fields: Record<string, string | number> = {}): AvalonEngineCommand => ({
  do: "add",
  kind: "jobs",
  as,
  with: { name: as, keeper: "rhea", ...fields },
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(1_797_919_200_000);
  const at = "2026-12-22T00:00:00.000Z";
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya', 'Zoya Khan', ${at}, NULL)`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const published = yield* store.publish(orgId, {
    sources: [YARD, SHED],
    over: definition,
    checkId: "check",
    by: "rhea",
  });
  assert.isTrue(published.ok, JSON.stringify(published));
  yield* store.setRoles(orgId, {
    space: "yard",
    person: "dev",
    roles: ["hand", "mover"],
    by: "rhea",
  });
});

const list = (more: object = {}): AvalonEngineManyPick => ({
  _tag: "list",
  space: "yard",
  screen: "home",
  block: "home.all",
  ...more,
});
const some = (ids: ReadonlyArray<string>): AvalonEngineManyPick => ({ _tag: "some", ids });

const check = Effect.fnUntraced(function* (
  name: string,
  pick: AvalonEngineManyPick,
  change: AvalonEngineManyChange,
) {
  return yield* (yield* SpaceMany.SpaceMany).check(as(name), { orgId, pick, change });
});
const change = Effect.fnUntraced(function* (
  name: string,
  pick: AvalonEngineManyPick,
  what: AvalonEngineManyChange,
) {
  const checked = yield* check(name, pick, what);
  const applied = yield* (yield* SpaceMany.SpaceMany).apply(as(name), {
    orgId,
    pick,
    change: what,
    fingerprint: checked.fingerprint,
    requestId: nextReq(),
  });
  return { checked, applied };
});
const undo = Effect.fnUntraced(function* (name: string, batch: string) {
  return yield* (yield* SpaceMany.SpaceMany).undo(as(name), { orgId, batch });
});
const rowsOf = Effect.fnUntraced(function* (kind: string) {
  const store = yield* SpaceRecords.SpaceRecords;
  const who = yield* store.who(orgId, { id: "rhea", owner: true });
  return (yield* store.list(orgId, who, { kind, size: 200 }))?.rows ?? [];
});

describe("SpaceMany", () => {
  it.effect("says what will change and what can't, saves the rest and takes it back", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* act("rhea", [
        job("a"),
        job("b", { crane: "yes" }),
        job("c", { size: "big", crane: "yes" }),
        job("d", { crane: "yes" }),
      ]);
      const [a, b, c, d] = made.map((one) => one.id);
      const big: AvalonEngineManyChange = { _tag: "set", with: { size: "big" } };
      const { checked, applied } = yield* change("rhea", list(), big);
      assert.deepInclude(checked, { count: 4, changes: 2, same: 1, undo: { can: true } });
      assert.deepStrictEqual(
        checked.stays.map((one) => [one.say, one.records.map(({ title }) => title)]),
        [["A big job needs a crane.", ["a"]]],
      );
      const sizes = Effect.map(rowsOf("jobs"), (rows) =>
        Object.fromEntries(rows.map((row) => [row.id, row.cells.size])),
      );
      assert.deepStrictEqual(yield* sizes, {
        [a!]: "small",
        [b!]: "big",
        [c!]: "big",
        [d!]: "big",
      });

      // Someone changes one meanwhile: it stays as they left it, and the rest go back.
      yield* act("rhea", [{ do: "edit", id: d!, with: { name: "d, renamed" } }]);
      const undone = yield* undo("rhea", applied.batch);
      assert.strictEqual(undone.changes, 1);
      assert.deepStrictEqual(
        undone.stays.map((one) => [one.say, one.records.map(({ title }) => title)]),
        [["Someone changed it since.", ["d, renamed"]]],
      );
      assert.deepStrictEqual(yield* sizes, {
        [a!]: "small",
        [b!]: "small",
        [c!]: "big",
        [d!]: "big",
      });
      assert.deepStrictEqual(yield* undo("rhea", applied.batch), undone);
      assert.strictEqual((yield* Effect.flip(undo("dev", applied.batch))).reason, "not_found");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("fills in one field down a list, each with its own, in one save", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* act("rhea", [job("a"), job("b"), job("c"), job("d")]);
      const [a, b, c, d] = made.map((one) => one.id) as [string, string, string, string];
      const typed: AvalonEngineManyChange = {
        _tag: "column",
        field: "price",
        values: [
          { id: a, value: 71 },
          { id: b, value: 64.5 },
          { id: c, value: -1 },
        ],
      };
      const prices = Effect.map(rowsOf("jobs"), (rows) =>
        [a, b, c, d].map((id) => rows.find((row) => row.id === id)!.cells.price),
      );
      const { checked, applied } = yield* change("rhea", some([a, b, c]), typed);
      assert.deepInclude(checked, { count: 3, changes: 2 });
      assert.deepStrictEqual(
        checked.stays.map((one) => [one.say, one.records.map(({ id }) => id)]),
        [["This can't be below zero.", [c]]],
      );
      assert.deepStrictEqual(yield* prices, [71, 64.5, null, null]);
      assert.strictEqual((yield* undo("rhea", applied.batch)).changes, 2);
      assert.deepStrictEqual(yield* prices, [null, null, null, null]);
      const more = yield* Effect.flip(check("rhea", some([a, b, c, d]), typed));
      assert.include(more.message, "each");
      // Dev isn't shown a price, so filling one in is refused as it is for one record.
      yield* act("rhea", [{ do: "edit", id: a, with: { keeper: "dev" } }]);
      const one: AvalonEngineManyChange = { ...typed, values: [{ id: a, value: 5 }] };
      assert.strictEqual((yield* check("dev", some([a]), one)).changes, 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("saves nothing once the records moved on, and answers a repeated request once", () =>
    Effect.gen(function* () {
      yield* seed;
      const [a] = yield* act("rhea", [job("a"), job("b")]);
      const many = yield* SpaceMany.SpaceMany;
      const start: AvalonEngineManyChange = { _tag: "move", by: "start" };
      const checked = yield* check("rhea", list(), start);
      yield* act("rhea", [{ do: "edit", id: a!.id, with: { price: 4 } }]);
      const ask = { orgId, pick: list(), change: start, requestId: nextReq() };
      const late = yield* Effect.flip(
        many.apply(as("rhea"), { ...ask, fingerprint: checked.fingerprint }),
      );
      assert.include(late.message, "changed since you looked");
      assert.deepStrictEqual(
        (yield* rowsOf("jobs")).map((row) => row.stage),
        ["open", "open"],
      );
      const again = yield* check("rhea", list(), start);
      const first = yield* many.apply(as("rhea"), { ...ask, fingerprint: again.fingerprint });
      assert.deepStrictEqual(
        yield* many.apply(as("rhea"), { ...ask, fingerprint: again.fingerprint }),
        first,
      );
      assert.strictEqual(first.changes, 2);
      yield* undo("rhea", first.batch);
      assert.deepStrictEqual(
        (yield* rowsOf("jobs")).map((row) => row.stage),
        ["open", "open"],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "gives a member only what they may change, and nothing about what they can't open",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const made = yield* act("rhea", [
          job("mine", { keeper: "dev" }),
          job("theirs"),
          job("HIDDEN", { secret: "yes" }),
        ]);
        const many = yield* SpaceMany.SpaceMany;
        const options = yield* many.options(as("dev"), { orgId, pick: list() });
        assert.strictEqual(options.count, 2);
        const edit = options.can.find((one) => one.id === "edit");
        assert.sameMembers(edit?.asks.map((field) => field.name) ?? [], [
          "name",
          "keeper",
          "size",
          "crane",
        ]);
        assert.deepStrictEqual(
          options.can.map((one) => one.id),
          ["start", "edit", "reverse"],
        );

        const inList = yield* check("dev", list(), { _tag: "move", by: "start" });
        assert.deepInclude(inList, { count: 2, changes: 1 });
        // Named by its id, a hidden record reads like one that was never there.
        const guess = made[2]!.id.replace(/.$/, (last) => (last === "a" ? "b" : "a"));
        const named = yield* check("dev", some([made[2]!.id, guess]), {
          _tag: "move",
          by: "start",
        });
        assert.strictEqual(named.changes, 0);
        assert.strictEqual(named.stays.length, 1);
        assert.strictEqual(named.stays[0]!.count, 2);
        assert.notInclude(JSON.stringify([inList, named]), "HIDDEN");
        const price = yield* check("dev", list(), { _tag: "set", with: { price: 5 } });
        assert.strictEqual(price.changes, 0);
        const shut = yield* check("dev", list(), { _tag: "move", by: "shut" });
        assert.strictEqual(shut.changes, 0);
        // Whoever may add one may take back their own, and only that.
        yield* act("dev", [job("added", { keeper: "dev" })]);
        const { checked } = yield* change("dev", list(), { _tag: "remove" });
        assert.deepInclude(checked, { count: 3, changes: 1 });
        assert.sameMembers(
          (yield* rowsOf("jobs")).map((row) => row.cells.name),
          ["mine", "theirs", "HIDDEN"],
        );
        const [begun] = yield* act("rhea", [job("begun", { keeper: "dev" })]);
        yield* act("rhea", [{ do: "move", id: begun!.id, by: "start" }]);
        const started = yield* many.options(as("dev"), { orgId, pick: some([begun!.id]) });
        assert.notInclude(
          started.can.map((one) => one.id),
          "start",
        );
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a kind someone can't open is answered like one there never was, paused or not", () =>
    Effect.gen(function* () {
      yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const many = yield* SpaceMany.SpaceMany;
      yield* act("rhea", [
        { do: "add", kind: "slips", with: { name: "One" } },
        { do: "add", kind: "tools", with: { name: "Two" } },
      ]);
      const answers = Effect.fnUntraced(function* (kind: string) {
        const pick = some([`${kind}:1`]);
        const tried: ReadonlyArray<AvalonEngineCommand> = [
          { do: "add", kind, with: { name: "Three" } },
          { do: "add", kind, with: { job: "$none" } },
          { do: "add", kind, with: { holder: 2 ** 60 } },
          { do: "edit", id: `${kind}:1`, with: { name: "Three" } },
          { do: "reverse", id: `${kind}:1` },
        ];
        return [
          yield* Effect.flip(many.options(as("dev"), { orgId, pick })),
          yield* Effect.flip(many.check(as("dev"), { orgId, pick, change: { _tag: "remove" } })),
          ...(yield* Effect.forEach(tried, (command) =>
            engine.act(as("dev"), { orgId, requestId: nextReq(), commands: [command] }),
          )),
        ];
      });
      const never = yield* answers("ghosts");
      assert.deepStrictEqual(yield* answers("slips"), never);
      assert.deepStrictEqual(yield* answers("tools"), never);
      yield* engine.pause(as("rhea"), { orgId, space: "shed", paused: true });
      assert.deepStrictEqual(yield* answers("tools"), never);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "tells nobody of a record they can't open, or the step of one that doesn't show it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        const [hidden, shown, open] = yield* act("rhea", [
          job("hidden", { secret: "yes" }),
          job("shown"),
          job("open"),
        ]);
        const shut = [hidden!, shown!].map(({ id }): AvalonEngineCommand => ({
          do: "move",
          id,
          by: "shut",
        }));
        yield* act("rhea", shut);
        const asked: ReadonlyArray<AvalonEngineManyChange> = [
          ...["start", "stop", "bill", "shut", "none"].map((by) => ({ _tag: "move" as const, by })),
          { _tag: "set", with: { name: "New" } },
          { _tag: "remove" },
        ];
        const answers = (person: string, id: string) =>
          Effect.forEach(asked, (what) =>
            Effect.map(check(person, some([id]), what), (answer) =>
              JSON.stringify(answer).replaceAll(id, "it"),
            ),
          );
        assert.deepStrictEqual(yield* answers("dev", hidden!.id), yield* answers("dev", "jobs:99"));
        // Shown the record and not its step, nothing but trying the move they have tells one from another.
        yield* store.setRoles(orgId, {
          space: "yard",
          person: "zoya",
          roles: ["porter"],
          by: "rhea",
        });
        const [starts, ...rest] = yield* answers("zoya", shown!.id);
        const [begins, ...others] = yield* answers("zoya", open!.id);
        assert.notStrictEqual(starts, begins);
        const unnamed = (texts: ReadonlyArray<string>) =>
          texts.map((text) => text.replaceAll('"title":"open"', '"title":"shown"'));
        assert.deepStrictEqual(rest, unnamed(others));
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an Undo says that some stay where they can't open them, and never how many", () =>
    Effect.gen(function* () {
      yield* seed;
      const LINE = "Some changes stay.";
      const jobs = Effect.map(
        act(
          "rhea",
          ["a", "b", "c", "d"].map((name) => job(name, { keeper: "dev" })),
        ),
        (made) => made.map(({ id }) => id),
      );
      const renamed = Effect.fnUntraced(function* (hide: number) {
        const ids = yield* jobs;
        const { applied } = yield* change("dev", some(ids), {
          _tag: "set",
          with: { name: "New" },
        });
        assert.strictEqual(applied.changes, 4);
        yield* act("rhea", [
          { do: "edit", id: ids[3]!, with: { size: "big", crane: "yes" } },
          ...ids.slice(0, hide).map((id): AvalonEngineCommand => ({
            do: "edit",
            id,
            with: { keeper: "rhea", secret: "yes" },
          })),
        ]);
        const answer = yield* undo("dev", applied.batch);
        assert.deepStrictEqual(yield* undo("dev", applied.batch), answer);
        return JSON.stringify(answer).replaceAll(ids[3]!, "it");
      });
      const one = yield* renamed(1);
      assert.deepInclude(JSON.parse(one), { changes: 0, stayed: LINE });
      assert.include(one, "Someone changed it since.");
      assert.strictEqual(yield* renamed(2), one);

      // The same of records they removed, once a role shows them less.
      const [open, hidden] = yield* act("dev", [
        job("open", { keeper: "dev" }),
        job("hidden", { keeper: "dev", secret: "yes" }),
      ]);
      const gone = yield* change("dev", some([open!.id, hidden!.id]), { _tag: "remove" });
      const store = yield* SpaceRecords.SpaceRecords;
      const roles = ["porter"];
      yield* store.setRoles(orgId, { space: "yard", person: "dev", roles, by: "rhea" });
      const back = yield* undo("dev", gone.applied.batch);
      assert.deepInclude(back, { changes: 0, stayed: LINE });
      assert.notInclude(JSON.stringify(back), hidden!.id);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("removes records with their parts and puts all of it back", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* act("rhea", [
        job("a"),
        { do: "add", kind: "steps", with: { job: "$a", what: "Lift" } },
        job("b"),
        { do: "add", kind: "marks", with: { label: "noted" } },
      ]);
      const { checked, applied } = yield* change("rhea", list({ without: [made[2]!.id] }), {
        _tag: "remove",
      });
      assert.deepInclude(checked, { count: 1, changes: 1, undo: { can: true } });
      assert.deepStrictEqual(checked.notices, ["What belongs to them goes with them."]);
      assert.strictEqual((yield* rowsOf("jobs")).length, 1);
      assert.strictEqual((yield* rowsOf("steps")).length, 0);
      assert.deepStrictEqual(yield* undo("rhea", applied.batch), { changes: 1, stays: [] });
      const engine = yield* SpaceEngine.SpaceEngine;
      const back = yield* engine.history(as("rhea"), { orgId, record: made[0]!.id });
      assert.include(
        back.entries.map((one) => one.summary),
        "Put this job back",
      );
      assert.strictEqual((yield* rowsOf("jobs")).length, 2);
      assert.strictEqual((yield* rowsOf("steps")).length, 1);
      const posted = yield* check("rhea", list({ block: "home.marks" }), { _tag: "remove" });
      assert.isFalse(posted.undo.can);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("leaves a removed record gone while its Space has no place for it", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const [big, begun, kept] = yield* act("rhea", [
        job("big", { size: "big", crane: "yes" }),
        job("begun"),
        job("kept"),
      ]);
      yield* act("rhea", [{ do: "move", id: begun!.id, by: "start" }]);
      const { applied } = yield* change("rhea", list(), { _tag: "remove" });
      const { definition } = yield* store.company(orgId);
      const body = YARD.body
        .replace('"of":["small","big"]', '"of":["small","large"]')
        .replaceAll('"doing"', '"busy"');
      const published = yield* store.publish(orgId, {
        sources: [{ ...YARD, version: 2, body }, SHED],
        over: definition,
        checkId: "check",
        by: "rhea",
        holds: true,
      });
      assert.isTrue(published.ok, JSON.stringify(published));
      const back = yield* undo("rhea", applied.batch);
      assert.strictEqual(back.changes, 1);
      assert.sameMembers(
        back.stays.flatMap((one) => one.records.map(({ id }) => id)),
        [big!.id, begun!.id],
      );
      assert.deepStrictEqual(
        (yield* rowsOf("jobs")).map(({ id }) => id),
        [kept!.id],
      );

      // Nor does one come back into a Space that was put away since, where nobody would find it.
      const [tool] = yield* act("rhea", [{ do: "add", kind: "tools", with: { name: "Saw" } }]);
      const { applied: away } = yield* change("rhea", some([tool!.id]), { _tag: "remove" });
      const { sources, definition: over } = yield* store.company(orgId);
      const put = (did: "asleep" | "woken", at: number) =>
        store.publish(orgId, {
          sources,
          over: at,
          checkId: did,
          by: "rhea",
          notes: [
            did === "asleep"
              ? { did, space: "shed", put: true as const }
              : { did, space: "shed", said: [] },
          ],
        });
      assert.isTrue((yield* put("asleep", over)).ok);
      assert.strictEqual((yield* undo("rhea", away.batch)).changes, 0);
      assert.isTrue((yield* put("woken", over + 1)).ok);
      assert.strictEqual((yield* undo("rhea", away.batch)).changes, 1);
      assert.strictEqual((yield* rowsOf("tools")).length, 1);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("says that what a removed record links to is gone only to who can open it", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      yield* store.setRoles(orgId, {
        space: "yard",
        person: "zoya",
        roles: ["porter"],
        by: "rhea",
      });
      const undone = Effect.fnUntraced(function* (secret: string) {
        const [on] = yield* act("rhea", [job("on")]);
        const [slip] = yield* act("zoya", [
          { do: "add", kind: "slips", with: { name: "S", job: on!.id } },
        ]);
        const { applied } = yield* change("zoya", some([slip!.id]), { _tag: "remove" });
        yield* act("rhea", [
          { do: "edit", id: on!.id, with: { secret } },
          { do: "reverse", id: on!.id },
        ]);
        return (yield* undo("zoya", applied.batch)).stays.map((one) => one.say);
      });
      assert.deepStrictEqual(yield* undone("no"), ["Something it links to is gone."]);
      assert.deepStrictEqual(yield* undone("yes"), ["A rule in this Space keeps it as it is."]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("takes back what a move made, and says when a move has no way back", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* act("rhea", [job("a"), job("b")]);
      const billed = yield* change("rhea", list(), { _tag: "move", by: "bill" });
      assert.deepStrictEqual(billed.checked.notices, [
        "This also adds 2 slips, as the Space does by itself.",
      ]);
      assert.strictEqual((yield* rowsOf("slips")).length, 2);
      assert.deepStrictEqual(yield* undo("rhea", billed.applied.batch), { changes: 2, stays: [] });
      assert.strictEqual((yield* rowsOf("slips")).length, 0);
      assert.deepStrictEqual(
        (yield* rowsOf("jobs")).map((row) => row.stage),
        ["open", "open"],
      );
      const shut = yield* check("rhea", list(), { _tag: "move", by: "shut" });
      assert.strictEqual(shut.changes, 2);
      assert.isFalse(shut.undo.can);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a step that adds one for each says how many first, and all of them go back", () =>
    Effect.gen(function* () {
      yield* seed;
      const [a] = yield* act("rhea", [
        job("a"),
        ...["North", "South", "East"].map((name) => ({
          do: "add" as const,
          kind: "gates",
          with: { name },
        })),
      ]);
      const id = a!.id;
      const engine = yield* SpaceEngine.SpaceEngine;
      const step = Effect.map(
        engine.page(as("rhea"), { orgId, space: "yard", record: id }),
        (page) => page.about?.can.find((one) => one.id === "pass_all"),
      );
      const passes = Effect.map(rowsOf("passes"), (rows) => rows.length);
      const move: AvalonEngineManyChange = { _tag: "move", by: "pass_all" };
      assert.deepInclude(yield* step, { adds: { count: 3, what: "3 passes" }, confirm: false });

      const { checked, applied } = yield* change("rhea", some([id]), move);
      assert.deepInclude(checked, { changes: 1, same: 0, undo: { can: true } });
      assert.strictEqual(yield* passes, 3);
      assert.deepInclude(yield* step, { adds: { count: 0, what: "0 passes" } });
      assert.strictEqual((yield* check("rhea", some([id]), move)).changes, 0);
      assert.deepStrictEqual(yield* undo("rhea", applied.batch), { changes: 1, stays: [] });
      assert.strictEqual(yield* passes, 0);
      assert.deepInclude(yield* step, { adds: { count: 3, what: "3 passes" } });

      // One of them is somebody's work by now, so none of them goes.
      const again = yield* change("rhea", some([id]), move);
      const [pass] = yield* rowsOf("passes");
      yield* act("rhea", [{ do: "edit", id: pass!.id, with: { note: "Wet paint" } }]);
      const kept = yield* undo("rhea", again.applied.batch);
      assert.deepStrictEqual(
        kept.stays.map((one) => one.say),
        ["Someone changed it since."],
      );
      assert.strictEqual(yield* passes, 3);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("hands over a person's unfinished work across Spaces, and only that", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* act("rhea", [
        job("a"),
        job("b", { paid_by: "rhea" }),
        job("c", { keeper: "dev", paid_by: "rhea" }),
        { do: "add", kind: "tools", with: { name: "saw", holder: "rhea" } },
        job("d"),
      ]);
      yield* act("rhea", [{ do: "move", id: made[4]!.id, by: "shut" }]);
      const many = yield* SpaceMany.SpaceMany;
      assert.deepStrictEqual(yield* many.held(as("rhea"), { orgId, person: "rhea" }), {
        count: 3,
        spaces: [
          { space: "shed", name: "Shed", count: 1 },
          { space: "yard", name: "Yard", count: 2 },
        ],
        what: "2 jobs and 1 tool",
      });
      const pick: AvalonEngineManyPick = { _tag: "person", person: "rhea" };
      const { checked, applied } = yield* change("rhea", pick, { _tag: "give", to: "zoya" });
      assert.strictEqual(checked.changes, 3);
      assert.strictEqual(checked.notices.length, 1);
      assert.include(checked.notices[0]!, "Zoya Khan can't open any of them yet.");
      const jobs = yield* rowsOf("jobs");
      assert.sameMembers(
        jobs.map((row) => `${String(row.cells.name)} ${String(row.cells.keeper)}`),
        ["a zoya", "b zoya", "c dev", "d rhea"],
      );
      assert.strictEqual(jobs.filter((row) => row.cells.paid_by === "rhea").length, 2);
      assert.strictEqual((yield* undo("rhea", applied.batch)).changes, 3);
      assert.strictEqual((yield* many.held(as("rhea"), { orgId, person: "rhea" })).count, 3);
      // Someone who may open one of those Spaces hears only of what they see there.
      assert.strictEqual((yield* many.held(as("dev"), { orgId, person: "rhea" })).count, 2);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("holds at 2,000 records", () =>
    Effect.gen(function* () {
      yield* seed;
      for (let at = 0; at < 2_000; at += 200)
        yield* act(
          "rhea",
          Array.from({ length: 200 }, (_, n) =>
            job(`job${at + n}`, { crane: (at + n) % 4 === 0 ? "no" : "yes" }),
          ),
        );
      const big: AvalonEngineManyChange = { _tag: "set", with: { size: "big" } };
      const checked = yield* check("rhea", list(), big);
      assert.deepInclude(checked, { count: 2_000, changes: 1_500 });
      assert.strictEqual(checked.stays[0]!.count, 500);
      const { applied } = yield* change("rhea", list(), big);
      assert.strictEqual(applied.changes, 1_500);
      const undone = yield* undo("rhea", applied.batch);
      assert.strictEqual(undone.changes, 1_500);
    }).pipe(Effect.provide(testLayer)),
  );
});
