// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import { readBell } from "../../bell/bell.ts";
import { tellJoined } from "../../people/joined.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { fullCheck } from "../checker/full.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { commandsOf } from "../build/records.ts";
import { starterSources } from "../starters/starters.ts";
import type { Source } from "../types.ts";
import { quietWith } from "../waits/goingQuiet.ts";
import { readMySpaceWaits } from "../waits/query.ts";
import { companyFile } from "../../work/companyFile.ts";
import { sweepOrg } from "../waits/sweep.ts";
import { PROMISES, promisesBody } from "./builtIn.ts";
import { installPromises } from "./install.ts";

// Invented company, people and records only.
const orgId = AvalonOrgId.make("org");
const rhea = AvalonPersonId.make("rhea");
const zoya = AvalonPersonId.make("zoya");
const dev = AvalonPersonId.make("dev");
const TODAY = "2026-12-22";
const NOON = Date.UTC(2026, 11, 22, 12, 0);

const layer = SpaceEngine.layer.pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-promises-" })),
  Layer.provideMerge(NodeServices.layer),
);

const LOANS = `space: loans
name: Camera kit
kinds:
  loans:
    title: what
    words: {one: Loan, many: Loans}
    fields:
      what: {type: text, need: true}
      who: {type: person, need: true}
      back: {type: date}
    stages: {out: {}, home: {}}
    moves:
      return: {from: [out], to: home}
    done: "stage = 'home'"
    waits: {on: who, by: back, say: Return it}
roles:
  crew:
    loans: {see: "who = me", do: [return]}
screens:
  home:
    all: {list: loans, show: [what, who, back]}
`;

const as = (id: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId: id }];
let requests = 0;
/** A company with an owner and two teammates, and no Space of its own. */
const started = Effect.gen(function* () {
  yield* TestClock.setTime(NOON);
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      (${dev}, ${orgId}, 'dev', 'Dev', ${at}, 'member')`;
  const store = yield* SpaceRecords.SpaceRecords;
  const engine = yield* SpaceEngine.SpaceEngine;
  yield* installPromises(orgId, rhea);
  const act = (id: AvalonPersonId, ...commands: ReadonlyArray<AvalonEngineCommand>) =>
    engine.act(as(id), { orgId, requestId: `request-${(requests += 1)}`, commands });
  const done = Effect.fnUntraced(function* (
    id: AvalonPersonId,
    ...commands: ReadonlyArray<AvalonEngineCommand>
  ) {
    const result = yield* act(id, ...commands);
    if (result._tag !== "done") throw new Error(JSON.stringify(result));
    return result.wrote.map((one) => one.id);
  });
  const keep = (id: AvalonPersonId, fields: Record<string, string>) =>
    Effect.map(done(id, { do: "add", kind: PROMISES, with: fields }), ([one]) => one!);
  /** What "Waiting on you" shows someone, as "Space: title". */
  const waitingOn = Effect.fnUntraced(function* (id: AvalonPersonId) {
    const { items } = yield* readMySpaceWaits({
      orgId,
      who: yield* store.who(orgId, { id, owner: id === rhea }),
      moment: `${TODAY}T12:00`,
      holds: [],
    });
    return items.map((item) => `${item.spaceName}: ${item.title}`);
  });
  const toldOf = (id: AvalonPersonId) =>
    Effect.map(readBell(orgId, id), ({ items }) => items.map((item) => item.title));
  /** Every entry there is, with who looks after it and its step. */
  const entries = Effect.gen(function* () {
    const owner = yield* store.who(orgId, { id: rhea, owner: true });
    const found = yield* store.list(orgId, owner, { kind: PROMISES, size: 50 });
    return (found?.rows ?? []).map(
      (row) => `${row.cells.what} / ${row.cells.holder} / ${row.stage} / ${row.cells.due ?? "-"}`,
    );
  });
  const addSpace = Effect.fnUntraced(function* (...added: ReadonlyArray<Source>) {
    const { sources, definition } = yield* store.company(orgId);
    const result = yield* store.publish(orgId, {
      sources: [...sources.filter((one) => !added.some((it) => it.space === one.space)), ...added],
      over: definition,
      checkId: "test",
      by: rhea,
    });
    if (!result.ok) throw new Error(result.say);
  });
  const loans = Effect.gen(function* () {
    yield* addSpace({ space: "loans", version: 1, body: LOANS });
    yield* store.setRoles(orgId, { space: "loans", person: null, roles: ["crew"], by: rhea });
    return yield* done(
      rhea,
      { do: "add", kind: "loans", with: { what: "Lens", who: zoya, back: "2026-12-20" } },
      { do: "add", kind: "loans", with: { what: "Tripod", who: rhea, back: "2026-12-24" } },
      { do: "add", kind: "loans", with: { what: "Someday", who: zoya } },
    );
  });
  return {
    sql,
    store,
    engine,
    act,
    done,
    keep,
    waitingOn,
    toldOf,
    entries,
    addSpace,
    loans,
  };
});

it("passes the whole check every Space passes before it goes live", () => {
  const sources = [{ space: PROMISES, version: 1, body: promisesBody() }];
  const report = fullCheck({ sources, before: [], depth: "full", written: [PROMISES] });
  assert.strictEqual(report.result, "passed", JSON.stringify(report.problems));
});

it.effect("a company with no Spaces keeps a promise through a restart and a leaver", () =>
  Effect.gen(function* () {
    const { sql, engine, store, act, keep, waitingOn, toldOf } = yield* started;
    // Quiet: no Space in the navigation, and nothing waits.
    assert.deepEqual((yield* engine.spaces(as(rhea), orgId)).spaces, []);
    assert.deepEqual(yield* waitingOn(rhea), []);

    yield* keep(zoya, { what: "Send the drawings", due: TODAY });
    yield* keep(rhea, { what: "Private pay talk", due: TODAY, private: "yes", holder: rhea });
    assert.deepEqual(yield* waitingOn(zoya), ["Promises and dates: Send the drawings"]);
    yield* sweepOrg(orgId, NOON);
    assert.deepEqual(yield* toldOf(zoya), ["Send the drawings"]);

    // The host starts again: nothing is added twice, and nothing is lost.
    const before = (yield* store.company(orgId)).definition;
    yield* installPromises(orgId, rhea);
    assert.strictEqual((yield* store.company(orgId)).definition, before);
    assert.deepEqual(yield* waitingOn(zoya), ["Promises and dates: Send the drawings"]);

    // What Settings → Company counts, by the names it reads them by (`avalonPromises.ts`).
    const { blocks } = yield* engine.page(as(rhea), { orgId, space: PROMISES });
    const open = blocks.find((one) => one._tag === "list" && one.id === "home.open");
    assert.deepEqual(open?._tag === "list" ? open.rows.map((row) => row.cells.act_by) : [], [
      TODAY,
      TODAY,
    ]);
    // That a newcomer has it too is no news.
    yield* tellJoined({ orgId, personId: dev, name: "Dev" });
    const { items } = yield* readBell(orgId, rhea);
    assert.include(
      items.map((item) => item.line),
      "They can chat with the team",
    );

    // Dev sees neither what Zoya owes nor what only owners may, and can't touch them.
    const page = yield* engine.page(as(dev), { orgId, space: PROMISES });
    assert.notInclude(JSON.stringify(page), "drawings");
    assert.notInclude(
      JSON.stringify(yield* engine.page(as(zoya), { orgId, space: PROMISES })),
      "pay talk",
    );
    assert.strictEqual(
      (yield* act(dev, { do: "move", id: `${PROMISES}:1`, by: "finish" }))._tag,
      "refused",
    );

    // Written out, each reads only their own part.
    const text = (id: AvalonPersonId) =>
      Effect.map(
        companyFile([{ _tag: "person", orgId, personId: id }], { orgId }),
        (file) => file.text,
      );
    assert.include(yield* text(rhea), "Private pay talk");
    assert.include(yield* text(zoya), '"looked_after_by": "zoya"');
    assert.notInclude(yield* text(zoya), "Private pay talk");
    assert.notInclude(yield* text(dev), PROMISES);

    // Whoever looked after it leaves: it falls to the owner.
    yield* sql`UPDATE avalon_people SET removed_at = ${`${TODAY}T12:00:00.000Z`}
      WHERE person_id = ${zoya}`;
    assert.include(yield* waitingOn(rhea), "Promises and dates: Send the drawings");
  }).pipe(Effect.provide(layer)),
);

it.effect("two agents that heard the same message keep it once", () =>
  Effect.gen(function* () {
    const { store, entries } = yield* started;
    const owner = yield* store.who(orgId, { id: rhea, owner: true });
    const hear = (what: string, turn: string) =>
      store.act(orgId, owner, {
        requestId: turn,
        via: `turn:${turn}`,
        commands: [
          { do: "add", kind: PROMISES, with: { what, due: "2026-12-24", source: "message:1" } },
        ],
      });
    const said = yield* Effect.all([hear("Send the deck", "one"), hear("Deck to Alder", "two")], {
      concurrency: "unbounded",
    });
    assert.lengthOf(
      said.filter((one) => "ok" in one),
      1,
    );
    assert.include(JSON.stringify(said), "This was already kept from the same message.");
    assert.lengthOf(yield* entries, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("pausing a Space goes on reminding of what is still due there, once", () =>
  Effect.gen(function* () {
    const { store, engine, done, waitingOn, toldOf, entries, addSpace, loans } = yield* started;
    const [lens] = yield* loans;
    assert.deepEqual(yield* waitingOn(zoya), ["Camera kit: Lens"]);

    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: true });
    assert.deepEqual(yield* waitingOn(zoya), ["Promises and dates: Lens"]);
    yield* sweepOrg(orgId, NOON);
    assert.deepEqual(yield* toldOf(zoya), ["Lens"]);
    // What has no day yet was asked of nobody, so it isn't now either.
    assert.deepEqual((yield* entries).toSorted(), [
      `Lens / ${zoya} / open / 2026-12-20`,
      `Tripod / ${rhea} / open / 2026-12-24`,
    ]);

    // On again, the record itself reminds. Paused twice, nothing is kept twice.
    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: false });
    assert.deepEqual(yield* waitingOn(zoya), ["Camera kit: Lens"]);
    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: true });
    assert.lengthOf(yield* entries, 2);
    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: false });

    // Finished there, it is finished here too.
    yield* done(rhea, { do: "move", id: lens!, by: "return" });
    yield* sweepOrg(orgId, NOON);
    assert.include(yield* entries, `Lens / ${zoya} / done / 2026-12-20`);
    assert.deepEqual(yield* waitingOn(zoya), []);

    // What came in since the last time is kept too.
    const lend = (what: string) =>
      done(rhea, { do: "add", kind: "loans", with: { what, who: zoya, back: TODAY } });
    yield* lend("Light");
    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: true });
    assert.deepEqual(yield* waitingOn(zoya), ["Promises and dates: Light"]);
    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: false });

    // What waits with no day of its own is asked for in one place too.
    const lending = LOANS.replaceAll("loans", "orders").replace("by: back, say", "say");
    yield* addSpace({ space: "orders", version: 1, body: lending });
    yield* done(rhea, {
      do: "add",
      kind: "orders",
      with: { what: "Batteries", who: rhea },
    });
    yield* engine.pause(as(rhea), { orgId, space: "orders", paused: true });
    assert.include(yield* waitingOn(rhea), "Promises and dates: Batteries");
    yield* engine.pause(as(rhea), { orgId, space: "orders", paused: false });
    assert.deepEqual(
      (yield* waitingOn(rhea)).filter((one) => one.includes("Batteries")),
      ["Camera kit: Batteries"],
    );

    // Archiving it while it is paused still offers to let go of what the pause kept.
    yield* engine.pause(as(rhea), { orgId, space: "orders", paused: true });
    assert.deepEqual(yield* quietWith(orgId, "orders"), {
      count: 1,
      first: ["Batteries"],
      goesOn: true,
    });
    const { sources, definition } = yield* store.company(orgId);
    yield* store.publish(orgId, {
      sources: sources.filter((one) => one.space !== "orders"),
      over: definition,
      checkId: "archive",
      by: rhea,
      letGo: true,
    });
    assert.notInclude(yield* waitingOn(rhea), "Promises and dates: Batteries");

    // An owner may let them go instead, with what was kept from before.
    yield* lend("Flash");
    yield* engine.pause(as(rhea), { orgId, space: "loans", paused: true, letGo: true });
    assert.deepEqual(yield* waitingOn(zoya), []);
    assert.deepEqual(yield* waitingOn(rhea), []);
    assert.lengthOf(yield* entries, 4);
  }).pipe(Effect.provide(layer)),
);

it.effect("a new version that asks for less leaves what it no longer asks for on the list", () =>
  Effect.gen(function* () {
    const { store, waitingOn, entries, addSpace, loans } = yield* started;
    yield* loans;
    // Other words change no reminder.
    yield* addSpace({ space: "loans", version: 2, body: LOANS.replace("Return it", "Bring back") });
    assert.deepEqual(yield* entries, []);
    const fewer = LOANS.replace("by: back, say", "by: back, while: \"what != 'Lens'\", say");
    yield* addSpace({ space: "loans", version: 3, body: fewer });
    assert.deepEqual(yield* entries, [`Lens / ${zoya} / open / 2026-12-20`]);
    // Put away whole, the rest follows.
    const { sources, definition } = yield* store.company(orgId);
    const gone = yield* store.publish(orgId, {
      sources: sources.filter((one) => one.space !== "loans"),
      over: definition,
      checkId: "archive",
      by: rhea,
    });
    assert.isTrue(gone.ok);
    assert.lengthOf(yield* entries, 2);
    assert.deepEqual(yield* waitingOn(zoya), ["Promises and dates: Lens"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("the list stays, whoever asks, beside every ready-made Space and any built on it", () =>
  Effect.gen(function* () {
    const { sql, store, engine, addSpace } = yield* started;
    yield* addSpace(...starterSources());
    const { sources, definition } = yield* store.company(orgId);
    const others = sources.filter((one) => one.space !== PROMISES);
    const change = { over: definition, checkId: "archive", by: rhea };
    const other = { space: PROMISES, version: 2, body: LOANS };
    assert.isFalse((yield* store.publish(orgId, { ...change, sources: [...others, other] })).ok);
    assert.isTrue((yield* store.publish(orgId, { ...change, sources: others })).ok);
    assert.lengthOf((yield* store.company(orgId)).sources, sources.length);
    const pause = engine.pause(as(rhea), { orgId, space: PROMISES, paused: true });
    assert.include((yield* Effect.flip(pause)).message, "part of the app");
    yield* addSpace({
      space: "grants",
      version: 1,
      body: `space: grants
name: Grants
uses:
  ${PROMISES}:
    fields:
      grant: {type: link, to: grants}
kinds:
  grants:
    title: name
    fields:
      name: {type: text, need: true}
screens:
  home:
    all: {list: grants, show: [name]}
`,
    });
    const { c } = yield* store.company(orgId);
    assert.isDefined(c.kinds[PROMISES]?.fields.grant);

    // A company with a Space of its own by that name keeps it as it is.
    const own = AvalonOrgId.make("other");
    yield* sql`INSERT INTO avalon_orgs VALUES (${own}, 'Invented Quarry', ${TODAY})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('mira', ${own}, 'mira', 'Mira', ${TODAY}, 'owner')`;
    const body = LOANS.replace("space: loans", `space: ${PROMISES}`);
    yield* store.publish(own, {
      sources: [{ space: PROMISES, version: 1, body }],
      over: 0,
      checkId: "test",
      by: "mira",
    });
    assert.isFalse(yield* installPromises(own, "mira"));
    assert.strictEqual((yield* store.company(own)).sources[0]?.body, body);
  }).pipe(Effect.provide(layer)),
);

it.effect("words from outside change or close an entry only with a person's tap", () =>
  Effect.gen(function* () {
    const { store, keep } = yield* started;
    const id = yield* keep(rhea, { what: "Studio lease", due: "2027-03-31" });
    const owner = yield* store.who(orgId, { id: rhea, owner: true });
    const taps = Effect.fnUntraced(function* (readOutside: boolean) {
      const company = yield* store.company(orgId);
      const asks = [
        { do: "edit", id, with: { due: "2027-04-30" } },
        { do: "move", id, by: "call_off" },
      ] as const;
      return yield* Effect.forEach(asks, (one) =>
        Effect.map(
          commandsOf(store, orgId, owner, company, [one], readOutside),
          ({ tap }) => tap.length,
        ),
      );
    });
    assert.deepEqual(yield* taps(false), [0, 0], "a person said so in the chat");
    assert.deepEqual(yield* taps(true), [1, 1], "a mail said so");
  }).pipe(Effect.provide(layer)),
);
