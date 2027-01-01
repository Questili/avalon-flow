import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as SpaceEngine from "./SpaceEngine.ts";
import * as SpaceRecords from "./SpaceRecords.ts";
import * as SpaceViews from "../views/SpaceViews.ts";
import * as SpaceMany from "../many/SpaceMany.ts";
import { readyImport, saveImport } from "../transfer/importSave.ts";
import { prepareActCard, runActPlan } from "../build/actCard.ts";
import type { Cmd } from "../types.ts";
import * as SpaceTransfer from "../transfer/SpaceTransfer.ts";

const orgId = AvalonOrgId.make("org");
const TODAY = "2026-12-22";
/** Invented: a finished visit brings its contract's next one, which the crew may not open. */
const DESK = {
  space: "desk",
  version: 1,
  body: JSON.stringify({
    space: "desk",
    name: "Desk",
    kinds: {
      boxes: { title: "code", fields: { code: { type: "text", need: true } } },
      visits: {
        title: "name",
        fields: { name: { type: "text", need: true }, contract: { type: "link", to: "contracts" } },
        stages: { open: {}, finished: {} },
        moves: {
          finish: { from: ["open"], to: "finished" },
          reopen: { from: ["finished"], to: "open" },
        },
        done: "stage = 'finished'",
      },
      calls: {
        title: "name",
        fields: { name: { type: "text", need: true }, plan: { type: "link", to: "plans" } },
      },
      plans: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          due: { type: "date", need: true },
          every: { type: "number", places: 0, need: true },
        },
        values: { had: "count(calls)" },
        done: "had > 0",
        repeats: { on: "due", every: "every", when: "had > 0" },
      },
      contracts: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          due: { type: "date", need: true },
          every: { type: "number", places: 0, need: true },
        },
        values: { finished: "count(visits where stage = 'finished')" },
        done: "finished > 0",
        repeats: { on: "due", every: "every", when: "finished > 0" },
      },
    },
    roles: {
      packer: { boxes: { see: "all", show: "all", do: ["add"] } },
      crew: {
        calls: { see: "all", show: "all", do: ["add"] },
        plans: { see: "due <= today", show: ["name"] },
        visits: { see: "all", show: ["name", "stage"], do: ["finish", "reopen"] },
      },
    },
  }),
};
const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-told-" })),
  Layer.provideMerge(NodeServices.layer),
);
const layer = Layer.merge(SpaceTransfer.layer, SpaceMany.layer).pipe(
  Layer.provideMerge(SpaceViews.layer),
  Layer.provideMerge(SpaceEngine.layer.pipe(Layer.provideMerge(SpaceRecords.layer))),
  Layer.provideMerge(database),
);
const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
let n = 0;
const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<AvalonEngineCommand>,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const result = yield* engine.act(as(name), { orgId, requestId: `r${(n += 1)}`, commands });
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result;
});
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'), ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL)`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const published = yield* store.publish(orgId, {
    sources: [DESK],
    over: definition,
    checkId: "c",
    by: "rhea",
  });
  assert.isTrue(published.ok, JSON.stringify(published));
  yield* store.setRoles(orgId, {
    space: "desk",
    person: "dev",
    roles: ["packer", "crew"],
    by: "rhea",
  });
  return store;
});
const boxes = (store: SpaceRecords.SpaceRecords["Service"]) =>
  Effect.map(
    store.list(orgId, { id: "rhea", owner: true, roles: [] }, { kind: "boxes" }),
    (l) => l!.count,
  );

it.effect("saves nothing for someone whose rights went while their import was worked out", () =>
  Effect.gen(function* () {
    const store = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const engine = yield* SpaceEngine.SpaceEngine;
    const transfer = yield* SpaceTransfer.SpaceTransfer;
    const setAccess = (access: string | null) =>
      sql`UPDATE avalon_people SET access = ${access} WHERE person_id = 'dev'`;
    const setRoles = (roles: ReadonlyArray<string>) =>
      store.setRoles(orgId, { space: "desk", person: "dev", roles, by: "rhea" });
    const saveOnce = Effect.fnUntraced(function* <E, R>(
      code: string,
      meanwhile: Effect.Effect<unknown, E, R>,
    ) {
      const source = { _tag: "paste" as const, text: `Code\n${code}` };
      const input = { orgId, space: "desk", kind: "boxes", source };
      const { fingerprint } = yield* transfer.check(as("dev"), input);
      const asker = yield* engine.asker(as("dev"), orgId);
      const ready = yield* readyImport(asker, { ...input, fingerprint, requestId: code });
      if ("applied" in ready) throw new Error("applied");
      yield* meanwhile;
      return yield* Effect.match(saveImport(asker, ready), {
        onFailure: (error) => (error as { readonly message: string }).message,
        onSuccess: ({ added }) => added,
      });
    });
    assert.strictEqual(yield* saveOnce("kept", Effect.void), 1);
    assert.strictEqual(yield* saveOnce("role", setRoles([])), "Not found.");
    yield* setAccess("co_owner");
    assert.strictEqual(yield* saveOnce("owner", setAccess(null)), "Not found.");
    // Less than an owner now, and still enough.
    yield* setAccess("co_owner");
    const lowered = Effect.andThen(setAccess(null), setRoles(["packer"]));
    assert.strictEqual(yield* saveOnce("packer", lowered), 1);
    // Made an owner, which takes the roles they no longer need.
    const raised = Effect.andThen(setRoles([]), setAccess("co_owner"));
    assert.strictEqual(yield* saveOnce("raised", raised), 1);
    yield* Effect.andThen(setAccess(null), setRoles(["packer"]));
    const left = sql`UPDATE avalon_people SET removed_at = '2026-12-22T01:00:00.000Z'
      WHERE person_id = 'dev'`;
    assert.strictEqual(yield* saveOnce("left", left), "You're no longer in this company.");
    assert.strictEqual(yield* boxes(store), 3);
  }).pipe(Effect.provide(layer)),
);

it.effect("only someone who is an owner at that moment publishes, pauses or gives roles", () =>
  Effect.gen(function* () {
    const store = yield* seed;
    const { definition, sources } = yield* store.company(orgId);
    const publish = (by: string) =>
      store.publish(orgId, { sources, over: definition, checkId: "again", by });
    assert.isFalse((yield* publish("dev")).ok);
    assert.isFalse(yield* store.pause(orgId, "desk", true, "dev"));
    const roles = ["packer"];
    const given = { space: "desk", person: "dev", roles, by: "dev", asOwner: true as const };
    assert.isFalse(yield* store.setRoles(orgId, given));
    const now = yield* store.company(orgId);
    assert.deepStrictEqual([now.definition, now.paused.size], [definition, 0]);
    assert.isTrue(yield* store.setRoles(orgId, { ...given, by: "rhea" }));
    assert.isTrue((yield* publish("rhea")).ok);
  }).pipe(Effect.provide(layer)),
);

it.effect("tells nobody of a record they can't open that their step brought", () =>
  Effect.gen(function* () {
    const store = yield* seed;
    const many = yield* SpaceMany.SpaceMany;
    const made = yield* act(
      "rhea",
      ["a", "b", "c"].flatMap((name): ReadonlyArray<AvalonEngineCommand> => [
        {
          do: "add",
          kind: "contracts",
          as: `k${name}`,
          with: { name: `Hidden ${name}`, due: TODAY, every: 7 },
        },
        { do: "add", kind: "visits", as: name, with: { name, contract: `$k${name}` } },
      ]),
    );
    const idOf = (name: string) => made.wrote.find((one) => one.as === name)!.id;
    const contracts = Effect.map(
      store.list(orgId, { id: "rhea", owner: true, roles: [] }, { kind: "contracts" }),
      (list) => list!.count,
    );

    const done = yield* act("dev", [{ do: "move", id: idOf("a"), by: "finish" }]);
    assert.deepStrictEqual(
      done.wrote.map((one) => one.id),
      [idOf("a")],
    );
    assert.strictEqual(yield* contracts, 4);

    const dev = AvalonPersonId.make("dev");
    const { plan } = yield* prepareActCard({
      orgId,
      askerId: dev,
      owner: false,
      draw: {
        agentId: "chief",
        wakeupId: "w",
        ceiling: "team",
        people: [dev],
        askers: [dev],
      } as never,
      commands: [{ do: "move", id: idOf("b"), by: "finish" }],
    });
    const tapped = yield* runActPlan({ orgId, personId: dev, widgetId: "w", owner: false }, plan);
    assert.notInclude(tapped.outcome.text, "records saved");
    assert.strictEqual(yield* contracts, 5);

    const ask = {
      orgId,
      pick: { _tag: "some" as const, ids: [idOf("c")] },
      change: { _tag: "move" as const, by: "finish" },
    };
    const { fingerprint, notices } = yield* many.check(as("dev"), ask);
    assert.deepStrictEqual(notices, []);
    const { batch } = yield* many.apply(as("dev"), { ...ask, fingerprint, requestId: "m" });
    assert.strictEqual(yield* contracts, 6);
    assert.deepStrictEqual(yield* many.undo(as("dev"), { orgId, batch }), {
      changes: 0,
      stays: [],
      stayed: "Some changes stay.",
    });
    assert.strictEqual(yield* contracts, 6);

    // A call brings its plan's next one, which comes later than its crew may look.
    const transfer = yield* SpaceTransfer.SpaceTransfer;
    yield* act("rhea", [
      { do: "add", kind: "plans", with: { name: "Lumen", due: TODAY, every: 7 } },
    ]);
    const source = { _tag: "paste" as const, text: "Name,Plan\nRang,Lumen" };
    const input = { orgId, space: "desk", kind: "calls", source };
    const checked = yield* transfer.check(as("dev"), input);
    const got = yield* transfer.apply(as("dev"), {
      ...input,
      mapping: checked.mapping,
      fingerprint: checked.fingerprint,
      requestId: "calls",
    });
    assert.strictEqual(got.added, 1);
    // An owner takes all of it back, and the list of whoever brought it in says only their part.
    assert.strictEqual((yield* transfer.undo(as("rhea"), { orgId, batch: got.batch })).removed, 2);
    const { runs } = yield* transfer.runs(as("dev"), { orgId, space: "desk" });
    assert.include(runs[0]!.undone, { removed: 1, left: 0 });
  }).pipe(Effect.provide(layer)),
);

const BILLING = {
  space: "billing",
  version: 1,
  body: `space: billing
name: Billing
kinds:
  bills:
    title: number
    words: {one: Bill, many: Bills}
    fields:
      number: {type: serial, pattern: "B/{company_year}/{000}", at: issue}
      what: {type: text, need: true}
      issued: {type: date, suggest: "today"}
    stages: {draft: {}, issued: {locks: true}}
    moves: {issue: {from: [draft], to: issued, asks: [issued], tap: true}}
    done: "stage = 'issued'"
  deposits:
    posted: true
    title: day
    words: {one: Deposit, many: Deposits}
    fields:
      amount: {type: money, need: true}
      day: {type: date, need: true, suggest: "today"}
  receipts:
    posted: true
    title: day
    words: {one: Receipt, many: Receipts}
    fields:
      bill: {type: link, to: bills, need: true}
      deposit: {type: link, to: deposits}
      amount: {type: money, need: true}
      day: {type: date, need: true, suggest: "today"}
`,
};
it.effect("a card for a payment or an invoice carries the day that may be a slip", () =>
  Effect.gen(function* () {
    const store = yield* seed;
    const { definition } = yield* store.company(orgId);
    const live = yield* store.publish(orgId, {
      sources: [BILLING],
      over: definition,
      checkId: "c",
      by: "rhea",
    });
    assert.isTrue(live.ok, JSON.stringify(live));
    const made = yield* act("rhea", [
      { do: "add", kind: "bills", as: "bill", with: { what: "Site" } },
      { do: "move", id: "$bill", by: "issue", with: { issued: "2026-12-10" } },
      { do: "add", kind: "bills", as: "draft", with: { what: "Logo", issued: "2027-02-05" } },
      { do: "add", kind: "bills", as: "old", with: { what: "Sign", issued: "2026-03-31" } },
      { do: "add", kind: "deposits", as: "deposit", with: { amount: 500, day: "2025-12-10" } },
    ]);
    const idOf = (name: string) => made.wrote.find((one) => one.as === name)!.id;
    const rhea = AvalonPersonId.make("rhea");
    const card = (command: Cmd) =>
      prepareActCard({
        orgId,
        askerId: rhea,
        owner: true,
        draw: {
          agentId: "chief",
          wakeupId: "w",
          ceiling: "team",
          people: [rhea],
          askers: [rhea],
        } as never,
        commands: [command],
      });
    const paid = (day: string, more: Record<string, string> = {}): Cmd => ({
      do: "add",
      kind: "receipts",
      with: { bill: idOf("bill"), amount: 500, day, ...more },
    });
    const ahead = [{ day: "2027-02-05", counts: true }];
    const before = { day: "2026-12-10", title: "B/26-27/001" };
    const cases: ReadonlyArray<readonly [Cmd, unknown]> = [
      [paid(TODAY), []],
      [paid("2027-02-05"), ahead],
      [paid("2025-12-10"), [{ day: "2025-12-10", before }]],
      // The money came in with the deposit, so its day is right.
      [paid("2025-12-10", { deposit: idOf("deposit") }), []],
      // A draft counts for nothing until it goes out, on the day it already had.
      [{ do: "add", kind: "bills", with: { what: "Poster", issued: "2027-02-05" } }, []],
      [{ do: "move", id: idOf("draft"), by: "issue" }, ahead],
      // Its number says the year it is now.
      [
        { do: "move", id: idOf("old"), by: "issue" },
        [{ day: "2026-03-31", years: { day: "2025-26", number: "2026-27" } }],
      ],
    ];
    for (const [command, odd] of cases) {
      const { detail, oddDays, question } = yield* card(command);
      assert.deepStrictEqual(oddDays, odd);
      // An agent reads these back, so the warning stays out of them.
      assert.notMatch(`${question} ${detail}`, /come yet|is before|will say/);
    }
  }).pipe(Effect.provide(layer)),
);
