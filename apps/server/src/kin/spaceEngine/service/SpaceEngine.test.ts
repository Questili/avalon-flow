import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  KinEngineActInput,
  KinEngineActResult,
  type KinEngineCommand,
  KinEngineListBlock,
  KinEnginePageView,
  KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import budget from "../../kinWireBudget.json" with { type: "json" };
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { wireBytes } from "../../wireBudget.testkit.ts";
import { starterSources } from "../starters/starters.ts";
import { makeMemoryStore } from "./memoryStore.ts";
import * as SpaceEngine from "./SpaceEngine.ts";
import * as SpaceRecords from "./SpaceRecords.ts";

// Invented company, people and records only.
const orgId = KinOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(KinEngineActInput);
const sendAct = Schema.encodeEffect(KinEngineActResult);
const sendPage = Schema.encodeEffect(KinEnginePageView);
const sendList = Schema.encodeEffect(KinEngineListBlock);
const database = KinPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-engine-" })),
  Layer.provideMerge(NodeServices.layer),
);
const inMemory = Layer.sync(SpaceRecords.SpaceRecords, () =>
  makeMemoryStore({ sources, today: () => TODAY }),
);
/** Both stores must draw the same pages and hide the same things. */
const STORES = {
  memory: SpaceEngine.layer.pipe(Layer.provideMerge(inMemory), Layer.provideMerge(database)),
  database: SpaceEngine.layer.pipe(
    Layer.provideMerge(SpaceRecords.layer),
    Layer.provideMerge(database),
  ),
};

const as = (name: string, org = orgId) => [
  { _tag: "person" as const, orgId: org, personId: KinPersonId.make(name) },
];
let asked = 0;
const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<KinEngineCommand>,
  requestId = `request-${(asked += 1)}`,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({
    orgId,
    requestId,
    commands,
  });
  const result = yield* engine.act(as(name), input);
  yield* sendAct(result);
  return result;
});
const page = Effect.fnUntraced(function* (name: string, space: string, record?: string) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const view = yield* engine.page(as(name), { orgId, space, ...(record ? { record } : {}) });
  yield* sendPage(view);
  return view;
});
const idOf = (result: KinEngineActResult, name: string) => {
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote.find((one) => one.as === name)!.id;
};

/** Rhea owns. Dev leads one project of a client he can't open. Nita has a role and nothing to do. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL),
      ('nita', ${orgId}, 'nita', 'Nita', ${at}, NULL),
      ('gone', ${orgId}, 'gone', 'Gone', ${at}, NULL)`;
  yield* sql`UPDATE kin_people SET removed_at = ${at} WHERE person_id = 'gone'`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  if ((yield* store.company(orgId)).sources.length === 0)
    assert.isTrue(
      (yield* store.publish(orgId, { sources, over: definition, checkId: "check", by: "rhea" })).ok,
    );
  // A role is held in one Space, so whoever works in two is given it in both.
  for (const person of ["dev", "nita", "gone"]) {
    yield* store.setRoles(orgId, {
      space: "tasks",
      person,
      roles: ["team", "task_worker"],
      by: "rhea",
    });
    yield* store.setRoles(orgId, { space: "projects", person, roles: ["team"], by: "rhea" });
  }
  const made = yield* act("rhea", [
    { do: "add", kind: "clients", as: "client", with: { name: "HIDDEN Lumen" } },
    {
      do: "add",
      kind: "projects",
      as: "app",
      with: { name: "Booking app", client: "$client", lead: "dev", value: 98765432 },
    },
    {
      do: "add",
      kind: "tasks",
      as: "api",
      with: { what: "Build the API", owner: "dev", project: "$app", due: "2026-12-20" },
    },
    {
      do: "add",
      kind: "projects",
      as: "other",
      with: { name: "HIDDEN rebrand", client: "$client" },
    },
    {
      do: "add",
      kind: "tasks",
      with: { what: "HIDDEN pay review", project: "$app", private: "yes" },
    },
    { do: "add", kind: "deals", with: { name: "HIDDEN deal", client: "$client", value: 12345678 } },
  ]);
  return {
    client: idOf(made, "client"),
    app: idOf(made, "app"),
    api: idOf(made, "api"),
    other: idOf(made, "other"),
  };
});
const noneHidden = (seen: unknown, ids: ReadonlyArray<string>) => {
  const text = JSON.stringify(seen);
  for (const hidden of ["HIDDEN", "98765432", "12345678", ...ids.map((id) => `"${id}"`)])
    assert.notInclude(text, hidden);
};

describe.each(["memory", "database"] as const)("SpaceEngine over its %s store", (kept) => {
  const layer = STORES[kept];
  it.effect("draws each person's page with nothing hidden anywhere in it", () =>
    Effect.gen(function* () {
      const { client, app, api, other } = yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;

      const whole = yield* page("rhea", "clients", client);
      assert.strictEqual(whole.screen.title, "HIDDEN Lumen");
      const linked = whole.blocks.filter((block) => block._tag === "list" && block.from);
      assert.sameMembers(
        linked.map((block) => (block._tag === "list" ? block.from : "")),
        ["Projects", "Tasks", "Deals"],
      );

      const tags = ["Pune, west", "Retainer"];
      const quoted = yield* act("rhea", [
        { do: "edit", id: client, with: { tags } },
        {
          do: "add",
          kind: "quotes",
          as: "quote",
          with: { what: "HIDDEN quote", client, valid_until: "2026-12-01" },
        },
      ]);
      const tagged = (yield* page("rhea", "clients", client)).blocks.flatMap((block) =>
        block._tag === "record" && block.row.cells.tags !== undefined ? [block.row.cells.tags] : [],
      );
      assert.deepEqual(tagged, [{ _tag: "texts", texts: tags }]);
      // Its day has passed, but nobody waits on a quote until it is sent.
      const quote = idOf(quoted, "quote");
      const unsent = yield* page("rhea", "invoices", quote);
      assert.deepInclude(unsent.about?.row, { done: false });
      assert.isUndefined(unsent.about?.row.late);
      yield* act("rhea", [
        {
          do: "move",
          id: quote,
          by: "send",
          with: { dated: "2026-11-20", valid_until: "2026-12-01" },
        },
      ]);
      assert.isTrue((yield* page("rhea", "invoices", quote)).about?.row.late);

      for (const [space, record] of [
        ["projects", app],
        ["tasks", api],
        ["projects", undefined],
        ["tasks", undefined],
      ] as const)
        noneHidden(yield* page("dev", space, record), [client, other]);
      const task = yield* page("dev", "tasks", api);
      assert.strictEqual(task.about?.can[0]?.id, "finish");
      assert.include(task.about?.row, { done: false, late: true });
      const record = task.blocks.find((block) => block._tag === "record");
      assert.deepEqual(record?._tag === "record" && record.row.cells.client, {
        _tag: "links",
        to: [{ id: null, title: "Private" }],
      });
      const picked = yield* engine.list(as("dev"), {
        orgId,
        space: "tasks",
        screen: "home",
        block: "pick.projects",
        search: "hidden",
      });
      yield* sendList(picked);
      assert.strictEqual(picked.count, 0);
      const projects = { orgId, space: "projects", screen: "home", block: "home.all" };
      for (const probe of [
        { sort: { name: "value", down: true } },
        { sort: { name: "client", down: true } },
        { filters: [{ name: "client", is: [client] }] },
      ])
        assert.strictEqual(
          (yield* Effect.flip(engine.list(as("dev"), { ...projects, ...probe }))).message,
          "You can't open this.",
        );
      const grouped = yield* engine.list(as("dev"), { ...projects, group: "client" });
      assert.deepEqual(grouped.groups, [{ value: "private", label: "Private", count: 1 }]);
      noneHidden(grouped, [client, other]);

      // His other role alone still says what is late, and never offers to change `suggested`.
      const store = yield* SpaceRecords.SpaceRecords;
      yield* store.setRoles(orgId, {
        space: "tasks",
        person: "dev",
        roles: ["task_worker"],
        by: "rhea",
      });
      const plain = yield* page("dev", "tasks", api);
      assert.include(plain.about?.row, { done: false, late: true });
      const asked = plain.about?.can.flatMap((one) => one.asks.map(({ name }) => name)) ?? [];
      assert.notInclude(asked, "suggested");

      noneHidden(yield* page("nita", "tasks"), [client, app, api, other]);
      noneHidden(yield* engine.spaces(as("nita"), orgId), [client, app, api, other]);
      const missing = yield* Effect.flip(page("nita", "tasks", "tasks:999"));
      for (const [space, id] of [
        ["tasks", api],
        ["projects", app],
        ["clients", client],
        ["deals", undefined],
      ] as const)
        assert.deepEqual(yield* Effect.flip(page("nita", space, id)), missing);
      const refused = yield* act("nita", [{ do: "move", id: api, by: "finish" }]);
      assert.strictEqual(refused._tag, "refused");
      noneHidden(refused, [client, app, api, other]);

      for (const people of [as("gone"), as("rhea", KinOrgId.make("elsewhere")), []])
        assert.strictEqual(
          (yield* Effect.flip(engine.page(people, { orgId, space: "tasks" })))._tag,
          "KinChatError",
        );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("saves a client, project and task together, or nothing", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const together = [
        { do: "add", kind: "clients", as: "c", with: { name: "Orbit" } },
        { do: "add", kind: "projects", as: "p", with: { name: "Site", client: "$c" } },
        { do: "add", kind: "tasks", as: "t", with: { what: "Draw it", project: "$p" } },
      ] as const satisfies ReadonlyArray<KinEngineCommand>;
      const made = yield* act("rhea", together, "once");
      assert.deepEqual(yield* act("rhea", together, "once"), made);
      const orbit = yield* page("rhea", "clients", idOf(made, "c"));
      assert.include(JSON.stringify(orbit.blocks), "Draw it");

      const before = yield* page("rhea", "clients");
      const refused = yield* act("rhea", [
        { do: "add", kind: "clients", as: "c", with: { name: "Tidewell" } },
        { do: "move", id: client, by: "close" },
      ]);
      assert.include(refused, { _tag: "refused", step: 1 });
      assert.deepEqual(yield* page("rhea", "clients"), before);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses an amount given in a currency the record doesn't keep", () =>
    Effect.gen(function* () {
      yield* seed;
      const amount = (currency: string) => ({ minor: 50_000, currency });
      const made = yield* act("rhea", [
        {
          do: "add",
          kind: "invoices",
          as: "invoice",
          with: { what: "Invented audit", currency: "USD", typed_total: amount("USD") },
        },
      ]);
      const invoice = idOf(made, "invoice");
      yield* act("rhea", [{ do: "move", id: invoice, by: "issue", with: { issued: TODAY } }]);
      const pay = (currency: string) =>
        act("rhea", [
          {
            do: "add",
            kind: "payments",
            as: "payment",
            with: { invoice, how: "cash", amount: amount(currency), paid_on: TODAY },
          },
        ]);
      assert.include(yield* pay("INR"), {
        _tag: "refused",
        say: "This is kept in USD.",
        field: "amount",
      });
      yield* pay("USD");
      const shown = (yield* page("rhea", "invoices", invoice)).blocks.flatMap((block) =>
        block._tag === "list" && block.kind === "payments"
          ? block.rows.map((row) => row.cells.amount)
          : [],
      );
      assert.deepEqual(shown, [{ _tag: "money", amounts: [amount("USD")] }]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a page of 40 rows inside its wire budget", () =>
    Effect.gen(function* () {
      const { app } = yield* seed;
      yield* act(
        "rhea",
        Array.from({ length: 45 }, (_, at) => ({
          do: "add" as const,
          kind: "tasks",
          with: { what: `Invented task ${at}`, owner: "rhea", project: app, due: "2027-01-10" },
        })),
      );
      const view = yield* page("rhea", "tasks");
      const [list] = view.blocks.filter((block) => block._tag === "list");
      assert.lengthOf(list?._tag === "list" ? list.rows : [], 40);
      const measured = {
        "engine.home.bytes": wireBytes(KinEnginePageView, view),
        "engine.home.list.bytes": wireBytes(KinEngineListBlock, list),
        "engine.record.bytes": wireBytes(KinEnginePageView, yield* page("rhea", "projects", app)),
      };
      for (const [key, bytes] of Object.entries(measured))
        assert.isAtMost(bytes, budget[key as keyof typeof measured], JSON.stringify(measured));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("pauses a Space for everyone and says so only to those who can open it", () =>
    Effect.gen(function* () {
      const { api } = yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const pause = { orgId, space: "tasks", paused: true };
      assert.strictEqual(
        (yield* Effect.flip(engine.pause(as("dev"), pause))).reason,
        "not_allowed",
      );
      assert.isTrue((yield* engine.pause(as("rhea"), pause)).paused);
      assert.include(yield* act("dev", [{ do: "move", id: api, by: "finish" }]), {
        _tag: "refused",
        step: 0,
      });
      assert.deepEqual((yield* page("dev", "tasks", api)).about?.can, []);
      yield* engine.pause(as("rhea"), { ...pause, paused: false });
      yield* act("dev", [{ do: "move", id: api, by: "finish" }]);
      const [change] = yield* engine
        .changes(as("dev"), { orgId, after: 1 })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.include(change?.kinds ?? [], "tasks");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "omits moves already ruled out by visible fields while keeping them where they fit",
    () =>
      Effect.gen(function* () {
        const { api } = yield* seed;
        const made = yield* act("rhea", [
          {
            do: "add",
            kind: "tasks",
            as: "promise",
            with: { what: "Send wireframes", owner: "rhea", type: "promise" },
          },
        ]);
        const promise = idOf(made, "promise");
        const plain = yield* page("rhea", "tasks", api);
        const promised = yield* page("rhea", "tasks", promise);
        assert.notInclude(plain.about?.row.can ?? [], "made_by_mistake");
        assert.include(promised.about?.row.can ?? [], "made_by_mistake");
        const finish = plain.about?.can.find((one) => one.id === "finish");
        assert.deepEqual(finish?.backSteps?.doing, ["reopen", "start"]);
      }).pipe(Effect.provide(layer)),
  );
});
