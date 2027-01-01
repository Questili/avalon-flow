// oxlint-disable effecttsgo/node-builtin-import -- a Space written as a file is read as one.
import * as NodeFS from "node:fs";
import * as NodeWorkerThreads from "node:worker_threads";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it, vi } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonEngineActInput,
  AvalonEngineActResult,
  type AvalonEngineCommand,
  AvalonEngineListBlock,
  AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { newCompanyProfileJson, readProfile, setProfile } from "../../work/companyProfile.ts";
import { factsOfProfile } from "./companyFacts.ts";
import budget from "../../avalonWireBudget.json" with { type: "json" };
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { wireBytes } from "../../wireBudget.testkit.ts";
import { FACTORY, STUDIO } from "../fixtures/firstMonths.ts";
import { starterSources } from "../starters/starters.ts";
import { tableOf } from "../store/catalog.ts";
import { inTurn } from "../store/readTurns.ts";
import { fullCheck } from "../checker/full.ts";
import { compileSources } from "../company.ts";
import { throughKey } from "../keyRole.ts";
import { usualOrder } from "../listOrder.ts";
import { presetOf } from "./presets.ts";
import { makeMemoryStore } from "./memoryStore.ts";
import { LEAVE } from "../fixtures/leave.ts";
import {
  avalonFormCommand,
  avalonFormStart,
} from "../../../../../../packages/client-runtime/src/avalon/engine/forms.ts";
import { newestIn } from "../store/newest.ts";
import { openViewer } from "../store/viewer.ts";
import type { NewestAsk, SpaceStore, Who } from "../types.ts";
import { reopenerOf } from "./reopening.ts";
import { storeTogether } from "./together.ts";
import * as SpaceEngine from "./SpaceEngine.ts";
import * as SpaceRecords from "./SpaceRecords.ts";

// Invented company, people and records only.
const orgId = AvalonOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(AvalonEngineActInput);
const sendAct = Schema.encodeEffect(AvalonEngineActResult);
const sendPage = Schema.encodeEffect(AvalonEnginePageView);
const sendList = Schema.encodeEffect(AvalonEngineListBlock);
const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-engine-" })),
  Layer.provideMerge(NodeServices.layer),
);
const onDisk = SpaceEngine.layer.pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-engine-" })),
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
  { _tag: "person" as const, orgId: org, personId: AvalonPersonId.make(name) },
];
let asked = 0;
const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<AvalonEngineCommand>,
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
const idOf = (result: AvalonEngineActResult, name: string) => {
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote.find((one) => one.as === name)!.id;
};

/** Rhea owns. Dev leads one project of a client he can't open. Nita has a role and nothing to do. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL),
      ('nita', ${orgId}, 'nita', 'Nita', ${at}, NULL),
      ('gone', ${orgId}, 'gone', 'Gone', ${at}, NULL)`;
  yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'gone'`;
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
      roles: ["team"],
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
        ["Invoices", "Projects", "Tasks", "Deals"],
      );
      const refreshed = yield* engine.list(as("rhea"), {
        orgId,
        space: "clients",
        screen: whole.screen.id,
        record: client,
        block: "client.invoices",
      });
      assert.isFalse(refreshed.can.some((action) => action.id === "add"));
      // They say where one stands as that Space's own lists do: never "Open", and "Overdue" for an invoice.
      const stands = linked.flatMap((block) =>
        block._tag === "list" && ["invoices", "projects"].includes(block.kind)
          ? [
              [
                block.kind,
                block.facts?.late,
                ...block.columns.flatMap(({ name, quiet }) =>
                  name === "stage" || name === "status" ? [name, quiet] : [],
                ),
              ],
            ]
          : [],
      );
      assert.sameDeepMembers(stands, [
        ["projects", "Late", "stage", "open"],
        ["invoices", "Overdue", "status", undefined],
      ]);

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
      assert.isTrue(unsent.about?.can.some((action) => action.id === "make_invoice"));
      assert.isUndefined(addOn(unsent, "invoices"));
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
      assert.strictEqual(picked.empty, "No projects match. Rhea can add one.");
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

      // His role says what is late, and never offers to change `suggested`.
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

      for (const people of [as("gone"), as("rhea", AvalonOrgId.make("elsewhere")), []])
        assert.strictEqual(
          (yield* Effect.flip(engine.page(people, { orgId, space: "tasks" })))._tag,
          "AvalonChatError",
        );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a page carries what its definition says about looks, and no part for a locked record",
    () =>
      Effect.gen(function* () {
        const { client } = yield* seed;
        const made = yield* act("rhea", [
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: { what: "Site", client, due: "2026-12-10" },
          },
          { do: "add", kind: "lines", with: { invoice: "$inv", what: "Work", qty: 1, rate: 5000 } },
        ]);
        const invoice = idOf(made, "inv");
        const lines = Effect.map(page("rhea", "invoices", invoice), (view) =>
          view.blocks.flatMap((one) =>
            one._tag === "list" && one.kind === "lines"
              ? [one.can.some((can) => can.id === "add")]
              : [],
          ),
        );
        assert.deepEqual(yield* lines, [true]);
        yield* act("rhea", [
          { do: "move", id: invoice, by: "issue", with: { issued: "2026-12-01" } },
        ]);
        assert.deepEqual(yield* lines, [false]);

        const home = yield* page("rhea", "invoices");
        assert.strictEqual(home.space.icon, "document");
        const steps = home.space.kinds.find((one) => one.kind === "quotes")!.stages;
        assert.deepEqual(
          steps.filter((one) => one.done).map((one) => one.id),
          ["accepted", "void"],
        );
        const figures = home.blocks.flatMap((one) => (one._tag === "figures" ? one.items : []));
        assert.deepEqual(
          figures.filter((one) => one.late).map((one) => one.name),
          ["overdue"],
        );
        // Accepting a quote or ending a subscription takes more thought than one tap on a row.
        const lists = home.blocks.filter((one) => one._tag === "list");
        assert.isTrue(lists.every((one) => one._tag === "list" && one.facts?.tick === undefined));
      }).pipe(Effect.provide(layer)),
  );
  it.effect("a total says when some of it is hidden, and is left out when all of it is", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      for (const [space, role] of [
        ["clients", "sales"],
        ["deals", "sales"],
      ] as const)
        yield* store.setRoles(orgId, { space, person: "nita", roles: [role], by: "rhea" });
      const openValue = (name: string) =>
        Effect.map(page(name, "deals"), (view) => {
          const one = view.blocks
            .flatMap((block) => (block._tag === "figures" ? block.items : []))
            .find((figure) => figure.name === "open_value");
          return one && [one.value, one.partly];
        });
      const inr = (minor: number) => ({
        _tag: "money" as const,
        amounts: [{ minor, currency: "INR" }],
      });
      assert.isUndefined(yield* openValue("nita"));
      const added = yield* act("nita", [
        { do: "add", kind: "deals", as: "deal", with: { name: "Website", client, value: 50_000 } },
      ]);
      assert.isString(idOf(added, "deal"));
      assert.deepEqual(yield* openValue("nita"), [inr(50_000), true]);
      assert.deepEqual(yield* openValue("rhea"), [inr(12_395_678), undefined]);
      // A count of nothing is left out the same way, and one of something is not.
      const late = Effect.map(page("nita", "tasks"), (view) =>
        view.blocks
          .flatMap((block) => (block._tag === "figures" ? block.items : []))
          .filter((figure) => figure.name === "late")
          .map((figure) => [figure.value, figure.partly]),
      );
      assert.deepEqual(yield* late, []);
      yield* act("nita", [
        {
          do: "add",
          kind: "tasks",
          with: { what: "Invented call", owner: "nita", due: "2026-12-01T10:00" },
        },
      ]);
      assert.deepEqual(yield* late, [[1, true]]);
    }).pipe(Effect.provide(layer)),
  );
  it.effect("saves a client, project and task together, or nothing", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const together = [
        { do: "add", kind: "clients", as: "c", with: { name: "Orbit" } },
        { do: "add", kind: "projects", as: "p", with: { name: "Site", client: "$c" } },
        { do: "add", kind: "tasks", as: "t", with: { what: "Draw it", project: "$p" } },
      ] as const satisfies ReadonlyArray<AvalonEngineCommand>;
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
            with: { invoice, how: "money received", amount: amount(currency), paid_on: TODAY },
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

  it.effect(
    "puts every list of a page in one row, and every number on top, whatever a tab counts",
    () =>
      Effect.gen(function* () {
        const { app } = yield* seed;
        yield* act("rhea", [
          { do: "add", kind: "tasks", with: { what: "Invented", owner: "rhea", project: app } },
        ]);
        const row = Effect.fnUntraced(function* (space: string) {
          const { blocks } = yield* page("rhea", space);
          const lists = blocks.flatMap((block) => (block._tag === "list" ? [block] : []));
          const [first, ...others] = lists;
          for (const one of others) assert.strictEqual(one.insteadOf, first!.id);
          return {
            tabs: lists.map((one) => one.label),
            figures: blocks.flatMap((block) =>
              block._tag === "figures" ? block.items.map((one) => one.label) : [],
            ),
          };
        });
        assert.deepEqual(yield* row("tasks"), {
          tabs: ["Mine", "Team", "Waiting on others", "Suggested", "Done lately", "Dropped"],
          figures: ["Late", "Open", "To confirm"],
        });
        assert.include((yield* row("invoices")).tabs, "Credit notes");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("shows whoever finished a task what was done lately, newest first", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* act("dev", [
        { do: "add", kind: "tasks", as: "first", with: { what: "First", owner: "dev" } },
        { do: "add", kind: "tasks", as: "second", with: { what: "Second", owner: "dev" } },
      ]);
      const finish = (name: string) =>
        act("dev", [{ do: "move", id: idOf(made, name), by: "finish" }]);
      const lately = (who: string) =>
        Effect.map(page(who, "tasks"), ({ blocks }) =>
          blocks.flatMap((block) =>
            block._tag === "list" && block.label === "Done lately" ? [block] : [],
          ),
        );
      yield* finish("second");
      yield* TestClock.adjust("1 hour");
      yield* finish("first");
      const [list] = yield* lately("dev");
      assert.deepEqual(
        list?.rows.map((row) => row.title),
        ["First", "Second"],
      );
      // It goes by when each was finished, and that is no field anyone is given by it.
      assert.notInclude(JSON.stringify(list), "stage_since");
      assert.include(
        list!.can.map((one) => one.id),
        "reopen",
      );
      assert.deepEqual(
        (yield* lately("rhea"))[0]?.rows.map((row) => row.title),
        ["First", "Second"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps when a job was finished in private out of what its list says", () =>
    Effect.gen(function* () {
      yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const names = Array.from({ length: 12 }, (_, at) => `Job ${at}`);
      const made = yield* act("rhea", [
        ...names.map((what) => ({
          do: "add" as const,
          kind: "tasks",
          as: what.replace("Job ", "job_"),
          with: { what, asked_by: "dev" },
        })),
        {
          do: "add",
          kind: "tasks",
          as: "quiet",
          with: { what: "Quiet job", asked_by: "dev", private: "yes", marked_by: "rhea" },
        },
      ]);
      const finish = (name: string) =>
        act("rhea", [{ do: "move", id: idOf(made, name), by: "finish" }]);
      for (const what of names.toReversed()) yield* finish(what.replace("Job ", "job_"));
      yield* TestClock.adjust("2 hours");
      yield* finish("quiet");
      yield* act("rhea", [{ do: "edit", id: idOf(made, "quiet"), with: { private: "no" } }]);
      const lately = (who: string, cursor?: string) =>
        engine.list(as(who), {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.done",
          ...(cursor === undefined ? {} : { cursor }),
        });
      const titles = (list: { readonly rows: ReadonlyArray<{ readonly title: string }> }) =>
        list.rows.map((row) => row.title);
      // The owner was there; to Dev it is a job like the others, with nothing said of when.
      assert.strictEqual(titles(yield* lately("rhea"))[0], "Quiet job");
      const first = yield* lately("dev");
      assert.deepEqual(titles(first), names.slice(0, 10));
      assert.notMatch(
        Buffer.from(first.next!, "base64url").toString("utf8"),
        /\d{4}-\d\d-\d\d|\d\d:\d\d/u,
      );
      assert.deepEqual(titles(yield* lately("dev", first.next)), ["Job 10", "Job 11", "Quiet job"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("offers to open a finished record again only where that would go through", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* act("rhea", [
        { do: "add", kind: "projects", as: "site", with: { name: "Website", lead: "dev" } },
        { do: "add", kind: "tasks", as: "copy", with: { what: "Copy", project: "$site" } },
      ]);
      const [site, copy] = [idOf(made, "site"), idOf(made, "copy")];
      const opener = (space: string, id: string) =>
        Effect.map(page("rhea", space, id), ({ about }) =>
          about!.can.flatMap((one) => (one.reopens === true ? [one.id] : [])),
        );
      assert.deepEqual(yield* opener("tasks", copy), []);
      yield* act("rhea", [{ do: "move", id: copy, by: "finish" }]);
      assert.deepEqual(yield* opener("tasks", copy), ["reopen"]);
      // Nothing may be open in a finished project, so its job can't be opened on its own.
      yield* act("rhea", [{ do: "move", id: site, by: "finish" }]);
      assert.deepEqual(yield* opener("tasks", copy), []);
      const { about } = yield* page("rhea", "tasks", copy);
      assert.include(
        about!.can.map((one) => one.id),
        "reopen",
      );
      assert.deepEqual(yield* opener("projects", site), ["reopen"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a list for a role that isn't shown the step, in the order it was added", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const { definition, sources: live } = yield* store.company(orgId);
      const body = `space: shop
name: Shop
kinds:
  repairs:
    title: what
    fields: { what: { type: text, need: true } }
    stages: { open: {}, fixed: {} }
    moves: { fix: { from: [open], to: fixed } }
    done: "over = 'yes'"
    values: { over: "if(stage = 'fixed', 'yes', 'no')" }
roles:
  counter: { repairs: { see: all, show: [what, over] } }
screens:
  home:
    past: { list: repairs, where: "over = 'yes'", show: [what] }
`;
      const done = yield* store.publish(orgId, {
        sources: [...live, { space: "shop", version: 1, body }],
        over: definition,
        checkId: "shop",
        by: "rhea",
      });
      assert.isTrue(done.ok, JSON.stringify(done));
      yield* store.setRoles(orgId, {
        space: "shop",
        person: "dev",
        roles: ["counter"],
        by: "rhea",
      });
      const made = yield* act("rhea", [
        { do: "add", kind: "repairs", as: "lamp", with: { what: "Lamp" } },
        { do: "add", kind: "repairs", as: "chair", with: { what: "Chair" } },
      ]);
      for (const name of ["lamp", "chair"])
        yield* act("rhea", [{ do: "move", id: idOf(made, name), by: "fix" }]);
      const past = (who: string) =>
        Effect.map(page(who, "shop"), ({ blocks }) =>
          blocks.flatMap((block) =>
            block._tag === "list" ? [block.rows.map((row) => row.title)] : [],
          ),
        );
      assert.deepEqual(yield* past("dev"), [["Lamp", "Chair"]]);
      assert.deepEqual(yield* past("rhea"), [["Chair", "Lamp"]]);
    }).pipe(Effect.provide(layer)),
  );

  /** The add form for a kind on a page, wherever it is offered. */
  const addOn = (view: AvalonEnginePageView, kind: string) =>
    [
      ...(view.about?.can ?? []),
      ...view.blocks.flatMap((one) =>
        one._tag === "list" || one._tag === "buttons" ? one.can : [],
      ),
    ].find((one) => one.id === "add" && one.kind === kind);
  const startOn = (view: AvalonEnginePageView, kind: string, name: string) => {
    const field = addOn(view, kind)?.asks.find((one) => one.name === name);
    const start = field?.start ?? null;
    return start !== null && typeof start === "object" && start._tag === "links"
      ? start.to[0]?.id
      : start;
  };

  it.effect("a form opened on a record takes over the links they share, never a hidden one", () =>
    Effect.gen(function* () {
      const { client, app } = yield* seed;
      const made = yield* act("rhea", [
        { do: "add", kind: "clients", as: "second", with: { name: "Orbit Dental" } },
        { do: "add", kind: "deals", as: "deal", with: { name: "Refresh", client: "$second" } },
        { do: "add", kind: "contacts", as: "asha", with: { name: "Asha", client: "$second" } },
      ]);
      const second = idOf(made, "second");
      const deal = yield* page("rhea", "deals", idOf(made, "deal"));
      for (const kind of ["projects", "tasks", "quotes", "invoices"]) {
        assert.strictEqual(startOn(deal, kind, "client"), second, kind);
        assert.strictEqual(startOn(deal, kind, "deal"), idOf(made, "deal"), kind);
      }
      const internal = idOf(
        yield* act("rhea", [
          {
            do: "add",
            kind: "projects",
            as: "internal",
            with: { name: "Internal", client: null, deal: idOf(made, "deal") },
          },
        ]),
        "internal",
      );
      assert.strictEqual(
        startOn(yield* page("rhea", "projects", internal), "invoices", "client"),
        second,
      );
      const asked = addOn(deal, "tasks")?.asks.find((one) => one.name === "client");
      assert.isUndefined(asked?.more, "what was taken over is in sight");
      const asha = yield* page("rhea", "clients", idOf(made, "asha"));
      assert.strictEqual(startOn(asha, "touches", "client"), second);
      const whole = yield* page("rhea", "projects", app);
      for (const kind of ["tasks", "invoices"]) {
        assert.strictEqual(startOn(whole, kind, "client"), client, kind);
        assert.strictEqual(startOn(whole, kind, "project"), app, kind);
      }
      assert.strictEqual(startOn(whole, "expenses", "project"), app);
      assert.isNull(startOn(whole, "expenses", "supplier"));

      // Dev leads the project and can't open its client.
      const his = yield* page("dev", "projects", app);
      assert.isDefined(addOn(his, "tasks"));
      noneHidden(his, [client]);
      assert.notStrictEqual(startOn(his, "tasks", "client"), second);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a converted quote offers a follow-up invoice even after the first is void", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const quote = idOf(
        yield* act("rhea", [
          {
            do: "add",
            kind: "quotes",
            as: "q",
            with: { what: "Refresh", client, typed_total: 100 },
          },
        ]),
        "q",
      );
      const converted = yield* act("rhea", [{ do: "move", id: quote, by: "make_invoice" }]);
      if (converted._tag !== "done") throw new Error(JSON.stringify(converted));
      const first = converted.wrote.find((row) => row.kind === "invoices")!.id;
      const following = yield* page("rhea", "invoices", quote);
      assert.strictEqual(startOn(following, "invoices", "quote"), quote);
      const voided = yield* act("rhea", [{ do: "move", id: first, by: "void" }]);
      assert.strictEqual(voided._tag, "done");
      const again = yield* page("rhea", "invoices", quote);
      assert.isFalse(again.about?.can.some((action) => action.id === "make_invoice"));
      assert.strictEqual(startOn(again, "invoices", "quote"), quote);
      assert.strictEqual(startOn(again, "invoices", "client"), client);
      const form = addOn(again, "invoices")!;
      const replacement = avalonFormCommand(form, { ...avalonFormStart(form), what: "New design" });
      if (!replacement.ok || !replacement.command) throw new Error(JSON.stringify(replacement));
      assert.strictEqual((yield* act("rhea", [replacement.command]))._tag, "done");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an invoice partly paid shows the same amounts on its project's page as its client's",
    () =>
      Effect.gen(function* () {
        const { client, app } = yield* seed;
        const engine = yield* SpaceEngine.SpaceEngine;
        const rupees = (minor: number) => ({ minor, currency: "INR" });
        const made = yield* act("rhea", [
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: { what: "Retainer", client, project: app, typed_total: rupees(4_720_000) },
          },
        ]);
        const inv = idOf(made, "inv");
        yield* act("rhea", [
          { do: "move", id: inv, by: "issue", with: { issued: TODAY } },
          {
            do: "add",
            kind: "payments",
            with: {
              invoice: inv,
              how: "money received",
              amount: rupees(2_000_000),
              paid_on: TODAY,
            },
          },
        ]);
        const amounts = (space: string, record: string) =>
          Effect.map(engine.page(as("rhea"), { orgId, space, record }), ({ blocks }) =>
            blocks.flatMap((block) =>
              block._tag !== "list" || block.kind !== "invoices"
                ? []
                : block.rows.map(({ cells }) =>
                    block.columns
                      .filter((column) => column.type._tag === "money")
                      .map(({ name }) => [name, cells[name]]),
                  ),
            ),
          );
        const shown = [
          [
            ["total", { _tag: "money" as const, amounts: [rupees(4_720_000)] }],
            ["owed", { _tag: "money" as const, amounts: [rupees(2_720_000)] }],
          ],
        ];
        assert.deepEqual(yield* amounts("projects", app), shown);
        assert.deepEqual(yield* amounts("clients", client), shown);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a project lead can draft bills without taking terms from a hidden client", () =>
    Effect.gen(function* () {
      const { client, app } = yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      yield* store.setRoles(orgId, {
        space: "invoices",
        person: "dev",
        roles: ["project_lead"],
        by: "rhea",
      });
      const terms = yield* act("rhea", [
        { do: "edit", id: client, with: { terms_days: 45, tax_percent: 17 } },
      ]);
      assert.strictEqual(terms._tag, "done");
      for (const kind of ["invoices", "quotes"]) {
        const fields = { what: "Design", project: app };
        const form =
          addOn(yield* page("dev", "projects", app), kind) ??
          addOn(yield* page("dev", "invoices"), kind)!;
        const sent = avalonFormCommand(form, {
          ...avalonFormStart(form),
          what: fields.what,
          project: [{ id: app, text: "Booking app" }],
        });
        if (!sent.ok || !sent.command) throw new Error(JSON.stringify(sent));
        const draft = yield* act("dev", [sent.command]);
        if (draft._tag !== "done") throw new Error(JSON.stringify(draft));
        const id = draft.wrote[0]!.id;
        noneHidden(draft, [client]);
        noneHidden(yield* page("dev", "invoices", id), [client]);
        const row = yield* store.record(orgId, { id: "rhea", owner: true, roles: [] }, id);
        assert.isNull(row?.cells.client);
        assert.strictEqual(row?.cells.tax_percent, 0);
        if (kind === "invoices") assert.isNull(row?.cells.days_to_pay);
        const explicit = yield* act("dev", [{ do: "add", kind, with: { ...fields, client } }]);
        assert.strictEqual(explicit._tag, "refused");
        noneHidden(explicit, [client]);
      }
      const billed = yield* act("rhea", [
        {
          do: "add",
          kind: "invoices",
          as: "bill",
          with: {
            what: "Design",
            project: app,
            client,
            typed_total: { minor: 100_000, currency: "INR" },
          },
        },
        { do: "move", id: "$bill", by: "issue", with: { issued: TODAY } },
      ]);
      const seen = yield* page("dev", "invoices", idOf(billed, "bill"));
      assert.match(seen.screen.title, /^INV/);
      noneHidden(seen, [client]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("starts with the only one a person can open, and says nothing of one they can't", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      for (const space of ["clients", "deals"])
        yield* store.setRoles(orgId, { space, person: "nita", roles: ["sales"], by: "rhea" });
      const picks = (name: string) =>
        Effect.map(page(name, "deals"), (view) => startOn(view, "deals", "client"));
      assert.strictEqual(yield* picks("rhea"), client);
      assert.strictEqual(yield* picks("nita"), client);
      // Optional and asked in sight, so it is there to see and clear; one behind More stays blank.
      const invoices = yield* page("rhea", "invoices");
      assert.strictEqual(startOn(invoices, "invoices", "client"), client);
      const spending = yield* page("rhea", "spending");
      assert.isDefined(addOn(spending, "expenses"));
      assert.isNull(startOn(spending, "expenses", "supplier"));

      yield* act("rhea", [{ do: "edit", id: client, with: { private: "yes" } }]);
      assert.isNull(yield* picks("nita"));
      const second = idOf(
        yield* act("rhea", [{ do: "add", kind: "clients", as: "b", with: { name: "Orbit" } }]),
        "b",
      );
      // There are two, and she is told of the one that is there for her.
      assert.strictEqual(yield* picks("nita"), second);
      noneHidden(yield* page("nita", "deals"), [client]);
      assert.isNull(yield* picks("rhea"));
      // One that is closed is no start for something new.
      yield* act("rhea", [{ do: "edit", id: client, with: { private: "no" } }]);
      yield* act("rhea", [{ do: "move", id: second, by: "close" }]);
      assert.isNull(yield* picks("rhea"));

      const account = idOf(
        yield* act("rhea", [
          {
            do: "add",
            kind: "accounts",
            as: "bank",
            with: { name: "Current", opened_on: "2026-01-01" },
          },
        ]),
        "bank",
      );
      const bank = yield* page("rhea", "bank");
      assert.strictEqual(startOn(bank, "statements", "account"), account);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a Net 15 invoice written on 22 December and issued on the 29th is due on 13 January",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const net = idOf(
          yield* act("rhea", [
            { do: "add", kind: "clients", as: "net", with: { name: "Orbit", terms: "Net 15" } },
          ]),
          "net",
        );
        // Saved just as its form begins, with only what has to be typed.
        const form = addOn(yield* page("rhea", "clients", net), "invoices")!;
        const start = avalonFormStart(form);
        const made = avalonFormCommand(
          form,
          { ...start, what: "Site", typed_total: "500" },
          undefined,
          {
            currency: "INR",
          },
        );
        assert.isTrue(made.ok, JSON.stringify(made));
        const saved = yield* act("rhea", made.ok && made.command ? [{ ...made.command }] : []);
        const id = saved._tag === "done" ? saved.wrote[0]!.id : JSON.stringify(saved);
        const issued = yield* act("rhea", [
          { do: "move", id, by: "issue", with: { issued: "2026-12-29" } },
        ]);
        assert.strictEqual(issued._tag, "done", JSON.stringify(issued));
        const store = yield* SpaceRecords.SpaceRecords;
        const row = yield* store.record(orgId, { id: "rhea", owner: true, roles: [] }, id);
        assert.deepInclude(row?.cells, { due: null, due_on: "2027-01-13" });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("only choices that can't stand together aren't both filled in", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const made = yield* act("rhea", [
        {
          do: "add",
          kind: "invoices",
          as: "inv",
          with: { what: "Site", client, typed_total: { minor: 500, currency: "INR" } },
        },
        { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-01" } },
        {
          do: "add",
          kind: "payments",
          as: "paid",
          with: {
            invoice: "$inv",
            how: "money received",
            amount: { minor: 500, currency: "INR" },
            paid_on: "2026-12-02",
          },
        },
        {
          do: "add",
          kind: "advances",
          as: "early",
          with: { client, amount: { minor: 100, currency: "INR" }, paid_on: "2026-12-02" },
        },
      ]);
      const paid = idOf(made, "paid");
      const early = idOf(made, "early");
      const onPayment = yield* page("rhea", "invoices", paid);
      assert.strictEqual(startOn(onPayment, "receipts", "payment"), paid);
      assert.isNull(startOn(onPayment, "receipts", "advance"));
      const onAdvance = yield* page("rhea", "invoices", early);
      assert.strictEqual(startOn(onAdvance, "receipts", "advance"), early);
      assert.isNull(startOn(onAdvance, "receipts", "payment"));
      // Untouched, it saves.
      const form = avalonFormCommand(
        addOn(onPayment, "receipts")!,
        avalonFormStart(addOn(onPayment, "receipts")!),
      );
      const receipt = yield* act("rhea", form.ok && form.command ? [{ ...form.command }] : []);
      assert.strictEqual(receipt._tag, "done", JSON.stringify(receipt));

      // Any two links would conflict, even with the third still blank.
      const bank = yield* act("rhea", [
        {
          do: "add",
          kind: "expenses",
          as: "ink",
          with: { what: "Ink", amount: { minor: 50, currency: "INR" } },
        },
        {
          do: "add",
          kind: "money_out",
          with: { expense: "$ink", amount: { minor: 50, currency: "INR" }, paid_on: "2026-12-03" },
        },
        {
          do: "add",
          kind: "accounts",
          as: "acc",
          with: { name: "Current", opened_on: "2026-01-01" },
        },
        {
          do: "add",
          kind: "statements",
          as: "dec",
          with: {
            account: "$acc",
            starts: "2026-12-01",
            ends: "2026-12-20",
            opening: { minor: 0, currency: "INR" },
            closing: { minor: 500, currency: "INR" },
          },
        },
        {
          do: "add",
          kind: "bank_lines",
          as: "line",
          with: {
            statement: "$dec",
            day: "2026-12-02",
            what: "In",
            direction: "in",
            amount: { minor: 500, currency: "INR" },
          },
        },
      ]);
      const line = idOf(bank, "line");
      const onLine = yield* page("rhea", "bank", line);
      assert.strictEqual(startOn(onLine, "explanations", "line"), line);
      for (const name of ["money_in", "money_out"])
        assert.isNull(startOn(onLine, "explanations", name), name);
      const gift = yield* act("rhea", [
        {
          do: "add",
          kind: "other_income",
          with: {
            what: "Gift",
            amount: { minor: 500, currency: "INR" },
            received_on: "2026-12-02",
          },
        },
      ]);
      assert.strictEqual(gift._tag, "done");
      const withIncome = yield* page("rhea", "bank", line);
      for (const name of ["money_in", "money_out", "income"])
        assert.isNull(startOn(withIncome, "explanations", name), name);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads the newest a person can open and no more than it is asked for", () =>
    Effect.gen(function* () {
      const { client, app, other } = yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const rhea = { id: "rhea", owner: true, roles: [] };
      const ids = (who: Who, ask: NewestAsk, from: SpaceStore = store) =>
        Effect.map(from.newest(orgId, who, ask), (rows) => rows.map((row) => row.id));
      const linked = { field: "client", to: client };
      yield* act("rhea", [{ do: "add", kind: "projects", as: "p", with: { name: "Last" } }]);
      const [last, ...older] = yield* ids(rhea, { kind: "projects", most: 2 });
      assert.deepEqual(older, [other]);
      assert.notInclude([app, other], last);
      assert.deepEqual(yield* ids(rhea, { kind: "projects", linked, most: 1 }), [other]);
      // Dev opens the project he leads, but not whose it is, so he isn't told it is that client's.
      const dev = yield* store.who(orgId, { id: "dev", owner: false });
      assert.deepEqual(yield* ids(dev, { kind: "projects", most: 2 }), [app]);
      assert.deepEqual(yield* ids(dev, { kind: "clients", most: 2 }), []);
      const nita = yield* store.who(orgId, { id: "nita", owner: false });
      assert.deepEqual(yield* ids(nita, { kind: "projects", linked, most: 2 }), []);
      assert.deepEqual(
        yield* ids(rhea, { kind: "projects", most: 2 }, storeTogether(store, [dev])),
        [],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a contact is no start for a conversation with somebody else's client", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const made = yield* act("rhea", [
        { do: "add", kind: "clients", as: "second", with: { name: "Orbit Dental" } },
        { do: "add", kind: "contacts", as: "asha", with: { name: "Asha", client: "$second" } },
      ]);
      const on = (id: string) =>
        Effect.map(page("rhea", "clients", id), (view) => startOn(view, "touches", "contact"));
      assert.isNull(yield* on(client));
      assert.strictEqual(yield* on(idOf(made, "second")), idOf(made, "asha"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a new record offers the first of each kind that links to it, to whoever may add one",
    () =>
      Effect.gen(function* () {
        const { app } = yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        yield* store.setRoles(orgId, {
          space: "clients",
          person: "nita",
          roles: ["sales"],
          by: "rhea",
        });
        const fresh = idOf(
          yield* act("rhea", [{ do: "add", kind: "clients", as: "c", with: { name: "Orbit" } }]),
          "c",
        );
        const mine = yield* page("rhea", "clients", fresh);
        const first = mine.about?.can[0]?.id;
        for (const kind of ["projects", "invoices", "tasks", "deals"]) {
          const offers = mine.about?.can.filter((one) => one.id === "add" && one.kind === kind);
          assert.lengthOf(offers ?? [], 1, kind);
          assert.isFalse(
            mine.blocks.some(
              (one) =>
                one._tag === "list" &&
                one.kind === kind &&
                one.can.some((action) => action.id === "add"),
            ),
            kind,
          );
          assert.strictEqual(startOn(mine, kind, "client"), fresh, kind);
        }
        // What the Space put first stays first, and the lists themselves stay away while empty.
        assert.strictEqual(first, "add");
        assert.strictEqual(mine.about?.can[0]?.kind, "touches");
        assert.isFalse(mine.blocks.some((one) => one._tag === "list" && one.kind === "projects"));

        const hers = yield* page("nita", "clients", fresh);
        assert.isDefined(addOn(hers, "touches"));
        for (const kind of ["projects", "invoices", "deals"])
          assert.isUndefined(addOn(hers, kind), kind);
        const whole = yield* page("rhea", "projects", app);
        assert.isDefined(addOn(whole, "invoices"));
        // A campaign can bring clients and deals, which is no reason to offer them on every project.
        for (const kind of ["clients", "deals"]) assert.isUndefined(addOn(whole, kind), kind);
        const his = yield* page("dev", "projects", app);
        assert.isUndefined(addOn(his, "invoices"));

        yield* store.pause(orgId, "projects", true, "rhea");
        assert.isUndefined(addOn(yield* page("rhea", "clients", fresh), "projects"));
      }).pipe(Effect.provide(Layer.fresh(layer))),
  );

  it.effect("an invoice says its client's own terms, and a bill starts as the last one did", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const made = yield* act("rhea", [
        { do: "add", kind: "clients", as: "net", with: { name: "Orbit", terms: "Net 15" } },
        { do: "add", kind: "projects", as: "site", with: { name: "Site", client: "$net" } },
        { do: "add", kind: "clients", as: "paper", with: { name: "Paper Co", type: "vendor" } },
      ]);
      const [net, site, paper] = ["net", "site", "paper"].map((name) => idOf(made, name));
      const terms = (space: string, id: string) =>
        Effect.map(page("rhea", space, id), (view) =>
          addOn(view, "invoices")?.asks.find((one) => one.name === "days_to_pay"),
        );
      // In sight, and the project says whose it is, so its client's terms count there too.
      for (const on of [terms("clients", net!), terms("projects", site!)]) {
        const days = yield* on;
        assert.deepInclude(days, { start: 15, from: "client" });
        assert.isUndefined(days?.more);
      }
      assert.isTrue((yield* terms("clients", client))?.more);
      assert.isNull(startOn(yield* page("rhea", "clients", net!), "invoices", "due"));

      const bill = (what: string, category: string, extra = {}) =>
        act("rhea", [
          {
            do: "add",
            kind: "expenses",
            with: {
              what,
              category,
              amount: { minor: 500, currency: "INR" },
              supplier: paper!,
              ...extra,
            },
          },
        ]);
      const on = (name: string) =>
        Effect.map(page("rhea", "clients", paper!), (view) => startOn(view, "expenses", name));
      assert.isNull(yield* on("category"));
      yield* bill("Paper", "office", { paid_with: "cash" });
      yield* bill("Ink", "software", {
        paid_with: "card",
        due: "2027-01-01",
        repeat_every: "month",
      });
      assert.strictEqual(yield* on("category"), "software");
      assert.strictEqual(yield* on("paid_with"), "card");
      // Eleven of one minute: the last one added counts, not the first the clock can tell apart.
      yield* act(
        "rhea",
        Array.from({ length: 11 }, (_, at) => ({
          do: "add" as const,
          kind: "expenses",
          with: {
            what: `Bill ${at}`,
            amount: { minor: 100 + at, currency: "INR" },
            supplier: paper!,
            category: at === 10 ? "rent" : "meals",
            paid_with: "card",
          },
        })),
      );
      assert.strictEqual(yield* on("category"), "rent");
      yield* bill("Ink again", "software", { paid_with: "card" });
      // What makes one repeat, or be owed back, is said anew each time.
      assert.isNull(yield* on("repeat_every"));
      assert.isNull(yield* on("payback"));
      assert.isNull(yield* on("amount"));

      const talked = { client: paper!, how: "meeting", at: "2026-12-21T10:00" };
      yield* act("rhea", [{ do: "add", kind: "touches", with: talked }]);
      const paperPage = yield* page("rhea", "clients", paper!);
      assert.strictEqual(startOn(paperPage, "touches", "how"), "meeting");
      const other = yield* page("rhea", "clients", net!);
      assert.isNull(startOn(other, "touches", "how"));

      // The newest bill is on a hidden project, so a keeper of spending starts from the one before.
      const store = yield* SpaceRecords.SpaceRecords;
      for (const [space, role] of [
        ["spending", "spending_keeper"],
        ["clients", "sales"],
      ] as const)
        yield* store.setRoles(orgId, { space, person: "nita", roles: [role], by: "rhea" });
      yield* bill("HIDDEN trip", "travel", { private: "yes" });
      const hers = yield* page("nita", "clients", paper!);
      assert.strictEqual(startOn(hers, "expenses", "category"), "software");
      noneHidden(hers, []);
      assert.strictEqual(yield* on("category"), "travel");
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
        "engine.home.bytes": wireBytes(AvalonEnginePageView, view),
        "engine.home.list.bytes": wireBytes(AvalonEngineListBlock, list),
        "engine.record.bytes": wireBytes(
          AvalonEnginePageView,
          yield* page("rhea", "projects", app),
        ),
      };
      for (const [key, bytes] of Object.entries(measured))
        assert.isAtMost(bytes, budget[key as keyof typeof measured], JSON.stringify(measured));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asked for one tab at a time, reads that one and counts the others", () =>
    Effect.gen(function* () {
      yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      for (const name of ["rhea", "dev", "nita"])
        for (const space of ["tasks", "projects"]) {
          const whole = yield* page(name, space);
          const one = yield* engine.page(as(name), { orgId, space, oneTab: true });
          const lists = (view: AvalonEnginePageView) =>
            view.blocks.flatMap((block) => (block._tag === "list" ? [block] : []));
          assert.deepStrictEqual(
            lists(one).map((list) => [list.id, list.count]),
            lists(whole).map((list) => [list.id, list.count]),
          );
          const places = Map.groupBy(lists(one), (list) => list.insteadOf ?? list.id);
          for (const tabs of places.values()) {
            const filled = tabs.filter((list) => list.count > 0);
            const [open] = filled.filter((list) => list.later === undefined);
            assert.deepStrictEqual(
              open?.rows,
              open && lists(whole).find((list) => list.id === open.id)!.rows,
            );
            assert.strictEqual(
              filled.filter((list) => list.later).length,
              Math.max(0, filled.length - 1),
            );
          }
        }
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
    }).pipe(Effect.provide(layer)),
  );

  it.effect("offers what the record a form opens on says, and keeps nothing nobody chose", () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const typed_total = { minor: 100_000, currency: "INR" };
      const made = yield* act("rhea", [
        { do: "add", kind: "invoices", as: "bill", with: { what: "Site", client, typed_total } },
        { do: "move", id: "$bill", by: "issue", with: { issued: TODAY } },
        { do: "add", kind: "invoices", as: "draft", with: { what: "Site", client, typed_total } },
        { do: "add", kind: "invoices", as: "nobody", with: { what: "Site", typed_total } },
      ]);
      const bill = idOf(made, "bill");
      const { about } = yield* page("rhea", "invoices", bill);
      // Known only by its number, it is headed by whom it is for.
      assert.deepEqual(about?.facts?.headed, { number: "number", for: "client" });
      assert.match(String(about?.row.cells.number), /^INV/);
      assert.deepEqual(about?.row.cells.client, {
        _tag: "links",
        to: [{ id: client, title: "HIDDEN Lumen" }],
      });
      // Its rules take no money on a draft, whatever is filled in; a credit note may be prepared.
      const draft = yield* page("rhea", "invoices", idOf(made, "draft"));
      const adds = draft.about!.can.flatMap((one) => (one.id === "add" ? [one.kind] : []));
      assert.notInclude(adds, "payments");
      assert.include(adds, "credit_notes");
      const leads = ({ blocks }: typeof draft) =>
        blocks.flatMap((one) => (one._tag === "record" ? (one.lead ?? []) : []));
      assert.deepEqual(leads(draft), ["total", "status", "due_on"]);
      assert.deepEqual(leads(yield* page("rhea", "invoices", bill)), ["owed", "status", "due_on"]);
      // Issuing takes a number for good, so what would go out to nobody says so first.
      const issue = ({ about }: typeof draft) => about!.can.find((one) => one.id === "issue");
      assert.isUndefined(issue(draft)!.blanks);
      const nobody = yield* page("rhea", "invoices", idOf(made, "nobody"));
      assert.deepEqual(issue(nobody)!.blanks, { labels: ["Client"] });
      const pay = about?.can.find((one) => one.kind === "payments");
      const offered = (name: string) => pay?.asks.find((one) => one.name === name)?.start;
      assert.deepEqual(offered("amount"), { _tag: "money", amounts: [typed_total] });
      assert.strictEqual(offered("paid_on"), TODAY);
      assert.isUndefined(about?.can.find((one) => one.id === "add" && one.kind === "lines"));
      const blank = yield* act("rhea", [
        {
          do: "add",
          kind: "payments",
          with: { invoice: bill, how: "money received", paid_on: TODAY },
        },
      ]);
      assert.notStrictEqual(blank._tag, "done");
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

  it.effect(
    "draws a cross-Space overview page with each viewer's own rights and zero trace of unseen Spaces",
    () =>
      Effect.gen(function* () {
        const { client, app } = yield* seed;
        const engine = yield* SpaceEngine.SpaceEngine;
        const store = yield* SpaceRecords.SpaceRecords;

        // Seed Bank, Invoices and Spending records (plus a private invoice dev/nita can never see).
        const created = yield* act("rhea", [
          {
            do: "add",
            kind: "accounts",
            as: "acc",
            with: {
              name: "HIDDEN Main bank",
              bank: "HDFC",
              opening: { minor: 5_000_000, currency: "INR" },
              opened_on: "2026-12-01",
            },
          },
          {
            do: "add",
            kind: "invoices",
            as: "open_inv",
            with: {
              what: "Booking sprint",
              client,
              project: app,
              due: "2026-12-30",
              typed_total: { minor: 100_000, currency: "INR" },
            },
          },
          {
            do: "add",
            kind: "invoices",
            as: "priv_inv",
            with: {
              what: "HIDDEN private invoice",
              client,
              project: app,
              private: "yes",
              due: "2026-12-30",
              typed_total: { minor: 777_700, currency: "INR" },
            },
          },
          {
            do: "add",
            kind: "expenses",
            as: "bill",
            with: {
              what: "HIDDEN cloud bill",
              amount: { minor: 25_000, currency: "INR" },
              due: "2026-12-28",
            },
          },
          {
            do: "add",
            kind: "subscriptions",
            as: "sub",
            with: {
              what: "HIDDEN Figma plan",
              amount: { minor: 4_500, currency: "INR" },
              cycle: "monthly",
              renews: "2027-01-05",
            },
          },
        ]);
        const openInv = idOf(created, "open_inv");
        const privInv = idOf(created, "priv_inv");
        const issued = yield* act("rhea", [
          { do: "move", id: openInv, by: "issue", with: { issued: "2026-12-10" } },
          { do: "move", id: privInv, by: "issue", with: { issued: "2026-12-10" } },
        ]);
        assert.strictEqual(issued._tag, "done");

        // Owner sees Bank, Invoices and Spending together, each block naming its source Space.
        const ownerOverview = yield* page("rhea", "overview");
        assert.strictEqual(ownerOverview.space.space, "overview");
        assert.strictEqual(ownerOverview.space.name, "Money");
        const figBlock = ownerOverview.blocks.find((block) => block._tag === "figures");
        assert.isDefined(figBlock);
        const figureFroms =
          figBlock?._tag === "figures"
            ? figBlock.items.map((one) => `${one.from}:${one.label}`)
            : [];
        assert.includeMembers(figureFroms, [
          "Bank:In the bank",
          "Invoices:Owed",
          "Spending:To pay",
        ]);
        const listFroms = ownerOverview.blocks.flatMap((block) =>
          block._tag === "list" ? [`${block.from}:${block.id}`] : [],
        );
        assert.includeMembers(listFroms, [
          "Invoices:home.owed",
          "Invoices:home.coming_in",
          "Spending:home.to_pay",
          "Spending:home.going_out",
          "Spending:home.renewing",
          "Bank:home.accounts",
        ]);
        const barsBlock = ownerOverview.blocks.find((block) => block._tag === "bars");
        assert.strictEqual(barsBlock?._tag, "bars");
        if (barsBlock?._tag === "bars")
          assert.sameMembers(
            barsBlock.series.map((one) => one.from),
            [undefined, "Spending"],
          );
        // Opening a record from overview uses its home Space's record screen.
        const openedInv = yield* page("rhea", "overview", openInv);
        assert.strictEqual(openedInv.space.space, "invoices");
        assert.isTrue(openedInv.space.readyMade);
        assert.strictEqual(openedInv.about?.row.id, openInv);

        // Next 30 days screen draws coming in, going out and renewing together.
        const next30 = yield* engine.page(as("rhea"), {
          orgId,
          space: "overview",
          screen: "next_30_days",
        });
        yield* sendPage(next30);
        assert.includeMembers(
          next30.blocks.flatMap((block) => (block._tag === "list" ? [block.id] : [])),
          ["next_30_days.coming_in", "next_30_days.going_out", "next_30_days.renewing"],
        );

        // Nita has no roles in Bank, Invoices or Spending: overview leaves zero trace.
        const nitaSpaces = yield* engine.spaces(as("nita"), orgId);
        assert.notInclude(
          nitaSpaces.spaces.map((one) => one.space),
          "overview",
        );
        assert.strictEqual(
          (yield* Effect.flip(page("nita", "overview"))).message,
          "You can't open this.",
        );

        // Dev gets project_lead on Invoices ONLY: sees his project's non-private invoice, zero trace of Bank/Spending/private.
        yield* store.setRoles(orgId, {
          space: "invoices",
          person: "dev",
          roles: ["project_lead"],
          by: "rhea",
        });
        const devSpaces = yield* engine.spaces(as("dev"), orgId);
        // One part is all he can open, so the place is that one tab, under the holder's name.
        const places = (cards: typeof devSpaces.spaces) =>
          cards.flatMap((one) =>
            one.space === "overview" || one.inside !== undefined
              ? [`${one.inside?.name ?? "-"}:${one.space}`]
              : [],
          );
        assert.deepEqual(places(devSpaces.spaces), ["Money:invoices"]);
        const ownerSpaces = (yield* engine.spaces(as("rhea"), orgId)).spaces;
        assert.deepEqual(places(ownerSpaces), [
          "-:overview",
          "Money:invoices",
          "Money:spending",
          "Money:bank",
        ]);
        // Each has its own icon, and someone who can open one part still sees the holder's.
        assert.deepEqual(
          [
            ownerSpaces.find((one) => one.space === "overview"),
            devSpaces.spaces.find((one) => one.space === "invoices"),
          ].map((one) => [one?.icon, one?.inside?.icon]),
          [
            ["money", undefined],
            ["document", "money"],
          ],
        );
        // Paused, it holds nothing: he keeps his one row, and gains none for the paused holder.
        yield* engine.pause(as("rhea"), { orgId, space: "overview", paused: true });
        const whilePaused = (yield* engine.spaces(as("dev"), orgId)).spaces;
        assert.deepEqual(places(whilePaused), []);
        assert.include(
          whilePaused.map((one) => one.space),
          "invoices",
        );
        yield* engine.pause(as("rhea"), { orgId, space: "overview", paused: false });
        // The holder keeps `kinds: []` in the list so record links still route to home Spaces.
        assert.deepEqual(ownerSpaces.find((one) => one.space === "overview")?.kinds, []);
        const devOverview = yield* page("dev", "overview");
        const devText = JSON.stringify(devOverview);
        for (const forbidden of ["Bank", "Spending", "HIDDEN", "777700", "25000", "4500", privInv])
          assert.notInclude(devText, forbidden);
        assert.include(devText, "Booking sprint");
        const devFigs = devOverview.blocks.find((block) => block._tag === "figures");
        const devOwed =
          devFigs?._tag === "figures"
            ? devFigs.items.find((one) => one.name === "invoices.owed")?.value
            : undefined;
        assert.deepEqual(devOwed, {
          _tag: "money",
          amounts: [{ minor: 100_000, currency: "INR" }],
        });
        const devLists = devOverview.blocks.flatMap((block) =>
          block._tag === "list" ? [block.id] : [],
        );
        assert.sameMembers(devLists, [
          "home.owed",
          "home.coming_in",
          "home.recent_in",
          "home.income",
        ]);
        assert.strictEqual(
          (yield* Effect.flip(
            engine.list(as("dev"), {
              orgId,
              space: "overview",
              screen: "home",
              block: "home.accounts",
            }),
          )).message,
          "You can't open this.",
        );

        // Only a teammate limited to their own expenses starts as the payer.
        yield* store.setRoles(orgId, {
          space: "spending",
          person: "nita",
          roles: ["team"],
          by: "rhea",
        });
        const paidBy = Effect.fnUntraced(function* (name: string, says: "start" | "own" = "start") {
          const { blocks } = yield* page(name, "spending");
          const asks = blocks
            .flatMap((block) => ("can" in block ? block.can : []))
            .find((one) => one.id === "add" && one.kind === "expenses")?.asks;
          return ["funded_by", "payback"].map((name) => {
            const field = asks?.find((one) => one.name === name);
            assert.isDefined(field, name);
            return field[says];
          });
        });
        // An owner's bill is the company's until they say they paid it themselves.
        assert.deepEqual(yield* paidBy("rhea"), [undefined, undefined]);
        const payer = { _tag: "people" as const, who: [{ id: "nita", name: "Nita" }] };
        const owner = { _tag: "people" as const, who: [{ id: "rhea", name: "Rhea" }] };
        assert.deepEqual(yield* paidBy("rhea", "own"), [owner, "owed"]);
        assert.deepEqual(yield* paidBy("nita"), [payer, "owed"]);
        const company = yield* store.company(orgId);
        const spending = company.sources.find((one) => one.space === "spending")!;
        const body = spending.body.replace("[owed, not reimbursable]", "[not reimbursable, owed]");
        assert.notStrictEqual(body, spending.body);
        const changed = yield* store.publish(orgId, {
          sources: company.sources.map((one) =>
            one === spending ? { ...one, version: one.version + 1, body } : one,
          ),
          over: company.definition,
          checkId: "reordered",
          by: "rhea",
        });
        assert.isTrue(changed.ok);
        assert.deepEqual(yield* paidBy("rhea", "own"), [owner, "owed"]);
        assert.deepEqual(yield* paidBy("nita"), [payer, "owed"]);

        // What was bought and paid for is saved with its payment, once, and goes with it.
        const paysOf = Effect.fnUntraced(function* (name: string) {
          const { blocks } = yield* page(name, "spending");
          return blocks
            .flatMap((block) => ("can" in block ? block.can : []))
            .find((one) => one.id === "add" && one.kind === "expenses")?.pays;
        });
        assert.deepEqual(yield* paysOf("rhea"), {
          day: "bought",
          payer: "funded_by",
        });
        assert.isUndefined(yield* paysOf("nita"));
        const groceries = {
          do: "add",
          kind: "expenses",
          paid: true,
          with: {
            what: "Groceries",
            amount: { minor: 90_000, currency: "INR" },
            bought: "2026-12-20",
          },
        } as const;
        const bought = yield* act("rhea", [groceries], "groceries");
        assert.deepEqual(yield* act("rhea", [groceries], "groceries"), bought);
        if (bought._tag !== "done") throw new Error(JSON.stringify(bought));
        assert.deepEqual(
          bought.wrote.map((one) => one.kind),
          ["expenses", "money_out"],
        );
        const rhea = { id: "rhea", owner: true, roles: [] };
        const [bill, payment] = bought.wrote.map((one) => one.id);
        const paid = yield* store.record(orgId, rhea, bill!);
        assert.include(paid?.cells, { paid: 90_000, to_pay: 0, status: "paid" });
        assert.include((yield* store.record(orgId, rhea, payment!))?.cells, {
          paid_on: "2026-12-20",
          how: "company paid",
        });
        // A supplier's name typed as the vendor links the bill, for whoever can open that supplier.
        const croma = yield* act("rhea", [
          { do: "add", kind: "clients", as: "croma", with: { name: "Croma", type: "vendor" } },
          { do: "add", kind: "clients", with: { name: "School", type: "other" } },
        ]);
        const lamp = {
          do: "add",
          kind: "expenses",
          as: "lamp",
          with: { what: "Lamp", vendor: "Croma", amount: { minor: 50_000, currency: "INR" } },
        } as const;
        const linked = idOf(yield* act("rhea", [lamp]), "lamp");
        assert.strictEqual(
          (yield* store.record(orgId, rhea, linked))?.cells.supplier,
          idOf(croma, "croma"),
        );
        const unlinked = idOf(
          yield* act("rhea", [
            { ...lamp, with: { ...lamp.with, what: "Books", vendor: "School" } },
          ]),
          "lamp",
        );
        assert.include((yield* store.record(orgId, rhea, unlinked))?.cells, {
          vendor: "School",
          supplier: null,
        });
        const owed = { bought: TODAY, funded_by: "nita", payback: "owed" };
        const hers = idOf(
          yield* act("nita", [{ ...lamp, with: { ...lamp.with, ...owed } }]),
          "lamp",
        );
        assert.isNull((yield* store.record(orgId, rhea, hers))?.cells.supplier);
        const refused = yield* act("nita", [groceries]);
        assert.strictEqual(refused._tag, "refused");
        const gone = yield* act("rhea", [
          { do: "reverse", id: payment! },
          { do: "reverse", id: bill! },
        ]);
        assert.strictEqual(gone._tag, "done");
      }).pipe(Effect.provide(layer)),
  );
});

it.effect(
  "says the disk is full in plain words, keeps nothing half saved, and saves once there is room",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const store = yield* SpaceRecords.SpaceRecords;
      const owner = { id: "rhea", owner: true, roles: [] };
      const many = Array.from({ length: 40 }, (_, at): AvalonEngineCommand => ({
        do: "add",
        kind: "clients",
        with: { name: `Invented client ${at} ${"x".repeat(150)}` },
      }));
      const clients = Effect.map(
        store.list(orgId, owner, { kind: "clients" }),
        (all) => all?.count,
      );
      const [pages] = yield* sql<{ n: number }>`SELECT page_count AS n FROM pragma_page_count`;
      yield* sql.unsafe(`PRAGMA max_page_count = ${pages!.n}`);
      const before = yield* clients;
      const full = yield* Effect.flip(act("rhea", many, "when-full"));
      assert.propertyVal(full, "reason", "limit");
      assert.include(full.message, "out of disk space");
      assert.strictEqual(yield* clients, before);
      yield* sql.unsafe("PRAGMA max_page_count = 1000000");
      yield* act("rhea", many, "when-full");
      yield* act("rhea", many, "when-full");
      assert.strictEqual(yield* clients, before! + many.length);
    }).pipe(Effect.provide(STORES.database)),
);

it.effect("names a field that was taken out of a Space, only to someone who was shown it", () =>
  Effect.gen(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    yield* seed;
    const publish = Effect.fnUntraced(function* (version: number, fields: string) {
      const { definition, sources: live } = yield* store.company(orgId);
      const body = `space: gear
name: Gear
kinds:
  items:
    title: name
    fields:
      name: { type: text, need: true }
${fields}
roles:
  team: { items: { see: all, show: [name${fields.includes("colour") ? ", colour" : ""}], do: [add, edit] } }
`;
      const done = yield* store.publish(orgId, {
        sources: [...live.filter((one) => one.space !== "gear"), { space: "gear", version, body }],
        over: definition,
        checkId: "gear",
        by: "rhea",
      });
      assert.isTrue(done.ok, JSON.stringify(done));
    });
    const colour = "      colour: { type: text, words: Colour }\n";
    const cost = "      cost: { type: number, words: What we paid }\n";
    yield* publish(1, colour + cost);
    yield* store.setRoles(orgId, { space: "gear", person: "dev", roles: ["team"], by: "rhea" });
    const { wrote } = (yield* act("dev", [
      { do: "add", kind: "items", as: "tent", with: { name: "Tent", colour: "red" } },
    ])) as Extract<AvalonEngineActResult, { readonly _tag: "done" }>;
    const told = Effect.fnUntraced(function* (person: string, sent: Record<string, string>) {
      const add = yield* act(person, [
        { do: "add", kind: "items", with: { name: "Kayak", ...sent } },
      ]);
      const edit = yield* act(person, [{ do: "edit", id: wrote[0]!.id, with: sent }]);
      return [add, edit].map((one) => (one._tag === "refused" ? one.say : one._tag));
    });
    const plain = Array(2).fill("You can't change that here.");
    assert.deepStrictEqual(yield* told("dev", { cost: "5" }), plain);
    yield* publish(2, "");
    const gone = Array(2).fill("This Space no longer has “Colour”.");
    assert.deepStrictEqual(yield* told("dev", { colour: "blue" }), gone);
    assert.deepStrictEqual(yield* told("rhea", { colour: "blue" }), gone);
    // Hidden from Dev while it was there, it sounds as it did then, and as one there never was.
    assert.deepStrictEqual(yield* told("dev", { cost: "5" }), plain);
    assert.deepStrictEqual(yield* told("dev", { made_up: "5" }), plain);
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("a record says when nobody can be asked for the answer it waits for", () =>
  Effect.gen(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    yield* seed;
    const { definition, sources: live } = yield* store.company(orgId);
    const leave = { space: "leave", version: 1, body: LEAVE };
    const done = yield* store.publish(orgId, {
      sources: [...live, leave],
      over: definition,
      checkId: "leave",
      by: "rhea",
    });
    assert.isTrue(done.ok, JSON.stringify(done));
    const ask = (person: string) =>
      Effect.map(
        act(person, [
          {
            do: "add",
            kind: "requests",
            as: "trip",
            with: { called: person, first_day: "2027-02-03" },
          },
        ]),
        (made) => idOf(made, "trip"),
      );
    const said = (person: string, id: string) =>
      Effect.map(page(person, "leave", id), (view) => view.about?.unasked);
    yield* store.setRoles(orgId, { space: "leave", person: "dev", roles: ["team"], by: "rhea" });
    const [hers, his] = [yield* ask("rhea"), yield* ask("dev")];
    assert.strictEqual(
      yield* said("rhea", hers),
      "Nobody here can be asked about this. Someone else needs the role “Approver”.",
    );
    // Dev's own waits on Rhea, and once refused nothing waits.
    assert.isUndefined(yield* said("rhea", his));
    assert.isUndefined(yield* said("dev", his));
    yield* store.setRoles(orgId, {
      space: "leave",
      person: "nita",
      roles: ["approver"],
      by: "rhea",
    });
    assert.isUndefined(yield* said("rhea", hers));
    yield* store.setRoles(orgId, { space: "leave", person: "nita", roles: [], by: "rhea" });
    yield* act("rhea", [{ do: "move", id: hers, by: "refuse", with: { answer: "Too busy" } }]);
    assert.isUndefined(yield* said("rhea", hers));
  }).pipe(Effect.provide(STORES.database)),
);

it.effect(
  "a form starts with the one record there is to choose, also for whoever can add another",
  () =>
    Effect.gen(function* () {
      const store = yield* SpaceRecords.SpaceRecords;
      yield* seed;
      const { definition, sources: live } = yield* store.company(orgId);
      const body = NodeFS.readFileSync(new URL("../fixtures/leave.yaml", import.meta.url), "utf8");
      const done = yield* store.publish(orgId, {
        sources: [...live, { space: "leave", version: 1, body }],
        over: definition,
        checkId: "leave",
        by: "rhea",
      });
      assert.isTrue(done.ok, JSON.stringify(done));
      for (const [person, role] of [
        ["dev", "staff"],
        ["nita", "manager"],
      ] as const)
        yield* store.setRoles(orgId, { space: "leave", person, roles: [role], by: "rhea" });
      const starts = (person: string) =>
        Effect.map(page(person, "leave"), (view) => {
          const can = view.blocks.flatMap((one) => (one._tag === "buttons" ? one.can : []));
          const form = can.find((one) => one.kind === "requests");
          return form?.asks.find((one) => one.name === "allowance")?.start;
        });
      const allowance = (person: string) =>
        Effect.map(
          act("rhea", [{ do: "add", kind: "allowances", as: "days", with: { person } }]),
          (made) => idOf(made, "days"),
        );
      assert.isUndefined(yield* starts("dev"));
      const his = yield* allowance("dev");
      const start = yield* starts("dev");
      assert.deepInclude(start, { _tag: "links" });
      assert.include(JSON.stringify(start), `"id":"${his}"`);
      // Also for a manager, who may add another: this is the one there is.
      assert.include(JSON.stringify(yield* starts("nita")), `"id":"${his}"`);
      yield* allowance("rhea");
      assert.isUndefined(yield* starts("nita"));
      assert.include(JSON.stringify(yield* starts("dev")), `"id":"${his}"`);
    }).pipe(Effect.provide(STORES.database)),
);

it.effect("a form starts with an answer worked out from what it doesn't show yet", () =>
  Effect.gen(function* () {
    yield* seed;
    const { blocks } = yield* page("rhea", "plans");
    const asks = blocks
      .flatMap((one) => (one._tag === "buttons" ? one.can : []))
      .find((one) => one.kind === "budgets")?.asks;
    const start = (name: string) => asks?.find((one) => one.name === name)?.start;
    // Its days are only asked for once "chosen days" is picked, so they are surely still blank.
    assert.include(JSON.stringify(start("period")), "each month");
    assert.isUndefined(start("month"));
  }).pipe(Effect.provide(STORES.database)),
);

it.effect(
  "finds the newest by walking back from the last one, with nothing sorted or gathered first",
  () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const store = yield* SpaceRecords.SpaceRecords;
      const viewer = yield* openViewer(
        {
          org: orgId,
          who: { id: "rhea", owner: true, roles: [] },
          today: TODAY,
          people: () => Effect.succeed(new Map()),
        },
        yield* store.company(orgId),
      );
      for (const ask of [
        { kind: "clients", most: 2 },
        { kind: "projects", linked: { field: "client", to: client }, most: 1 },
      ]) {
        const asked = newestIn(viewer.query(), ask)!;
        assert.match(asked.text, /LIMIT \?\d+$/u);
        const plan = yield* sql.unsafe<{ detail: string }>(
          `EXPLAIN QUERY PLAN ${asked.text}`,
          asked.values as ReadonlyArray<unknown>,
        );
        const steps = plan.map((one) => one.detail).join("; ");
        assert.notMatch(steps, /TEMP B-TREE|MATERIALIZE|CO-ROUTINE/u, steps);
      }
    }).pipe(Effect.provide(STORES.database)),
);

it("knows the move that opens each ready-made record again, and takes no other for it", () => {
  const { c } = compileSources(sources);
  const openers = Object.values(c.kinds).flatMap((kind) =>
    kind.done === undefined ? [] : [[kind.name, reopenerOf(c, kind)] as const],
  );
  assert.deepEqual(Object.fromEntries(openers), {
    clients: "reopen",
    dates: "reopen",
    deals: "reopen",
    goals: "reopen",
    milestones: "reopen",
    numbers: "reopen",
    projects: "reopen",
    subscriptions: "not_cancelled",
    tasks: "reopen",
    // Paid by an amount, over by a day, or ended in several ways that each have their own way back.
    budgets: undefined,
    credit_notes: undefined,
    expenses: undefined,
    invoices: undefined,
    quotes: undefined,
    receipts: undefined,
    statements: undefined,
  });
});

it("never takes a step that goes on, such as a refund, for the one that opens a record again", () => {
  const orders = (moves: string, stages = "open: {}, paid: {}, refunded: {}") => {
    const body = `space: shop
name: Shop
kinds:
  orders:
    title: what
    fields: { what: { type: text, need: true }, settled: { type: date } }
    stages: { ${stages} }
    moves: { pay: { from: [open], to: paid }, ${moves} }
    done: "stage = 'paid'"
`;
    const { c, problems } = compileSources([{ space: "shop", body }]);
    assert.deepEqual(problems, []);
    return reopenerOf(c, c.kinds.orders!);
  };
  const refund = "refund: { from: [paid], to: refunded }";
  assert.isUndefined(orders(refund));
  assert.strictEqual(orders(`${refund}, unpay: { from: [paid], to: open }`), "unpay");
  assert.strictEqual(orders(`${refund}, unpay: { from: [paid], to: previous }`), "unpay");
  // Nor one a Space lists before the step it follows, nor one back that fills something in.
  const listedFirst = "open: {}, refunded: {}, paid: {}";
  assert.isUndefined(orders(refund, listedFirst));
  assert.strictEqual(orders(`${refund}, unpay: { from: [paid], to: open }`, listedFirst), "unpay");
  assert.isUndefined(orders("redo: { from: [paid], to: open, sets: { settled: today } }"));
});

it("puts only what is finished newest first, and leaves work still to do in its own order", () => {
  const { c } = compileSources(sources);
  const newest = c.lists.filter(
    (list) => usualOrder(c, { owner: true, roles: [] }, list) === "newest step",
  );
  assert.sameMembers(
    newest.map((list) => list.id),
    [
      "plans__home.past_numbers",
      "projects__home.past",
      "spending__home.cancelled",
      "tasks__home.done",
      "tasks__home.dropped",
    ],
  );
});

it.effect("says who got to a record first, only to someone who may know it", () =>
  Effect.gen(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    const problems = (show: string) => `space: desk
name: Desk
kinds:
  problems:
    title: what
    fields:
      what: { type: text, need: true }
      with: { type: person, words: Looked after by }
    stages: { new: {}, taken: { words: Being worked on } }
    moves:
      take: { from: [new], to: taken, sets: { with: me } }
roles:
  helper: { problems: { see: all, show: [${show}], do: [take, edit] } }
`;
    const publish = Effect.fnUntraced(function* (show: string, version: number) {
      const { definition, sources: live } = yield* store.company(orgId);
      const desk = { space: "desk", version, body: problems(show) };
      const others = live.filter((one) => one.space !== "desk");
      const done = yield* store.publish(orgId, {
        sources: [...others, desk],
        over: definition,
        checkId: "desk",
        by: "rhea",
      });
      assert.isTrue(done.ok, JSON.stringify(done));
    });
    yield* seed;
    yield* publish("what, stage, with", 1);
    for (const person of ["dev", "nita"])
      yield* store.setRoles(orgId, { space: "desk", person, roles: ["helper"], by: "rhea" });
    const id = idOf(
      yield* act("rhea", [{ do: "add", kind: "problems", as: "p", with: { what: "No sound" } }]),
      "p",
    );
    const take = (rev?: number): AvalonEngineCommand => ({
      do: "move",
      id,
      by: "take",
      ...(rev === undefined ? {} : { rev }),
    });
    assert.strictEqual((yield* act("dev", [take(1)]))._tag, "done");
    const second = yield* act("nita", [take()]);
    // The hour is told in the company's zone, which is this computer's until one is set.
    assert.match(
      second._tag === "refused" ? second.say : "",
      /^It is at “Being worked on” now: Dev moved it there at \d+:\d\d [ap]m\. Looked after by: Dev\.$/u,
    );
    assert.propertyVal(
      yield* act("nita", [take(1)]),
      "say",
      "Dev changed this since you opened it. It is at “Being worked on” now. Looked after by: Dev.",
    );
    assert.include(JSON.stringify(yield* act("dev", [take()])), "now: you moved it there");
    // Shown neither the step nor whom it is with, Nita hears no more than before.
    yield* publish("what", 2);
    for (const rev of [undefined, 1])
      assert.notMatch(JSON.stringify(yield* act("nita", [take(rev)])), /Dev|worked/);
    yield* publish("what, stage, with", 3);
    // Two people's edits of one record: different fields both stand, the same one is shown first.
    const edit = (person: string, rev: number, fields: Record<string, string>) =>
      act(person, [{ do: "edit", id, rev, with: fields }]);
    const { rev } = (yield* store.record(orgId, { id: "rhea", owner: true, roles: [] }, id))!;
    assert.strictEqual((yield* edit("rhea", rev, { what: "No picture" }))._tag, "done");
    assert.strictEqual((yield* edit("dev", rev, { with: "nita" }))._tag, "done");
    const beaten = yield* edit("dev", rev, { what: "No sound at all" });
    const over = beaten._tag === "refused" ? beaten.over : undefined;
    assert.deepEqual(over, { rev: rev + 2, by: "Rhea", cells: { what: "No picture" } });
    assert.strictEqual((yield* edit("dev", over!.rev, { what: "No sound" }))._tag, "done");
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("names only who is in the company, and lets who left go back where they were", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const task = (owner: string) =>
      act("rhea", [{ do: "add", kind: "tasks", as: "t", with: { what: "Call them", owner } }]);
    const give = (id: string, owner: string) => act("rhea", [{ do: "edit", id, with: { owner } }]);
    const no = { _tag: "refused" as const, say: "This person isn't in the company." };
    for (const who of ["rhea-ambermill", "gone"]) assert.deepInclude(yield* task(who), no);
    const id = idOf(yield* task("nita"), "t");
    const other = idOf(yield* task("dev"), "t");
    yield* sql`UPDATE avalon_people SET removed_at = '2026-12-22' WHERE person_id = 'nita'`;
    assert.deepInclude(yield* give(other, "nita"), no);
    assert.strictEqual((yield* give(id, "dev"))._tag, "done");
    assert.strictEqual((yield* give(id, "nita"))._tag, "done");
    // What another field holds or held is never answered, whole or in part.
    const store = yield* SpaceRecords.SpaceRecords;
    yield* store.setRoles(orgId, { space: "tasks", person: "dev", roles: ["team"], by: "rhea" });
    yield* act("rhea", [{ do: "edit", id: other, with: { promised_in: "Quietly 942" } }]);
    for (const guess of ["Quietly 942", "Quietly", "nita"])
      assert.deepInclude(
        yield* act("dev", [{ do: "edit", id: other, with: { waiting_on: guess } }]),
        no,
      );
  }).pipe(Effect.provide(STORES.database)),
);

it.effect(
  "a row is late when its definition says so, not when the day it is asked by has passed",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const { definition } = yield* store.company(orgId);
      const body = `space: desk
name: Desk
kinds:
  asks:
    title: what
    fields:
      what: { type: text, need: true }
      who: { type: person, need: true, start: me }
      by: { type: date, need: true }
    stages: { open: {}, closed: {} }
    moves: { close: { from: [open], to: closed } }
    values: { overdue: { is: "if(by + 7 < today, 'yes', 'no')", late: true } }
    done: "stage = 'closed'"
    waits: { on: who, by: by, while: "stage = 'open'", say: Answer }
figures: { asked: "count(asks)" }
screens:
  home:
    now: { figures: [asked, asked by who] }
`;
      const published = yield* store.publish(orgId, {
        sources: [...sources, { space: "desk", version: 1, body }],
        over: definition,
        checkId: "desk",
        by: "rhea",
      });
      assert.isTrue(published.ok);
      const ask = (as: string, by: string) => ({
        do: "add" as const,
        kind: "asks",
        as,
        with: { what: as, by },
      });
      const added = yield* act("rhea", [ask("lately", "2026-12-20"), ask("ages", "2026-11-01")]);
      const late = yield* Effect.forEach(["lately", "ages"], (name) =>
        Effect.map(page("rhea", "desk", idOf(added, name)), (one) => one.about?.row.late),
      );
      assert.deepEqual(late, [undefined, true]);
      // A split stands as bars with people's names, though nobody asked for bars.
      const { blocks } = yield* page("rhea", "desk");
      const drawn = blocks.flatMap((one) => (one._tag === "bars" ? one.series : []));
      assert.deepEqual(
        drawn.flatMap((one) => (one.parts ?? []).map(({ label, value }) => [label, value])),
        [["Rhea", 2]],
      );
      assert.isTrue(blocks.some((one) => one._tag === "figures" && one.items.length === 1));
    }).pipe(Effect.provide(STORES.database)),
);

it.effect("says what marks a record late for another day than the one it is due", () =>
  Effect.gen(function* () {
    yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const { definition } = yield* store.company(orgId);
    const body = `space: gear
name: Gear
kinds:
  machines:
    title: name
    fields:
      name: { type: text, need: true }
      keeper: { type: person, start: me }
      service: { type: date }
      sent: { type: date }
      sign_off: { type: date }
      finished: { type: choice, of: ["yes", "no"], start: "'no'" }
    values:
      sign_by: "if(blank(sign_off), sent, sign_off)"
      unserviced: { is: "if(not blank(service) and service < today, 'yes', 'no')", late: true }
      unsigned: { is: "if(not blank(sign_by) and sign_by < today, 'yes', 'no')", late: true }
    done: "finished = 'yes'"
    waits: { on: keeper, by: sign_by }
`;
    const published = yield* store.publish(orgId, {
      sources: [...sources, { space: "gear", version: 1, body }],
      over: definition,
      checkId: "gear",
      by: "rhea",
    });
    assert.isTrue(published.ok, JSON.stringify(published));
    const added = yield* act("rhea", [
      { do: "add", kind: "machines", as: "one", with: { name: "Press", sign_off: TODAY } },
    ]);
    const facts = (yield* page("rhea", "gear", idOf(added, "one"))).about?.facts;
    assert.strictEqual(facts?.due, "sign_by");
    assert.deepEqual(facts?.lateApart, ["unserviced"]);
    assert.strictEqual(facts?.whoSays, "Keeper");
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("shows how much is left only of what other records use up", () =>
  Effect.gen(function* () {
    yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const { definition } = yield* store.company(orgId);
    const body = `space: dues
name: Dues
kinds:
  dues:
    title: name
    fields:
      name: { type: text, need: true }
      full: { type: money, need: true }
      discount: { type: money, need: true, start: "0" }
    values: { net: "full - discount", paid: "sum(bits.amount)", still: "full - paid" }
    rules:
      fits: { say: "Too much off.", is: "discount <= full" }
      over: { say: "Too much paid.", is: "paid <= full" }
  bits:
    title: due
    fields:
      due: { type: link, to: dues, need: true }
      amount: { type: money, need: true }
`;
    const published = yield* store.publish(orgId, {
      sources: [...sources, { space: "dues", version: 1, body }],
      over: definition,
      checkId: "dues",
      by: "rhea",
    });
    assert.isTrue(published.ok);
    const added = yield* act("rhea", [
      { do: "add", kind: "dues", as: "one", with: { name: "December", full: 300000 } },
    ]);
    const about = (yield* page("rhea", "dues", idOf(added, "one"))).about;
    assert.deepEqual(about?.facts?.level, { left: "still", of: "full" });
  }).pipe(Effect.provide(STORES.database)),
);
it.effect(
  "a list can be added to, and a record's page never holds the list of its kind's name",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const { definition } = yield* store.company(orgId);
      const body = `space: school
name: School
kinds:
  pupils: { title: name, fields: { name: { type: text, need: true }, phone: { type: text } } }
screens:
  home: { all: { list: pupils } }
  pupils: { all: { list: pupils } }
`;
      const published = yield* store.publish(orgId, {
        sources: [...sources, { space: "school", version: 1, body }],
        over: definition,
        checkId: "school",
        by: "rhea",
      });
      assert.isTrue(published.ok);
      const saved = yield* act("rhea", [
        { do: "add", kind: "pupils", as: "one", with: { name: "Ana", phone: "12" } },
      ]);
      // Nobody wrote a button for adding one, so its list has it.
      const home = yield* page("rhea", "school");
      assert.isTrue(
        home.blocks.some((one) => one._tag === "list" && one.can.some(({ id }) => id === "add")),
      );
      const drawn = yield* page("rhea", "school", idOf(saved, "one"));
      assert.deepEqual(
        drawn.blocks.map((block) => block._tag),
        ["record"],
      );
    }).pipe(Effect.provide(STORES.database)),
);

it.effect.each(["memory", "database"] as const)(
  "offers no change to what a month closed, and links to the cheapest, in the %s store",
  (kept) =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const publish = Effect.fnUntraced(function* (space: string, body: string) {
        const { definition, sources: live } = yield* store.company(orgId);
        const sources = [...live, { space, version: 1, body }];
        const ask = { sources, over: definition, checkId: space, by: "rhea" };
        const done = yield* store.publish(orgId, ask);
        assert.isTrue(done.ok, JSON.stringify(done));
      });
      yield* publish("studio", STUDIO);
      const month = { name: "November", starts: "2026-11-01", ends: "2026-11-30" };
      const hour = { what: "Logo", who: "$ana", day: "2026-11-30", spent: 1 };
      const saved = yield* act("rhea", [
        { do: "add", kind: "people", as: "ana", with: { name: "Ana", rate: 1000 } },
        { do: "add", kind: "months", as: "nov", with: month },
        { do: "add", kind: "hours", as: "old", with: hour },
        { do: "add", kind: "hours", as: "new", with: { ...hour, day: "2026-12-01" } },
      ]);
      const offered = Effect.fnUntraced(function* () {
        const { about, blocks } = yield* page("rhea", "studio", idOf(saved, "old"));
        const list = (yield* page("rhea", "studio")).blocks.find(
          (block) => block._tag === "list" && block.kind === "hours",
        );
        assert.isDefined(list, JSON.stringify(blocks));
        const rows = list?._tag === "list" ? list.rows : [];
        const can = (name: string) => rows.find((row) => row.id === idOf(saved, name))?.can;
        return { page: about?.can.map((one) => one.id), old: can("old"), new: can("new") };
      });
      const before = yield* offered();
      assert.sameMembers([...before.old!], ["edit", "bill"]);
      assert.includeMembers([...before.page!], ["edit", "bill", "reverse"]);
      yield* act("rhea", [{ do: "move", id: idOf(saved, "nov"), by: "close" }]);
      const closed = yield* offered();
      assert.deepEqual([closed.old, closed.page], [["bill"], ["bill"]]);
      assert.deepEqual(closed.new, before.new);

      // Each kind is one Space's: the studio has months, and Invoices has quotes.
      yield* publish(
        "factory",
        FACTORY.replaceAll("months", "periods").replaceAll("quotes", "prices"),
      );
      const bought = yield* act("rhea", [
        { do: "add", kind: "suppliers", as: "ace", with: { name: "Ace" } },
        { do: "add", kind: "suppliers", as: "bolt", with: { name: "Bolt" } },
        { do: "add", kind: "items", as: "nail", with: { name: "Nail" } },
        { do: "add", kind: "prices", with: { item: "$nail", supplier: "$ace", price: 12 } },
        { do: "add", kind: "prices", with: { item: "$nail", supplier: "$bolt", price: 10 } },
      ]);
      const items = (yield* page("rhea", "factory")).blocks.find(
        (block) => block._tag === "list" && block.kind === "items",
      );
      assert.include(JSON.stringify(items), `"id":"${idOf(bought, "bolt")}"`);
      assert.notInclude(JSON.stringify(items), idOf(bought, "ace"));
    }).pipe(Effect.provide(STORES[kept])),
);

it.effect("counts working days by the company's own days off and holidays, as they are now", () =>
  Effect.gen(function* () {
    yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const { definition } = yield* store.company(orgId);
    const body = `space: leave
name: Leave
kinds:
  requests:
    title: why
    fields:
      why: { type: text }
      first_day: { type: date, need: true }
      last_day: { type: date, need: true }
      days_off: { type: number, places: 1, need: true, start: "workdays(first_day, last_day)" }
    values: { worked: "workdays(first_day, last_day)", back: "add_workdays(last_day, 1)" }
`;
    const published = yield* store.publish(orgId, {
      sources: [...sources, { space: "leave", version: 1, body }],
      over: definition,
      checkId: "leave",
      by: "rhea",
    });
    assert.isTrue(published.ok);
    const company = (patch: Parameters<typeof setProfile>[2]) =>
      setProfile(orgId, { _tag: "person", personId: "rhea" }, patch, undefined);
    const owner = { id: "rhea", owner: true, roles: [] };
    const ask = Effect.fnUntraced(function* () {
      const saved = yield* act("rhea", [
        {
          do: "add",
          kind: "requests",
          as: "one",
          with: { first_day: "2026-12-25", last_day: "2026-12-28" },
        },
      ]);
      const id = idOf(saved, "one");
      return Effect.map(store.record(orgId, owner, id), (row) => {
        const { days_off, worked, back } = row!.cells;
        return [days_off, worked, back];
      });
    });
    const first = yield* ask();
    assert.deepEqual(yield* first, [2, 2, "2026-12-29"]);
    // What was saved stays; what is worked out moves with the company's list.
    yield* company({ holidays: [{ day: "2026-12-25", name: "Christmas" }] });
    assert.deepEqual(yield* first, [2, 1, "2026-12-29"]);
    assert.deepEqual(yield* yield* ask(), [1, 1, "2026-12-29"]);
    // A country brings its own week, until an owner sets one; the next country brings its own again.
    yield* company({ country: "SA" });
    assert.deepEqual(yield* first, [2, 2, "2026-12-29"]);
    const own = yield* company({ daysOff: [0, 1] });
    assert.deepEqual(own.daysOff, [0, 1]);
    assert.deepEqual(yield* first, [2, 1, "2026-12-29"]);
    assert.deepEqual((yield* company({ country: "GB" })).daysOff, [0, 6]);
  }).pipe(Effect.provide(STORES.database)),
);

it.effect(
  "a step that also adds a record is offered to who may add it, and asks first only where it can't be undone",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const { definition } = yield* store.company(orgId);
      const body = `space: school
name: School
kinds:
  groups:
    title: name
    fields:
      name: { type: text, need: true }
      phone: { type: text, as: phone }
    stages: { on: {}, resting: {}, over: {} }
    moves:
      take_names: { from: [on], to: on, makes: { kind: days, link: group } }
      rest: { from: [on], to: resting, makes: { kind: days, link: group } }
      go_on: { from: [resting], to: on }
      end: { from: [on], to: over, makes: { kind: days, link: group } }
  days:
    title: day
    fields:
      group: { type: link, to: groups, need: true }
      day: { type: date, need: true, start: today }
    values: { phone: "group.phone" }
roles:
  teacher:
    groups: { see: all, do: [take_names, rest, go_on, end] }
    days: { see: all, do: [add] }
  helper:
    groups: { see: all, do: [take_names, go_on] }
    days: { see: all }
  door:
    groups: { see: all, show: [name], do: [take_names] }
    days: { see: all, do: [add] }
`;
      const published = yield* store.publish(orgId, {
        sources: [...sources, { space: "school", version: 1, body }],
        over: definition,
        checkId: "school",
        by: "rhea",
      });
      assert.isTrue(published.ok);
      yield* store.setRoles(orgId, {
        space: "school",
        person: "dev",
        roles: ["teacher"],
        by: "rhea",
      });
      yield* store.setRoles(orgId, {
        space: "school",
        person: "nita",
        roles: ["helper"],
        by: "rhea",
      });
      const added = yield* act("rhea", [
        { do: "add", kind: "groups", as: "one", with: { name: "Physics" } },
      ]);
      const id = idOf(added, "one");
      const can = (yield* page("dev", "school", id)).about!.can;
      const step = (name: string) => can.find((one) => one.id === name);
      assert.deepInclude(step("take_names"), { makes: "days", confirm: false });
      assert.deepInclude(step("rest"), { makes: "days", confirm: false, back: { on: "go_on" } });
      assert.strictEqual(step("end")?.confirm, true);
      const helps = (yield* page("nita", "school", id)).about!.can.map((one) => one.id);
      assert.deepEqual(helps, []);
      // Her card doesn't show the stage, so the page can't rule her step out.
      yield* store.setRoles(orgId, {
        space: "school",
        person: "nita",
        roles: ["door"],
        by: "rhea",
      });
      const blind = (yield* page("nita", "school", id)).about!;
      assert.deepEqual([blind.stage, blind.row.can], [undefined, ["take_names"]]);
      const taken = yield* act("dev", [{ do: "move", id, by: "take_names" }]);
      const made =
        taken._tag === "done" ? taken.wrote.find((one) => one.kind === "days") : undefined;
      const record = (yield* page("dev", "school", made!.id)).blocks.find(
        (one) => one._tag === "record",
      );
      const phone = record?._tag === "record" && record.columns.find((one) => one.name === "phone");
      assert.deepInclude(phone, { worked: true, type: { _tag: "text", as: "phone" } });
      const undone = yield* act("dev", [{ do: "reverse", id: made!.id }]);
      assert.strictEqual(undone._tag, "done");
    }).pipe(Effect.provide(STORES.database)),
);

it.effect("saves no amount before a new company's country is chosen, and everything else", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SpaceRecords.SpaceRecords;
    const at = `${TODAY}T00:00:00.000Z`;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner')`;
    yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
        updated_by_kind, updated_by_id)
      VALUES (${orgId}, ${yield* newCompanyProfileJson}, 1, 0, 'person', 'rhea')`;
    yield* store.publish(orgId, { sources, over: 0, checkId: "check", by: "rhea" });
    const invoice = (typed?: { readonly minor: number; readonly currency: string }) =>
      act("rhea", [
        {
          do: "add",
          kind: "invoices",
          with: { what: "Rebrand", ...(typed ? { typed_total: typed } : {}) },
        },
      ]);
    const fee = { minor: 500_000, currency: "INR" };
    assert.include((yield* Effect.flip(invoice(fee))).message, "country isn't chosen yet");
    assert.strictEqual((yield* invoice())._tag, "done");
    const by = { _tag: "person", personId: AvalonPersonId.make("rhea") } as const;
    yield* setProfile(orgId, by, { country: "IN" }, undefined);
    assert.strictEqual((yield* invoice(fee))._tag, "done");
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("adding a VAT number restores the configured rate on new invoices", () =>
  Effect.gen(function* () {
    const { client } = yield* seed;
    const save = (patch: Parameters<typeof setProfile>[2]) =>
      setProfile(orgId, { _tag: "person", personId: "rhea" }, patch, undefined);
    const taxNumber = "GB123456789";
    yield* save({
      country: "GB",
      taxRegistered: false,
      tax: { name: "VAT", rate: "20", pricesInclude: false },
    });
    const saved = yield* save({ taxNumber });
    const made = yield* act("rhea", [
      { do: "add", kind: "invoices", as: "bill", with: { what: "Design", client } },
    ]);
    const store = yield* SpaceRecords.SpaceRecords;
    const row = yield* store.record(
      orgId,
      { id: "rhea", owner: true, roles: [] },
      idOf(made, "bill"),
    );
    const cleared = yield* save({ taxRegistered: false });
    assert.deepEqual(
      [saved.taxRegistered, row?.cells.tax_percent, cleared.taxNumber],
      [undefined, 20, null],
    );
    const both = yield* save({ taxNumber, taxRegistered: false });
    assert.deepEqual([both.taxNumber, both.taxRegistered], [taxNumber, undefined]);
    const gstin = "29AAACQ1234F1Z5";
    const indian = yield* save({ country: "IN", gstin, taxRegistered: false });
    assert.deepEqual([indian.gstin, indian.taxRegistered], [gstin, undefined]);
    yield* save({ country: "GB", taxRegistered: false });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_company_profile SET profile_json = json_set(profile_json, '$.taxNumber', ${taxNumber}) WHERE org_id = ${orgId}`;
    assert.include(yield* save({ tradeName: "Orbit" }), { taxNumber, taxRegistered: false });
    assert.include(yield* save({ taxRegistered: null }), { taxNumber });
  }).pipe(Effect.provide(onDisk)),
);

it("folds a usual answer away, but never one an amount, a day or a rule goes by", () => {
  const { c, problems } = compileSources([
    {
      space: "hires",
      body: `space: hires
name: Hires
kinds:
  hires:
    title: name
    fields:
      name: { type: text, need: true }
      sort: { type: choice, of: [visit, call], start: "'visit'" }
      rate: { type: choice, of: [day, week], start: "'day'" }
      terms: { type: choice, of: [soon, later], start: "'soon'" }
      care: { type: choice, of: [basic, full], start: "'basic'" }
      again: { type: choice, of: [week, month], start: "'month'" }
      fee: { type: money, start: "0" }
      extra: { type: choice, of: ["yes", "no"], start: "'no'" }
      keys: { type: choice, of: ["yes", "no"], start: "'yes'" }
      taxed: { type: choice, of: ["yes", "no"], start: "'no'" }
      from: { type: date }
    values:
      tax: "if(taxed = 'yes', 18, 0)"
      price: "if(rate = 'week', 5, 1)"
      due: "if(terms = 'later', from + 30, from)"
    rules:
      covered: { say: "Basic care needs a fee.", is: "care != 'basic' or not blank(fee)" }
      calls: { say: "A call has no keys.", is: "sort != 'call' or keys = 'no'" }
    repeats: { on: from, every: again, when: "rate = 'week'" }
screens: { home: { all: { list: hires, show: [name] } } }
`,
    },
  ]);
  assert.deepStrictEqual(problems, []);
  const kind = c.kinds.hires!;
  const presets = Object.keys(kind.fields).flatMap((name) => {
    const preset = presetOf(c, kind, name);
    return preset === undefined ? [] : [[name, preset]];
  });
  assert.deepStrictEqual(presets, [
    ["sort", "visit"],
    ["extra", "no"],
    ["keys", "yes"],
  ]);
});

/** A place among 20,000 records keeps SQLite busy for longer than any test may take. */
const RANKED = `space: ranked
name: Ranked
kinds:
  deals:
    title: name
    fields: { name: { type: text, need: true }, score: { type: number, places: 0, need: true }, day: { type: date } }
    values:
      place: "1 + count(deals where score > this.score)"
      recent: "count(deals on day from today to today + 36500)"
  notes: { title: name, fields: { name: { type: text, need: true } } }
screens:
  home:
    deals: { list: deals, sort: place, show: [name, place] }
    notes: { list: notes, show: [name] }
  quiet: { deals: { list: deals, sort: recent, show: [name, recent] }, notes: { list: notes, show: [name] } }
`;
it.effect("a list that takes too long is stopped, and holds up nobody else's", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SpaceRecords.SpaceRecords;
    const engine = yield* SpaceEngine.SpaceEngine;
    const other = AvalonOrgId.make("other");
    for (const [org, name] of [
      [orgId, "rhea"],
      [other, "omar"],
    ] as const) {
      yield* sql`INSERT INTO avalon_orgs VALUES (${org}, ${org}, ${TODAY})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${name}, ${org}, ${name}, ${name}, ${TODAY}, 'owner')`;
      const made = yield* store.publish(org, {
        sources: [{ space: "ranked", version: 1, body: RANKED }],
        over: 0,
        checkId: "check",
        by: name,
      });
      assert.isTrue(made.ok);
    }
    const [first] = yield* act("rhea", [
      { do: "add", kind: "deals", as: "a", with: { name: "Deal", score: 1, day: TODAY } },
      { do: "add", kind: "notes", with: { name: "Read me" } },
    ]).pipe(
      Effect.flatMap(
        (made) => sql<{ rid: number; kind: number }>`SELECT rid, kind FROM avalon_engine_ids
          WHERE id = ${idOf(made, "a")}`,
      ),
    );
    yield* sql`INSERT INTO avalon_engine_ids (rid, org_id, kind, id, made_at, made_by)
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
      SELECT 1000 + i, ${orgId}, ${first!.kind}, 'deals:x' || i, 0, 'rhea' FROM n`;
    const table = tableOf(first!.kind);
    const deals = sql(table);
    const columns = yield* sql<{
      name: string;
    }>`SELECT name FROM pragma_table_info(${table})
      WHERE name <> 'rid'`;
    const kept = sql.literal(columns.map((one) => `d."${one.name}"`).join(", "));
    const into = sql.literal(columns.map((one) => `"${one.name}"`).join(", "));
    yield* sql`INSERT INTO ${deals} (rid, ${into}) SELECT i.rid, ${kept}
      FROM avalon_engine_ids i, ${deals} d WHERE i.rid > 1000 AND d.rid = ${first!.rid}`;

    // Told when SQLite is on the long question of a second page: that is all one screen may hold.
    let given = 0;
    const questions: Array<string> = [];
    const two = yield* Deferred.make<void>();
    const { postMessage } = NodeWorkerThreads.Worker.prototype;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.spyOn(NodeWorkerThreads.Worker.prototype, "postMessage").mockImplementation(function (
          this: NodeWorkerThreads.Worker,
          message,
          ...rest
        ) {
          Reflect.apply(postMessage, this, [message, ...rest]);
          if (!message?.sql?.includes("OVER (") || !message.sql.includes(table)) return;
          questions.push(message.sql);
          given += 1;
          if (given === 2) Deferred.doneUnsafe(two, Effect.void);
        }),
      ),
      (spy) => Effect.sync(() => spy.mockRestore()),
    );
    const open = (name: string, org: AvalonOrgId, screen: string) =>
      engine.page(as(name, org), { orgId: org, space: "ranked", screen });
    const slow = yield* Effect.forEach(Array.from({ length: 6 }), () =>
      Effect.forkChild(open("rhea", orgId, "home"), { startImmediately: true }),
    );
    yield* Deferred.await(two);

    // Neither another company nor another screen waits, though nothing slow has ended.
    assert.isAbove((yield* open("omar", other, "home")).blocks.length, 0);
    assert.isAbove((yield* open("rhea", orgId, "quiet")).blocks.length, 0);
    // Its sum is the same for every record. Asking for each would have SQLite add it up for each.
    assert.deepEqual(
      questions.map((one) => one.includes("avalon_go_on")),
      [true, true, false],
    );
    assert.isTrue(slow.every((one) => one.pollUnsafe() === undefined));

    yield* TestClock.adjust("3 seconds");
    const drawn = yield* Fiber.join(slow[0]!);
    yield* sendPage(drawn);
    const [deals_, notes] = ["home.deals", "home.notes"].map((id) =>
      drawn.blocks.find((block) => block.id === id),
    );
    assert.deepInclude(deals_, { rows: [], stopped: "This took too long to load." });
    assert.deepInclude(notes, { count: 1 });
    // The pages still waiting are closed: SQLite lets go of them at once.
    yield* Fiber.interruptAll(slow);
    assert.isAbove((yield* open("rhea", orgId, "quiet")).blocks.length, 0);
  }).pipe(Effect.scoped, Effect.provide(onDisk)),
);

it.effect("exports and agents' long reads leave their own company's screens and saves a turn", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    const long = yield* Effect.forEach(Array.from({ length: 5 }), () =>
      Effect.forkChild(inTurn(sql, orgId, Effect.never), { startImmediately: true }),
    );
    assert.isAbove((yield* page("rhea", "deals")).blocks.length, 0);
    yield* act("rhea", [{ do: "add", kind: "clients", with: { name: "Read me" } }]);
    assert.isTrue(long.every((one) => one.pollUnsafe() === undefined));
    yield* Fiber.interruptAll(long);
  }).pipe(Effect.scoped, Effect.provide(onDisk)),
);

it.effect("a chart whose figure took too long says so, and is not drawn empty", () =>
  Effect.gen(function* () {
    yield* seed;
    const drawn = yield* page("rhea", "deals");
    const said = drawn.blocks.flatMap((block) => (block._tag === "figures" ? block.items : []));
    assert.include(
      said.map((one) => one.value),
      "This took too long to load.",
    );
    assert.isFalse(drawn.blocks.some((block) => block._tag === "bars"));
  }).pipe(
    Effect.provide(
      SpaceEngine.layer.pipe(
        Layer.provideMerge(
          Layer.sync(SpaceRecords.SpaceRecords, () => ({
            ...makeMemoryStore({ sources, today: () => TODAY }),
            figure: () =>
              Effect.fail(
                new SqlError.SqlError({
                  reason: SqlError.classifySqliteError(
                    Object.assign(new Error("read stopped"), { errcode: 9 }),
                  ),
                }),
              ),
          })),
        ),
        Layer.provideMerge(database),
      ),
    ),
  ),
);

it.effect("a client's days to pay follow terms that say them, and never days somebody set", () =>
  Effect.gen(function* () {
    const { client } = yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const owner = { id: "rhea", owner: true, roles: [] };
    const daysOf = Effect.fnUntraced(function* () {
      const row = yield* store.record(orgId, owner, client);
      return [row?.cells.terms, row?.cells.terms_days];
    });
    const say = (terms: string | null) =>
      act("rhea", [{ do: "edit", id: client, with: { terms } }]);
    yield* say("Net 15");
    assert.deepEqual(yield* daysOf(), ["Net 15", 15]);
    yield* say("Net 30");
    assert.deepEqual(yield* daysOf(), ["Net 30", 30]);
    // Terms that no longer say it leave no days behind that would say otherwise.
    yield* say("Half now, half on delivery");
    assert.deepEqual(yield* daysOf(), ["Half now, half on delivery", null]);
    yield* act("rhea", [{ do: "edit", id: client, with: { terms_days: 45 } }]);
    yield* say("Net 15");
    assert.deepEqual(yield* daysOf(), ["Net 15", 45]);
    // An invoice goes by the client's days, and by its own where somebody sets those.
    const made = yield* act("rhea", [
      { do: "add", kind: "invoices", as: "theirs", with: { what: "Signs", client } },
      { do: "add", kind: "invoices", as: "own", with: { what: "Lamps", client, days_to_pay: 7 } },
    ]);
    const days = Effect.fnUntraced(function* (name: string) {
      return (yield* store.record(orgId, owner, idOf(made, name)))?.cells.days_to_pay;
    });
    assert.deepEqual([yield* days("theirs"), yield* days("own")], [45, 7]);
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("Bank bookkeepers see balances on the account and both pages, not the alerts", () =>
  Effect.gen(function* () {
    yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const made = yield* act("rhea", [
      {
        do: "add",
        kind: "accounts",
        as: "main",
        with: { name: "Current", opened_on: "2026-12-01" },
      },
      {
        do: "add",
        kind: "bank_alerts",
        as: "mail",
        with: {
          account: "$main",
          at: "2026-12-21T10:00",
          balance: { currency: "INR", minor: 23750000 },
        },
      },
    ]);
    const account = idOf(made, "main");
    const alert = idOf(made, "mail");
    yield* store.setRoles(orgId, {
      space: "bank",
      person: "nita",
      roles: ["bookkeeper"],
      by: "rhea",
    });
    const figures = (who: string, space: string) =>
      Effect.map(page(who, space), (view) =>
        view.blocks.flatMap((block) =>
          block._tag === "figures"
            ? block.items.filter(
                (item) => item.label === "In the bank" || item.label === "On cards",
              )
            : [],
        ),
      );
    for (const space of ["bank", "overview"]) {
      const totals = yield* figures("rhea", space);
      assert.isNotEmpty(totals);
      assert.deepEqual(yield* figures("nita", space), totals);
    }
    const cells = (who: string) =>
      Effect.map(
        page(who, "bank", account),
        (view) => view.blocks.find((block) => block._tag === "record")?.row.cells,
      );
    const owner = yield* cells("rhea");
    const bookkeeper = yield* cells("nita");
    for (const field of ["balance", "as_of", "stale"]) {
      assert.isDefined(owner?.[field]);
      assert.deepEqual(bookkeeper?.[field], owner?.[field]);
    }
    assert.notInclude(JSON.stringify(yield* page("nita", "bank")), alert);
    const viewer = yield* store.who(orgId, { id: "nita", owner: false });
    assert.isUndefined(yield* store.record(orgId, viewer, alert));
    yield* store.setRoles(orgId, { space: "bank", person: "nita", roles: [], by: "rhea" });
    assert.isUndefined(
      yield* store.record(orgId, yield* store.who(orgId, { id: "nita", owner: false }), account),
    );
  }).pipe(Effect.provide(onDisk)),
);

it.effect("something said to be paid is saved with its payment, or not at all", () =>
  Effect.gen(function* () {
    yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const owner = { id: "rhea", owner: true, roles: [] };
    const count = Effect.fnUntraced(function* () {
      const all = yield* Effect.forEach(["expenses", "money_out", "clients"], (kind) =>
        store.list(orgId, owner, { kind, size: 1 }),
      );
      return all.map((one) => one?.count);
    });
    const plain = (fields: Readonly<Record<string, string | number>> = {}) => ({
      do: "add" as const,
      kind: "expenses",
      with: { what: "Lamp", amount: 90_000, bought: "2026-12-20", ...fields },
    });
    const bill = (fields?: Readonly<Record<string, string | number>>) => ({
      ...plain(fields),
      paid: true as const,
    });

    // An amount as a bare number is in the bill's own currency, whichever that is.
    for (const fields of [{}, { currency: "USD" }]) {
      const saved = yield* act("rhea", [bill(fields)], `bare-${Object.keys(fields).length}`);
      if (saved._tag !== "done") throw new Error(JSON.stringify(saved));
      const row = yield* store.record(orgId, owner, saved.wrote[0]!.id);
      assert.include(row?.cells, { paid: 90_000, to_pay: 0, status: "paid" });
    }

    // Sent again after no answer, it is the one saved then, also once it would be refused.
    const held = [bill({ looks_after: "dev" })];
    const once = yield* act("rhea", held, "held");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET removed_at = ${`${TODAY}T00:00:00.000Z`} WHERE person_id = 'dev'`;
    assert.deepEqual(yield* act("rhea", held, "held"), once);
    assert.strictEqual((yield* act("rhea", held, "anew"))._tag, "refused");

    const before = yield* count();
    const refused = Effect.fnUntraced(function* (
      commands: ReadonlyArray<AvalonEngineCommand>,
      step: number,
    ) {
      assert.include(yield* act("rhea", commands), { _tag: "refused", step });
      assert.deepEqual(yield* count(), before);
    });
    const vendor = {
      do: "add" as const,
      kind: "clients",
      as: "v",
      with: { name: "Croma", type: "vendor" },
    };
    // With anything beside it, it could be left unpaid or its payment land on another.
    yield* refused([vendor, bill({ supplier: "$v" })], 1);
    yield* refused([bill(), { ...plain(), as: "paid_0" }], 0);
    yield* refused(
      [
        { ...bill(), as: "x" },
        { ...plain(), as: "x" },
      ],
      0,
    );
    yield* refused([bill({ funded_by: "rhea", payback: "owed" })], 0);
    yield* refused([bill({ amount: 0 })], 0);
    yield* refused([bill({ supplier: "$v" })], 0);
    yield* refused([{ ...bill(), kind: "clients", with: { name: "Not a bill" } }], 0);
    // Several at once save as ever when none of them is said to be paid.
    const both = yield* act("rhea", [vendor, { ...plain({ supplier: "$v" }), as: "lamp" }]);
    const lamp = yield* store.record(orgId, owner, idOf(both, "lamp"));
    assert.include(lamp?.cells, { supplier: idOf(both, "v"), paid: 0, to_pay: 90_000 });
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("taking back a payment takes its bank matches along, or changes nothing", () =>
  Effect.gen(function* () {
    const { client } = yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const engine = yield* SpaceEngine.SpaceEngine;
    const owner = { id: "rhea", owner: true, roles: [] };
    for (const [person, space, role] of [
      ["dev", "bank", "bookkeeper"],
      ["dev", "invoices", "bookkeeper"],
      ["nita", "spending", "spending_keeper"],
    ] as const)
      yield* store.setRoles(orgId, { space, person, roles: [role], by: "rhea" });
    const day = "2026-12-10";
    const line = (name: string, direction: string) => ({
      do: "add" as const,
      kind: "bank_lines",
      as: name,
      with: { statement: "$dec", day, what: name, direction, amount: 50_000 },
    });
    const received = (name: string) => ({
      do: "add" as const,
      kind: "payments",
      as: name,
      with: { invoice: "$inv", how: "money received", amount: 100_000, paid_on: day },
      notSameAs: [],
    });
    const made = yield* act("rhea", [
      { do: "add", kind: "accounts", as: "main", with: { name: "Main", opened_on: "2026-12-01" } },
      {
        do: "add",
        kind: "statements",
        as: "dec",
        with: { account: "$main", starts: "2026-12-01", ends: TODAY, opening: 0, closing: 0 },
      },
      line("first", "in"),
      line("second", "in"),
      line("third", "in"),
      line("rent", "out"),
      {
        do: "add",
        kind: "invoices",
        as: "inv",
        with: { what: "Menu", client, typed_total: 300_000, tax_percent: 0 },
      },
      { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-01" } },
      received("paid"),
      { do: "add", kind: "expenses", as: "studio", with: { what: "Rent", amount: 50_000 } },
      {
        do: "add",
        kind: "money_out",
        as: "rented",
        with: { expense: "$studio", amount: 50_000, paid_on: day },
      },
    ]);
    const at = (name: string) => idOf(made, name);
    const match = (name: string, to: Readonly<Record<string, string>>) => ({
      do: "add" as const,
      kind: "explanations",
      with: { line: at(name), ...to },
    });
    const answers = (...names: ReadonlyArray<string>) =>
      Effect.forEach(names, (name) =>
        Effect.map(store.record(orgId, owner, at(name)), (row) => row?.cells.answer),
      );
    const also = "Also removed the bank match.";

    // Both lines it came in on are free again, and a second try after a lost answer says the same.
    yield* act("rhea", [
      match("first", { money_in: at("paid") }),
      match("second", { money_in: at("paid") }),
      match("rent", { money_out: at("rented") }),
    ]);
    // The question before it goes names the amount and who it was from; a list sends for that.
    const removes = (view: AvalonEnginePageView, kind: string) =>
      [
        ...(view.about?.can ?? []),
        ...view.blocks.flatMap((block) => (block._tag === "list" ? block.can : [])),
      ].find((can) => can.id === "reverse" && can.kind === kind)?.removes;
    assert.deepEqual(removes(yield* page("rhea", "invoices", at("inv")), "payments"), {});
    assert.deepEqual(removes(yield* page("rhea", "invoices", at("paid")), "payments"), {
      what: "₹1,000, HIDDEN Lumen",
    });
    assert.deepEqual(removes(yield* page("rhea", "spending", at("rented")), "money_out"), {
      what: "₹500, Rent",
    });
    const reverse = [{ do: "reverse" as const, id: at("paid") }];
    const gone = yield* act("dev", reverse, "take-back");
    assert.include(gone, { _tag: "done", also });
    assert.deepEqual(yield* act("dev", reverse, "take-back"), gone);
    assert.deepEqual(yield* answers("first", "second", "rent"), [
      "unexplained",
      "unexplained",
      "explained",
    ]);
    assert.isUndefined(yield* store.record(orgId, owner, at("paid")));

    // Someone who can't open the bank changes nothing in it, and isn't told of it.
    const kept = yield* act("nita", [{ do: "reverse", id: at("rented") }]);
    assert.include(kept, { _tag: "refused", say: "A rule in this Space doesn't allow this." });
    assert.deepEqual(yield* answers("rent"), ["explained"]);

    // Undo on the payment's own page does the same. What else holds the payment holds its match too.
    const again = yield* act("rhea", [
      {
        do: "add",
        kind: "payments",
        as: "late",
        with: { invoice: at("inv"), how: "money received", amount: 50_000, paid_on: day },
      },
    ]);
    const late = idOf(again, "late");
    yield* act("rhea", [match("third", { money_in: late })]);
    const refund = yield* act("rhea", [
      {
        do: "add",
        kind: "payments",
        as: "refund",
        with: { invoice: at("inv"), how: "refund", amount: 20_000, paid_on: day },
      },
    ]);
    const held = yield* act("rhea", [{ do: "reverse", id: late }]);
    assert.strictEqual(held._tag, "refused");
    assert.deepEqual(yield* answers("third"), ["explained"]);
    yield* act("rhea", [{ do: "reverse", id: idOf(refund, "refund") }]);
    const { undo } = yield* engine.history(as("rhea"), { orgId, record: late });
    assert.isTrue(undo?.allowed);
    const undone = yield* engine.undo(as("rhea"), {
      orgId,
      requestId: "undo-late",
      record: late,
    });
    assert.include(undone, { _tag: "undone", say: `Undid adding this payment. ${also}` });
    assert.deepEqual(yield* answers("third"), ["unexplained"]);
    assert.isUndefined(yield* store.record(orgId, owner, late));

    // The match taken back by itself is only that.
    const [left] = (yield* store.list(orgId, owner, { kind: "explanations" }))!.rows;
    assert.notProperty(yield* act("rhea", [{ do: "reverse", id: left!.id }]), "also");
  }).pipe(Effect.provide(onDisk)),
);

it.effect("Money's Payments in only lists and totals money received", () =>
  Effect.gen(function* () {
    const { client } = yield* seed;
    const engine = yield* SpaceEngine.SpaceEngine;
    yield* act("rhea", [
      {
        do: "add",
        kind: "advances",
        as: "adv",
        with: { client, amount: 20_000, paid_on: "2026-12-01" },
      },
      {
        do: "add",
        kind: "invoices",
        as: "inv",
        with: { what: "Menu", client, typed_total: 150_000, tax_percent: 0 },
      },
      { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-01" } },
      {
        do: "add",
        kind: "payments",
        with: { invoice: "$inv", how: "money received", amount: 100_000, paid_on: "2026-12-10" },
      },
      {
        do: "add",
        kind: "payments",
        with: { invoice: "$inv", how: "tax withheld", amount: 10_000, paid_on: "2026-12-10" },
      },
      {
        do: "add",
        kind: "payments",
        with: {
          invoice: "$inv",
          how: "from advance",
          advance: "$adv",
          amount: 20_000,
          paid_on: "2026-12-11",
        },
      },
      {
        do: "add",
        kind: "payments",
        with: { invoice: "$inv", how: "refund", amount: 5_000, paid_on: "2026-12-12" },
      },
    ]);
    const list = yield* engine.list(as("rhea"), {
      orgId,
      space: "overview",
      screen: "home",
      block: "home.recent_in",
    });
    assert.strictEqual(list.count, 1);
    assert.deepEqual(list.total, {
      _tag: "money",
      amounts: [{ minor: 100_000, currency: "INR" }],
    });
    assert.deepEqual(
      list.rows.map((row) => row.cells.how),
      ["money received"],
    );
  }).pipe(Effect.provide(STORES.database)),
);

it.effect(
  "sent invoices drop amount and tax edits while offering void and telling when payments block it",
  () =>
    Effect.gen(function* () {
      const { client } = yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const made = yield* act("rhea", [
        {
          do: "add",
          kind: "invoices",
          as: "unpaid",
          with: { what: "Unpaid work", client, typed_total: 100_000, tax_percent: 0 },
        },
        { do: "move", id: "$unpaid", by: "issue", with: { issued: TODAY } },
        {
          do: "add",
          kind: "invoices",
          as: "paid",
          with: { what: "Paid work", client, typed_total: 100_000, tax_percent: 0 },
        },
        { do: "move", id: "$paid", by: "issue", with: { issued: TODAY } },
        {
          do: "add",
          kind: "payments",
          with: { invoice: "$paid", how: "money received", amount: 40_000, paid_on: TODAY },
        },
      ]);
      assert.strictEqual(made._tag, "done", JSON.stringify(made));
      if (made._tag !== "done") return;
      const unpaidId = made.wrote.find((w) => w.as === "unpaid")!.id;
      const paidId = made.wrote.find((w) => w.as === "paid")!.id;

      const offeredOn = (record: string) =>
        engine
          .page(as("rhea"), { orgId, space: "invoices", record })
          .pipe(Effect.map((page) => page.about?.can.map((one) => one.id) ?? []));

      const unpaidCan = yield* offeredOn(unpaidId);
      assert.notInclude(unpaidCan, "correct");
      assert.notInclude(unpaidCan, "correct_tax");
      assert.include(unpaidCan, "void");

      assert.strictEqual(
        (yield* act("rhea", [
          { do: "move", id: unpaidId, by: "correct", with: { typed_total: 90_000 } },
        ]))._tag,
        "refused",
      );
      assert.strictEqual(
        (yield* act("rhea", [
          { do: "move", id: unpaidId, by: "correct_tax", with: { typed_tax: 10_000 } },
        ]))._tag,
        "refused",
      );
      assert.strictEqual(
        (yield* act("rhea", [{ do: "move", id: unpaidId, by: "void" }]))._tag,
        "done",
      );

      assert.include(yield* act("rhea", [{ do: "move", id: paidId, by: "void" }]), {
        _tag: "refused",
        say: "Take the payments back or give the money back first.",
      });
    }).pipe(Effect.provide(onDisk)),
);

it.effect("a hidden project keeps its subscriptions from its lead, not its shared tasks", () =>
  Effect.gen(function* () {
    const { app, client, api } = yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    yield* store.setRoles(orgId, {
      space: "spending",
      person: "dev",
      roles: ["project_lead"],
      by: "rhea",
    });
    const made = yield* act("rhea", [
      { do: "add", kind: "tasks", as: "pay", with: { what: "Review pay", project: app } },
      {
        do: "add",
        kind: "subscriptions",
        as: "plan",
        with: {
          what: "Design plan",
          project: app,
          amount: { minor: 4500, currency: "INR" },
          cycle: "monthly",
          renews: "2027-01-05",
        },
      },
    ]);
    const pay = idOf(made, "pay");
    const ids = [app, pay, idOf(made, "plan"), api];
    const dev = yield* store.who(orgId, { id: "dev", owner: false });
    const access = (who: Who) =>
      Effect.forEach(ids, (id) => Effect.map(store.record(orgId, who, id), Boolean));
    assert.deepEqual(yield* access(dev), [true, true, true, true]);
    for (const id of [client, app]) {
      assert.strictEqual(
        (yield* act("rhea", [{ do: "edit", id, with: { private: "yes" } }]))._tag,
        "done",
      );
      assert.deepEqual(yield* access(dev), [false, true, false, true]);
      assert.deepEqual(yield* access({ id: "rhea", owner: true, roles: [] }), [
        true,
        true,
        true,
        true,
      ]);
      yield* act("rhea", [{ do: "edit", id, with: { private: "no" } }]);
      assert.deepEqual(yield* access(dev), [true, true, true, true]);
    }
  }).pipe(Effect.provide(onDisk)),
);

it.effect("refuses unknown figure periods on new Spaces and bounds this_week on pages", () =>
  Effect.gen(function* () {
    const body = (figures: ReadonlyArray<string>) =>
      JSON.stringify({
        space: "shop",
        name: "Shop",
        kinds: {
          sales: {
            title: "item",
            fields: {
              item: { type: "text", need: true },
              on: { type: "date", need: true },
              amount: { type: "money", need: true },
            },
          },
        },
        figures: { sold: "sum(sales.amount on on)" },
        screens: { home: { now: { figures }, all: { list: "sales" } } },
      });
    // New text refuses an unknown period and names those that fit.
    const bad = compileSources([{ space: "shop", body: body(["sold in this_quarter"]) }], false);
    assert.isAbove(bad.problems.length, 0);
    assert.include(bad.problems[0]!.message, "this_quarter");
    assert.include(bad.problems[0]!.fits, "this_week");
    // An unchanged published Space (or rollback) with an unknown period does not block unrelated drafts.
    const liveBody = body([
      "sold in this_week",
      "sold in last_week",
      "sold in this_month",
      "sold in this_quarter",
    ]);
    const otherBody = JSON.stringify({
      space: "notes",
      name: "Notes",
      kinds: { notes: { title: "title", fields: { title: { type: "text", need: true } } } },
      screens: { home: { all: { list: "notes" } } },
    });
    const keptBeside = compileSources(
      [
        { space: "shop", body: liveBody },
        { space: "notes", body: otherBody },
      ],
      false,
      [{ space: "shop", body: liveBody }],
    );
    assert.deepEqual(keptBeside.problems, []);
    // The full check still plays the unrelated one through instead of stopping at the old period.
    const kept = { space: "shop", version: 1, body: liveBody };
    const looked = fullCheck({
      sources: [kept, { space: "notes", version: 1, body: otherBody }],
      before: [kept],
      depth: "full",
    });
    assert.isAbove(looked.states, 0);
    // A Space already in use still compiles and keeps its list, but its page leaves out the unknown period.
    const live = compileSources([{ space: "shop", body: liveBody }], true);
    assert.deepEqual(live.problems, []);
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(Date.parse(`${TODAY}T08:00:00.000Z`));
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Shop', ${`${TODAY}T00:00:00.000Z`})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${`${TODAY}T00:00:00.000Z`}, 'owner')`;
    const store = yield* SpaceRecords.SpaceRecords;
    const published = yield* store.publish(orgId, {
      sources: [
        {
          space: "shop",
          version: 1,
          body: body(["sold in this_week", "sold in last_week", "sold in this_month"]),
        },
      ],
      over: 0,
      checkId: "periods-test",
      by: "rhea",
    });
    assert.isTrue(published.ok, JSON.stringify(published));
    yield* act("rhea", [
      { do: "add", kind: "sales", with: { item: "Old", on: "2024-05-01", amount: 900_000 } },
      { do: "add", kind: "sales", with: { item: "Month", on: "2026-12-05", amount: 2_000 } },
      { do: "add", kind: "sales", with: { item: "SevenBack", on: "2026-12-15", amount: 400 } },
      { do: "add", kind: "sales", with: { item: "SixBack", on: "2026-12-16", amount: 500 } },
      { do: "add", kind: "sales", with: { item: "Recent", on: TODAY, amount: 1_000 } },
    ]);
    // Inject an already-live Space version with an unknown period to verify readFigure omits it instead of showing all-time.
    yield* sql`INSERT INTO avalon_engine_versions (org_id, space, version, body, check_id, by_id, why, at, columns)
      SELECT org_id, space, 2, ${liveBody}, check_id, by_id, why, at, columns
      FROM avalon_engine_versions WHERE org_id = ${orgId} AND space = 'shop' AND version = 1`;
    yield* sql`UPDATE avalon_engine_spaces SET live = 2 WHERE org_id = ${orgId} AND space = 'shop'`;
    yield* sql`UPDATE avalon_engine_companies SET definition = definition + 1 WHERE org_id = ${orgId}`;
    // Publishing an unrelated Space succeeds beside the unchanged live Space with an unknown period.
    const besidePub = yield* store.publish(orgId, {
      sources: [
        { space: "shop", version: 2, body: liveBody },
        { space: "notes", version: 1, body: otherBody },
      ],
      over: 2,
      checkId: "periods-beside",
      by: "rhea",
    });
    assert.isTrue(besidePub.ok, JSON.stringify(besidePub));
    const view = yield* page("rhea", "shop");
    const items = view.blocks.flatMap((block) => (block._tag === "figures" ? block.items : []));
    const byName = new Map(items.map((one) => [one.name, one]));
    assert.deepEqual(byName.get("sold in this_week")?.value, {
      _tag: "money",
      amounts: [{ minor: 1_500, currency: "INR" }],
    });
    assert.strictEqual(byName.get("sold in this_week")?.period, "Last 7 days");
    assert.deepEqual(byName.get("sold in last_week")?.value, {
      _tag: "money",
      amounts: [{ minor: 900, currency: "INR" }],
    });
    assert.strictEqual(byName.get("sold in last_week")?.period, "7 days ending yesterday");
    assert.deepEqual(byName.get("sold in this_month")?.value, {
      _tag: "money",
      amounts: [{ minor: 3_900, currency: "INR" }],
    });
    assert.isUndefined(byName.get("sold in this_quarter"));
  }).pipe(Effect.provide(onDisk)),
);

it.effect("reversing a home-currency payment unlocks changing the company's home currency", () =>
  Effect.gen(function* () {
    yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const writer = { _tag: "person" as const, personId: AvalonPersonId.make("rhea") };
    yield* setProfile(orgId, writer, { country: "IN", homeCurrency: "INR" }, undefined);
    const made = yield* act("rhea", [
      {
        do: "add",
        kind: "expenses",
        as: "exp",
        with: { what: "Desk", amount: 10_000, bought: TODAY },
      },
      {
        do: "add",
        kind: "money_out",
        as: "pay",
        with: { expense: "$exp", amount: 10_000, left_bank: 10_000, paid_on: TODAY },
      },
    ]);
    if (made._tag !== "done") throw new Error(JSON.stringify(made));
    const paid = idOf(made, "pay");
    // Live home-currency payment locks homeCurrency.
    const locked = yield* setProfile(
      orgId,
      writer,
      { country: "GB", homeCurrency: "GBP" },
      undefined,
    ).pipe(Effect.flip);
    assert.include(locked, { _tag: "AvalonChatError", reason: "invalid_state" });

    // Reversing the payment releases the lock so homeCurrency can be corrected.
    assert.strictEqual((yield* act("rhea", [{ do: "reverse", id: paid }]))._tag, "done");
    const moved = yield* setProfile(
      orgId,
      writer,
      { country: "GB", homeCurrency: "GBP" },
      undefined,
    );
    assert.strictEqual(moved.homeCurrency, "GBP");

    // A kind with two home-money columns (OR clause) must also ignore reversed rows on the second column.
    const { definition: current } = yield* store.company(orgId);
    const twoHome = `space: petty
name: Petty
kinds:
  entries:
    words: { one: Entry, many: Entries, add: New entry }
    fields:
      title: { words: Title, type: text, need: true }
      first_home: { words: First, type: money, currency: home }
      second_home: { words: Second, type: money, currency: home }
screens:
  home:
    list: { list: entries, show: [title, first_home, second_home] }
`;
    const pub = yield* store.publish(orgId, {
      sources: [...sources, { space: "petty", version: 1, body: twoHome }],
      over: current,
      checkId: "petty-home",
      by: "rhea",
    });
    assert.isTrue(pub.ok);
    const second = yield* act("rhea", [
      { do: "add", kind: "entries", with: { title: "Coffee", second_home: 500 } },
    ]);
    if (second._tag !== "done") throw new Error(JSON.stringify(second));
    assert.strictEqual(
      (yield* act("rhea", [{ do: "reverse", id: second.wrote[0]!.id }]))._tag,
      "done",
    );
    const toUs = yield* setProfile(
      orgId,
      writer,
      { country: "US", homeCurrency: "USD" },
      undefined,
    );
    assert.strictEqual(toUs.homeCurrency, "USD");
  }).pipe(Effect.provide(onDisk)),
);

it.effect(
  "switching country away from India hides Indian tax fields while keeping them for switching back and issued invoices",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const owner: Who = { id: "rhea", owner: true, roles: [] };
      const writer = { _tag: "person" as const, personId: AvalonPersonId.make("rhea") };
      const indian = {
        gstin: "29ABCDE1234F1Z5",
        pan: "ABCDE1234F",
        placeOfSupply: "Karnataka",
        sac: "998314",
        lutNumber: "AD290426000123A",
        lutDate: "2026-04-01",
      };
      yield* setProfile(
        orgId,
        writer,
        { country: "IN", homeCurrency: "INR", ...indian },
        undefined,
      );
      const invInMade = yield* act("rhea", [
        { do: "add", kind: "invoices", as: "in_inv", with: { what: "India work" } },
        {
          do: "add",
          kind: "lines",
          as: "in_ln",
          with: { invoice: "$in_inv", what: "Work", qty: 1, rate: 100_000 },
        },
        { do: "move", id: "$in_inv", by: "issue", with: { issued: "2026-12-01" } },
      ]);
      const inInvId = idOf(invInMade, "in_inv");
      assert.strictEqual((yield* store.record(orgId, owner, inInvId))?.cells.code, "998314");

      // Switching to a known non-state-tax country reads the six Indian fields as empty.
      const gb = yield* setProfile(orgId, writer, { country: "GB" }, undefined);
      assert.include(gb, {
        country: "GB",
        gstin: null,
        pan: null,
        placeOfSupply: null,
        sac: null,
        lutNumber: null,
        lutDate: null,
      });
      assert.include(factsOfProfile(gb), {
        state: null,
        tax_code: null,
        export_undertaking: null,
      });
      // New UK invoice and line do not inherit the stale Indian SAC code; the issued Indian invoice keeps it.
      const invGbMade = yield* act("rhea", [
        { do: "add", kind: "invoices", as: "gb_inv", with: { what: "UK work" } },
        {
          do: "add",
          kind: "lines",
          as: "gb_ln",
          with: { invoice: "$gb_inv", what: "Work", qty: 1, rate: 100_000 },
        },
      ]);
      assert.isNull((yield* store.record(orgId, owner, idOf(invGbMade, "gb_inv")))?.cells.code);
      assert.isNull((yield* store.record(orgId, owner, idOf(invGbMade, "gb_ln")))?.cells.code);
      assert.strictEqual((yield* store.record(orgId, owner, inInvId))?.cells.code, "998314");

      // An unknown country keeps today's behaviour.
      const unknown = yield* setProfile(orgId, writer, { country: "ZZ" }, undefined);
      assert.include(unknown, indian);

      // A country whose own tax rules aren't known here hides them too.
      assert.include(yield* setProfile(orgId, writer, { country: "KE" }, undefined), {
        gstin: null,
        sac: null,
      });

      // Changing back to India brings the stored values back.
      yield* setProfile(orgId, writer, { country: "IN" }, undefined);
      assert.include(yield* readProfile(orgId), indian);
    }).pipe(Effect.provide(onDisk)),
);

it.effect("a draft invoice's edit form says which answers came from its client", () =>
  Effect.gen(function* () {
    const { client } = yield* seed;
    const engine = yield* SpaceEngine.SpaceEngine;
    const made = yield* act("rhea", [
      { do: "add", kind: "invoices", as: "inv", with: { what: "Menu", client } },
    ]);
    const page = yield* engine.page(as("rhea"), {
      orgId,
      space: "invoices",
      record: idOf(made, "inv"),
    });
    const edit = page.about!.can.find(({ id }) => id === "edit")!;
    assert.deepEqual(
      edit.asks.filter(({ from }) => from === "client").map(({ name }) => name),
      ["days_to_pay", "tax_percent"],
    );
  }).pipe(Effect.provide(STORES.database)),
);

it.effect("adding a record in one step never lets a role edit or move someone else's", () =>
  Effect.gen(function* () {
    const { app } = yield* seed;
    const store = yield* SpaceRecords.SpaceRecords;
    const owner = { id: "rhea", owner: true, roles: [] };
    yield* store.setRoles(orgId, { space: "clients", person: "dev", roles: ["sales"], by: "rhea" });
    yield* store.setRoles(orgId, { space: "deals", person: "dev", roles: ["sales"], by: "rhea" });
    yield* store.setRoles(orgId, {
      space: "invoices",
      person: "dev",
      roles: ["project_lead"],
      by: "rhea",
    });
    const openClient = idOf(
      yield* act("rhea", [{ do: "add", kind: "clients", as: "c", with: { name: "Tidewell" } }]),
      "c",
    );

    // A sales rep can add a deal for a teammate, but not edit its hidden value or mark it won.
    const sneakyDeal = yield* act("dev", [
      {
        do: "add",
        kind: "deals",
        as: "d",
        with: { name: "Nita deal", client: openClient, keeper: "nita" },
      },
      { do: "edit", id: "$d", with: { value: 500_000 } },
    ]);
    assert.include(sneakyDeal, { _tag: "refused", step: 1, say: "You can't do this here." });

    const sneakyWin = yield* act("dev", [
      {
        do: "add",
        kind: "deals",
        as: "d",
        with: { name: "Nita win", client: openClient, keeper: "nita" },
      },
      { do: "move", id: "$d", by: "win", with: { closed_on: TODAY } },
    ]);
    assert.include(sneakyWin, { _tag: "refused", step: 1, say: "You can't do this here." });

    // Same for clients: sales adds for another keeper, but client_keeper edits only their own.
    const sneakyClient = yield* act("dev", [
      {
        do: "add",
        kind: "clients",
        as: "c",
        with: { name: "Other client", prospect: "yes", looks_after: "nita" },
      },
      { do: "edit", id: "$c", with: { notes: "Not mine" } },
    ]);
    assert.include(sneakyClient, { _tag: "refused", step: 1, say: "You can't do this here." });

    // Their own deal can still be added, edited and won in one step.
    const ownDeal = yield* act("dev", [
      {
        do: "add",
        kind: "deals",
        as: "d",
        with: { name: "Dev deal", client: openClient, keeper: "dev" },
      },
      { do: "edit", id: "$d", with: { value: 200_000 } },
      { do: "move", id: "$d", by: "win", with: { closed_on: TODAY } },
    ]);
    assert.strictEqual(ownDeal._tag, "done");
    const ownSaved = yield* store.record(orgId, owner, idOf(ownDeal, "d"));
    assert.include(ownSaved?.cells, { value: 200_000, stage: "won" });

    // Adding a record with its parts in one step still works in every ready-made Space with parts.
    const dealWithConcern = yield* act("dev", [
      {
        do: "add",
        kind: "deals",
        as: "d",
        with: { name: "Shared deal", client: openClient, keeper: "nita" },
      },
      { do: "add", kind: "concerns", as: "c", with: { deal: "$d", about: "Timeline" } },
    ]);
    assert.strictEqual(dealWithConcern._tag, "done");

    yield* store.setRoles(orgId, {
      space: "clients",
      person: "nita",
      roles: ["sales"],
      by: "rhea",
    });
    yield* store.setRoles(orgId, {
      space: "deals",
      person: "nita",
      roles: ["sales_lead"],
      by: "rhea",
    });
    const leadDealWithConcern = yield* act("nita", [
      {
        do: "add",
        kind: "deals",
        as: "d",
        with: { name: "Lead deal", client: openClient, keeper: "dev", value: 120_000 },
      },
      { do: "add", kind: "concerns", as: "c", with: { deal: "$d", about: "Budget" } },
    ]);
    assert.strictEqual(leadDealWithConcern._tag, "done");

    const taskWithParts = yield* act("dev", [
      { do: "add", kind: "tasks", as: "t", with: { what: "Ship build", owner: "dev" } },
      { do: "add", kind: "steps", as: "s", with: { task: "$t", what: "Run checks" } },
      { do: "add", kind: "task_links", as: "m", with: { task: "$t", record: app } },
    ]);
    assert.strictEqual(taskWithParts._tag, "done");

    const invoiceWithLine = yield* act("dev", [
      {
        do: "add",
        kind: "invoices",
        as: "inv",
        with: { what: "Milestone 1", client: openClient, project: app },
      },
      {
        do: "add",
        kind: "lines",
        as: "l",
        with: { invoice: "$inv", what: "Design", qty: 1, rate: 100_000 },
      },
    ]);
    assert.strictEqual(invoiceWithLine._tag, "done");

    const quoteWithLine = yield* act("dev", [
      {
        do: "add",
        kind: "quotes",
        as: "q",
        with: { what: "Phase 2", client: openClient, project: app },
      },
      {
        do: "add",
        kind: "quote_lines",
        as: "ql",
        with: { quote: "$q", what: "Build", qty: 2, rate: 50_000 },
      },
    ]);
    assert.strictEqual(quoteWithLine._tag, "done");
  }).pipe(Effect.scoped, Effect.provide(onDisk)),
);

it.effect(
  "an owner's coding agent keeps seeing invoice totals after a company detail changes",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const by = { _tag: "person", personId: AvalonPersonId.make("rhea") } as const;
      yield* setProfile(orgId, by, { country: "IN" }, undefined);
      const made = yield* act("rhea", [
        { do: "add", kind: "clients", as: "c", with: { name: "Tidewell" } },
        { do: "add", kind: "invoices", as: "inv", with: { what: "Website", client: "$c" } },
        {
          do: "add",
          kind: "lines",
          with: { invoice: "$inv", what: "Build", qty: 1, rate: 100_000 },
        },
        { do: "move", id: "$inv", by: "issue", with: { issued: TODAY } },
        {
          do: "add",
          kind: "invoices",
          as: "secret",
          with: { what: "Private", client: "$c", private: "yes" },
        },
      ]);
      const invoice = idOf(made, "inv");
      const secret = idOf(made, "secret");
      const keyWho = throughKey("rhea");

      const before = yield* store.record(orgId, keyWho, invoice);
      assert.include(before?.cells, { net: 100_000, total: 100_000, owed: 100_000 });
      assert.isUndefined(yield* store.record(orgId, keyWho, secret));

      yield* setProfile(orgId, by, { country: "GB" }, undefined);

      const after = yield* store.record(orgId, keyWho, invoice);
      assert.include(after?.cells, { net: 100_000, total: 100_000, owed: 100_000 });
      assert.isUndefined(yield* store.record(orgId, keyWho, secret));
    }).pipe(Effect.scoped, Effect.provide(onDisk)),
);
