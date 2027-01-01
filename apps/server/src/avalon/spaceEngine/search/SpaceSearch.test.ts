import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonEngineActInput,
  type AvalonEngineActResult,
  type AvalonEngineCommand,
} from "@t3tools/contracts/avalonEngine";
import {
  AvalonEngineQuickAddResult,
  AvalonEngineResolveKeyResult,
  AvalonEngineSearchResult,
} from "@t3tools/contracts/avalonEngineSearch";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import type { Def } from "../lang.ts";
import { starterSources } from "../starters/starters.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { yaml } from "../yaml.ts";
import * as SpaceSearch from "./SpaceSearch.ts";

const orgId = AvalonOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(AvalonEngineActInput);
const sendSearch = Schema.encodeEffect(AvalonEngineSearchResult);
const sendQuickAdd = Schema.encodeEffect(AvalonEngineQuickAddResult);
const sendResolve = Schema.encodeEffect(AvalonEngineResolveKeyResult);

const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-search-" })),
  Layer.provideMerge(NodeServices.layer),
);
const kept = SpaceSearch.layer.pipe(
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(database),
);

const as = (name: string, org = orgId) => [
  { _tag: "person" as const, orgId: org, personId: AvalonPersonId.make(name) },
];

let asked = 0;
const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<AvalonEngineCommand>,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({ orgId, requestId: `req-${(asked += 1)}`, commands });
  return yield* engine.act(as(name), input);
});

const idOf = (result: AvalonEngineActResult, name: string) => {
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote.find((one) => one.as === name)!.id;
};

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya_k', 'Zoya Khan', ${at}, NULL),
      ('gone', ${orgId}, 'gone', 'Gone', ${at}, NULL)`;
  yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'gone'`;

  const store = yield* SpaceRecords.SpaceRecords;
  const { definition, sources: liveSources } = yield* store.company(orgId);
  if (liveSources.length === 0)
    assert.isTrue(
      (yield* store.publish(orgId, { sources, over: definition, checkId: "chk", by: "rhea" })).ok,
    );

  for (const person of ["dev", "zoya"]) {
    yield* store.setRoles(orgId, {
      space: "tasks",
      person,
      roles: ["team"],
      by: "rhea",
    });
    yield* store.setRoles(orgId, { space: "projects", person, roles: ["team"], by: "rhea" });
  }

  const made = yield* act("rhea", [
    {
      do: "add",
      kind: "clients",
      as: "client",
      with: { name: "Orbit Dental", notes: "VIP retainer" },
    },
    {
      do: "add",
      kind: "projects",
      as: "project",
      with: { name: "Booking app", client: "$client", lead: "dev", value: 98765432 },
    },
    {
      do: "add",
      kind: "tasks",
      as: "banner",
      with: {
        what: "Print the banner",
        owner: "zoya",
        project: "$project",
        notes: "Use matte vinyl for Orbit lobby",
        due: "2026-12-28",
      },
    },
    {
      do: "add",
      kind: "tasks",
      as: "secret",
      with: {
        what: "Secret acquisition review",
        owner: "rhea",
        private: "yes",
        notes: "Confidential Orbit board deck",
      },
    },
    {
      do: "add",
      kind: "tasks",
      as: "finished",
      with: {
        what: "Old lobby signage",
        owner: "dev",
        shared: "yes",
        notes: "Use matte vinyl for Orbit lobby",
      },
    },
    { do: "move", id: "$finished", by: "finish" },
    {
      do: "add",
      kind: "invoices",
      as: "invoice",
      with: {
        what: "Retainer packaging",
        client: "$client",
        project: "$project",
        typed_total: 50000,
      },
    },
    { do: "move", id: "$invoice", by: "issue", with: { issued: TODAY } },
  ]);

  return {
    client: idOf(made, "client"),
    project: idOf(made, "project"),
    banner: idOf(made, "banner"),
    secret: idOf(made, "secret"),
    finished: idOf(made, "finished"),
    invoice: idOf(made, "invoice"),
  };
});

describe("SpaceSearch", () => {
  it.effect("searches across Spaces by words, short key and person with strict viewer sight", () =>
    Effect.gen(function* () {
      const ids = yield* seed;
      const search = yield* SpaceSearch.SpaceSearch;

      // Owner searches "Orbit": finds Client (exact/prefix title), Banner (notes), Secret (notes), Finished (done, lower).
      const ownerOrbit = yield* search.search(as("rhea"), { orgId, text: "Orbit" });
      yield* sendSearch(ownerOrbit);
      assert.strictEqual(ownerOrbit.hits[0]?.id, ids.client);
      assert.strictEqual(ownerOrbit.hits[0]?.space, "clients");
      assert.isTrue(ownerOrbit.hits.some((h) => h.id === ids.banner && h.matchBy === "words"));
      assert.isTrue(ownerOrbit.hits.some((h) => h.id === ids.secret));
      const bannerIdx = ownerOrbit.hits.findIndex((h) => h.id === ids.banner);
      const finishedIdx = ownerOrbit.hits.findIndex((h) => h.id === ids.finished);
      assert.isTrue(bannerIdx !== -1 && finishedIdx !== -1 && bannerIdx < finishedIdx);

      // In its own Space a finished one is found too, behind others that match no better, and its
      // number still leads to it. Another Space's records are found only where its lists show them.
      yield* act("rhea", [{ do: "edit", id: ids.finished, with: { what: "Lobby" } }]);
      const lobby = yield* search.search(as("rhea"), { orgId, text: "lobby", space: "tasks" });
      assert.deepStrictEqual(
        lobby.hits.map((h) => [h.id, h.done]),
        [
          [ids.banner, false],
          [ids.finished, true],
        ],
      );
      // A late one comes with the day it was due, to say for how long.
      yield* act("rhea", [{ do: "edit", id: ids.banner, with: { due: "2020-02-03" } }]);
      const late = yield* search.search(as("rhea"), { orgId, text: "banner", space: "tasks" });
      assert.deepInclude(late.hits[0], { id: ids.banner, late: true, by: "2020-02-03" });
      assert.isUndefined(lobby.hits[1]?.by);
      yield* act("rhea", [{ do: "edit", id: ids.banner, with: { due: "2026-12-28" } }]);
      const byNumber = yield* search.search(as("rhea"), { orgId, text: ids.finished });
      assert.strictEqual(byNumber.hits[0]?.id, ids.finished);
      const money = yield* search.search(as("rhea"), {
        orgId,
        text: "retainer",
        space: "overview",
      });
      assert.deepStrictEqual(
        money.hits.map((h) => h.id),
        [ids.invoice],
      );
      yield* act("rhea", [{ do: "edit", id: ids.finished, with: { what: "Old lobby signage" } }]);

      // Teammate (dev) searches "Orbit": NEVER sees hidden client or private secret task!
      const devOrbit = yield* search.search(as("dev"), { orgId, text: "Orbit" });
      assert.isFalse(devOrbit.hits.some((h) => h.id === ids.client));
      assert.isFalse(devOrbit.hits.some((h) => h.id === ids.secret));
      assert.isTrue(devOrbit.hits.some((h) => h.id === ids.banner));

      // `includeDone: false` omits finished task for words, but exact key still finds it (E17).
      const openOnly = yield* search.search(as("dev"), {
        orgId,
        text: "signage",
        includeDone: false,
      });
      assert.lengthOf(openOnly.hits, 0);
      const exactClosed = yield* search.search(as("dev"), {
        orgId,
        text: ids.finished,
        includeDone: false,
      });
      assert.strictEqual(exactClosed.hits[0]?.id, ids.finished);
      assert.strictEqual(exactClosed.hits[0]?.matchBy, "key");

      // Search by serial number ("INV/26-27/001"): owner finds invoice; dev sees nothing.
      const ownerSerial = yield* search.search(as("rhea"), { orgId, text: "INV/26-27/001" });
      assert.strictEqual(ownerSerial.hits[0]?.id, ids.invoice);
      assert.strictEqual(ownerSerial.hits[0]?.key, "INV/26-27/001");
      assert.strictEqual(ownerSerial.hits[0]?.matchBy, "key");
      const devSerial = yield* search.search(as("dev"), { orgId, text: "INV/26-27/001" });
      assert.lengthOf(devSerial.hits, 0);

      // Search by person display name, handle, and combined person + word.
      const byName = yield* search.search(as("rhea"), { orgId, text: "Zoya" });
      assert.isTrue(byName.hits.some((h) => h.id === ids.banner && h.matchBy === "person"));
      const byHandle = yield* search.search(as("dev"), { orgId, text: "zoya_k" });
      assert.isTrue(byHandle.hits.some((h) => h.id === ids.banner && h.matchBy === "person"));
      const combined = yield* search.search(as("rhea"), { orgId, text: "Zoya banner" });
      assert.strictEqual(combined.hits[0]?.id, ids.banner);

      // Resolve key (E17): serial and record id resolve for owner, null for hidden record.
      const resolvedOwner = yield* search.resolveKey(as("rhea"), { orgId, key: "INV/26-27/001" });
      yield* sendResolve(resolvedOwner);
      assert.strictEqual(resolvedOwner.found?.id, ids.invoice);
      assert.strictEqual(resolvedOwner.found?.space, "invoices");

      const resolvedHidden = yield* search.resolveKey(as("dev"), { orgId, key: "INV/26-27/001" });
      assert.isNull(resolvedHidden.found);
      const resolvedPrivate = yield* search.resolveKey(as("dev"), { orgId, key: ids.secret });
      assert.isNull(resolvedPrivate.found);

      // Cross-field AND ("Print" in what + "matte" in notes), diacritics, and FTS operator safety.
      const crossField = yield* search.search(as("dev"), { orgId, text: "Print matte" });
      assert.strictEqual(crossField.hits[0]?.id, ids.banner);

      yield* act("rhea", [{ do: "add", kind: "clients", as: "cafe", with: { name: "Café Sol" } }]);
      const diacritic = yield* search.search(as("rhea"), { orgId, text: "cafe" });
      assert.isTrue(diacritic.hits.some((h) => h.title === "Café Sol"));

      const ftsSafe = yield* search.search(as("rhea"), {
        orgId,
        text: 'OR NOT "quoted" (a-b)*',
      });
      assert.lengthOf(ftsSafe.hits, 0);

      // Reversed posted records disappear from search and key resolution.
      const paid = yield* act("rhea", [
        {
          do: "add",
          kind: "payments",
          as: "pay",
          with: {
            invoice: ids.invoice,
            how: "money received",
            amount: 1000,
            paid_on: TODAY,
            note: "WireRef9988",
          },
        },
      ]);
      const payId = idOf(paid, "pay");
      assert.strictEqual(
        (yield* search.search(as("rhea"), { orgId, text: "WireRef9988" })).hits[0]?.id,
        payId,
      );
      yield* act("rhea", [{ do: "reverse", id: payId }]);
      assert.lengthOf((yield* search.search(as("rhea"), { orgId, text: "WireRef9988" })).hits, 0);
      assert.isNull((yield* search.resolveKey(as("rhea"), { orgId, key: payId })).found);

      // Removed person is refused cleanly across all three entry points.
      const goneSearch = yield* search
        .search(as("gone"), { orgId, text: "Orbit" })
        .pipe(Effect.flip);
      assert.strictEqual(goneSearch._tag, "AvalonChatError");
      const goneAdd = yield* search.quickAdd(as("gone"), { orgId }).pipe(Effect.flip);
      assert.strictEqual(goneAdd._tag, "AvalonChatError");
      const goneKey = yield* search
        .resolveKey(as("gone"), { orgId, key: ids.banner })
        .pipe(Effect.flip);
      assert.strictEqual(goneKey._tag, "AvalonChatError");
    }).pipe(Effect.provide(kept)),
  );

  it.effect(
    "quickAdd lists only permitted kinds and pre-fills openable links from the current page",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed;
        const search = yield* SpaceSearch.SpaceSearch;
        const engine = yield* SpaceEngine.SpaceEngine;

        // Owner on the project page: gets kinds across Spaces, same-space first, with project AND client pre-filled!
        const ownerOnProject = yield* search.quickAdd(as("rhea"), {
          orgId,
          space: "projects",
          record: ids.project,
        });
        yield* sendQuickAdd(ownerOnProject);
        const ownerTaskAdd = ownerOnProject.options.find((o) => o.kind === "tasks");
        assert.isDefined(ownerTaskAdd);
        assert.isTrue(ownerTaskAdd!.prefilled.includes("Booking app"));
        assert.isTrue(ownerTaskAdd!.prefilled.includes("Orbit Dental"));
        const projectField = ownerTaskAdd!.doable.asks.find((f) => f.name === "project");
        const clientField = ownerTaskAdd!.doable.asks.find((f) => f.name === "client");
        assert.deepStrictEqual(projectField?.start, {
          _tag: "links",
          to: [{ id: ids.project, title: "Booking app" }],
        });
        assert.deepStrictEqual(clientField?.start, {
          _tag: "links",
          to: [{ id: ids.client, title: "Orbit Dental" }],
        });
        const expense = ownerOnProject.options.find((o) => o.kind === "expenses")!.doable.asks;
        assert.deepStrictEqual(
          expense.find((f) => f.name === "project")?.start,
          projectField?.start,
        );
        assert.isUndefined(expense.find((f) => f.name === "supplier")?.start);
        const milestone = yield* act("rhea", [
          {
            do: "add",
            kind: "milestones",
            as: "demo",
            with: { name: "Demo", project: ids.project },
          },
        ]);
        const fromMilestone = yield* search.quickAdd(as("rhea"), {
          orgId,
          kind: "tasks",
          record: idOf(milestone, "demo"),
        });
        const fields = fromMilestone.options[0]!.doable.asks;
        assert.deepStrictEqual(
          fields.find((f) => f.name === "project")?.start,
          projectField?.start,
        );
        assert.deepStrictEqual(fields.find((f) => f.name === "client")?.start, clientField?.start);

        // Part kinds (e.g. `steps`) are NOT offered on a project page, but ARE offered on a task page.
        assert.isUndefined(ownerOnProject.options.find((o) => o.kind === "steps"));
        const ownerOnTask = yield* search.quickAdd(as("rhea"), {
          orgId,
          space: "tasks",
          record: ids.banner,
        });
        assert.isDefined(ownerOnTask.options.find((o) => o.kind === "steps"));

        // Teammate (dev) on the project page: sees tasks (may add), NEVER invoices/clients, and NEVER leaks hidden client!
        const devOnProject = yield* search.quickAdd(as("dev"), {
          orgId,
          space: "projects",
          record: ids.project,
        });
        assert.isDefined(devOnProject.options.find((o) => o.kind === "tasks"));
        assert.isUndefined(devOnProject.options.find((o) => o.kind === "invoices"));
        assert.isUndefined(devOnProject.options.find((o) => o.kind === "clients"));
        const devTaskAdd = devOnProject.options.find((o) => o.kind === "tasks")!;
        assert.deepStrictEqual(devTaskAdd.prefilled, ["Booking app"]);
        assert.isFalse(JSON.stringify(devTaskAdd).includes("Orbit Dental"));
        assert.isFalse(JSON.stringify(devTaskAdd).includes(ids.client));

        // Pausing Tasks removes it from quickAdd immediately.
        yield* engine.pause(as("rhea"), { orgId, space: "tasks", paused: true });
        const afterPause = yield* search.quickAdd(as("rhea"), { orgId });
        assert.isUndefined(afterPause.options.find((o) => o.kind === "tasks"));
      }).pipe(Effect.provide(kept)),
  );

  it.effect("answers someone who holds every role of every Space", () =>
    Effect.gen(function* () {
      const ids = yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      for (const { space, body } of sources) {
        const roles = Object.keys((yaml(body) as Def).roles ?? {});
        if (roles.length > 0)
          yield* store.setRoles(orgId, { space, person: "dev", roles, by: "rhea" });
      }
      const search = yield* SpaceSearch.SpaceSearch;
      const text = "use matte vinyl for orbit lobby zoya";
      const found = yield* search.search(as("dev"), { orgId, text });
      assert.deepEqual(
        found.hits.map((hit) => hit.id),
        [ids.banner],
      );
      assert.isNull((yield* search.resolveKey(as("dev"), { orgId, key: "NOPE-1" })).found);
    }).pipe(Effect.provide(kept)),
  );
});

describe("SpaceSearch database-specific guarantees (aliases, cross-role field sight, 50k speed)", () => {
  it.effect(
    "resolves and searches kept short-key aliases (E17) without leaking hidden records",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed;
        const search = yield* SpaceSearch.SpaceSearch;

        assert.isTrue(yield* search.registerKey(orgId, ids.banner, "W-12"));
        assert.isTrue(yield* search.registerKey(orgId, ids.secret, "W-99"));

        const hit = yield* search.search(as("dev"), { orgId, text: "w-12" });
        assert.strictEqual(hit.hits[0]?.id, ids.banner);
        assert.strictEqual(hit.hits[0]?.key, "W-12");
        assert.strictEqual(hit.hits[0]?.matchBy, "key");

        const resolved = yield* search.resolveKey(as("dev"), { orgId, key: "W-12" });
        assert.strictEqual(resolved.found?.id, ids.banner);
        assert.strictEqual(resolved.found?.key, "W-12");

        // Private record's alias returns nothing to dev.
        assert.lengthOf((yield* search.search(as("dev"), { orgId, text: "W-99" })).hits, 0);
        assert.isNull((yield* search.resolveKey(as("dev"), { orgId, key: "W-99" })).found);
      }).pipe(Effect.provide(kept)),
  );

  it.effect("never matches a hidden text field on a record open through a narrower role", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = `${TODAY}T00:00:00.000Z`;
      yield* TestClock.setTime(1_797_919_200_000);
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Narrow Sight Co', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
          ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL)`;
      const store = yield* SpaceRecords.SpaceRecords;
      const body = `space: cases
name: Cases
kinds:
  cases:
    title: name
    fields:
      name: { type: text, need: true }
      owner: { type: person, need: true, start: "me" }
      secret_note: { type: text }
      line: { type: text, as: phone }
  flags:
    fields: { job: { type: link, to: jobs, need: true } }
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      box: { type: choice, of: [a, b], need: true }
    values: { over: "if(count(flags) > 0, 'yes', 'no')" }
    done: "over = 'yes'"
roles:
  own_full:
    cases: { see: "owner = me", show: [name, owner, secret_note, line], do: [edit] }
  team_brief:
    cases: { see: all, show: [name, owner], do: [] }
    jobs:
      - { see: "box = 'a'", show: [name, over], in_full: [over] }
      - { see: "box = 'b'" }
screens:
  home:
    all: { list: cases, show: [name, owner] }
`;
      const pub = yield* store.publish(orgId, {
        sources: [{ space: "cases", version: 1, body }],
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      yield* store.setRoles(orgId, {
        space: "cases",
        person: "dev",
        roles: ["own_full", "team_brief"],
        by: "rhea",
      });
      yield* act("rhea", [
        {
          do: "add",
          kind: "cases",
          as: "mine",
          with: {
            name: "Dev case",
            owner: "dev",
            secret_note: "Xylophone alpha",
            line: "+91 98450 10370",
          },
        },
        {
          do: "add",
          kind: "cases",
          as: "theirs",
          with: {
            name: "Rhea case",
            owner: "rhea",
            secret_note: "Xylophone omega",
            line: "98450-10371",
          },
        },
      ]);

      const search = yield* SpaceSearch.SpaceSearch;
      const devHits = yield* search.search(as("dev"), { orgId, text: "Xylophone" });
      assert.strictEqual(devHits.hits.length, 1);
      assert.strictEqual(devHits.hits[0]?.title, "Dev case");
      assert.lengthOf((yield* search.search(as("dev"), { orgId, text: "omega" })).hits, 0);
      // A number is found however it is written, and only by who may read it.
      const rings = (who: string, text: string) =>
        Effect.map(search.search(as(who), { orgId, text }), ({ hits }) =>
          hits.map((hit) => hit.title),
        );
      assert.deepEqual(yield* rings("dev", "9845010370"), ["Dev case"]);
      assert.deepEqual(yield* rings("dev", "(0)98450 103-70"), ["Dev case"]);
      assert.deepEqual(yield* rings("rhea", "+919845010371"), ["Rhea case"]);
      assert.deepEqual(yield* rings("dev", "+919845010371"), []);
      // Both are done. The grant that opens the second doesn't say so, so nothing leaves it out.
      yield* act("rhea", [
        { do: "add", kind: "jobs", as: "one", with: { name: "Zephyr one", box: "a" } },
        { do: "add", kind: "jobs", as: "two", with: { name: "Zephyr two", box: "b" } },
        { do: "add", kind: "flags", with: { job: "$one" } },
        { do: "add", kind: "flags", with: { job: "$two" } },
      ]);
      const open = yield* search.search(as("dev"), { orgId, text: "Zephyr", includeDone: false });
      assert.deepEqual(
        open.hits.map((hit) => hit.title),
        ["Zephyr two"],
      );
    }).pipe(Effect.provide(kept)),
  );

  it.effect("stays fast at 50,000 records using FTS5, short-key index and person search", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = `${TODAY}T00:00:00.000Z`;
      yield* TestClock.setTime(1_797_919_200_000);
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Scale Co', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
          ('zoya', ${orgId}, 'zoya', 'Zoya Khan', ${at}, NULL)`;
      const store = yield* SpaceRecords.SpaceRecords;
      const { definition } = yield* store.company(orgId);
      assert.isTrue(
        (yield* store.publish(orgId, { sources, over: definition, checkId: "chk", by: "rhea" })).ok,
      );

      // Seed 50,000 tasks directly in one transaction (matching SqlSpaceStore's exact FTS5 format).
      const [kindRow] = yield* sql<{ kind: number }>`SELECT kind FROM avalon_engine_kinds
        WHERE org_id = ${orgId} AND name = 'tasks'`;
      const fields = yield* sql<{ field: number; name: string }>`SELECT field, name
        FROM avalon_engine_fields WHERE kind = ${kindRow!.kind} AND retired_at IS NULL`;
      const col = (name: string) => fields.find((f) => f.name === name)!.field;
      const kindNum = kindRow!.kind;
      const whatCol = col("what");
      const ownerCol = col("owner");
      const notesCol = col("notes");

      yield* sql.withTransaction(
        Effect.gen(function* () {
          const BATCH = 1000;
          for (let start = 1; start <= 50_000; start += BATCH) {
            const end = Math.min(50_000, start + BATCH - 1);
            const idVals: Array<unknown> = [];
            const idPh: Array<string> = [];
            const rowVals: Array<unknown> = [];
            const rowPh: Array<string> = [];
            const ofVals: Array<unknown> = [];
            const ofPh: Array<string> = [];
            const ftsVals: Array<unknown> = [];
            const ftsPh: Array<string> = [];

            for (let i = start; i <= end; i += 1) {
              const title =
                i === 42_424
                  ? "Quartz Meridian urgent audit"
                  : i % 500 === 0
                    ? `Meridian checkup ${i}`
                    : `Routine task item ${i} operations`;
              const owner = i === 42_424 || i % 2_500 === 0 ? "zoya" : "rhea";
              const stage = i % 2 === 0 ? "open" : "done";
              idPh.push("(?, ?, ?, ?, ?, ?)");
              idVals.push(i, orgId, kindNum, `tasks:${i}`, 1_797_919_200_000, "rhea");
              rowPh.push("(?, 1, ?, 'USD', 'rhea', ?, ?, ?, NULL, ?, ?, NULL)");
              rowVals.push(
                i,
                stage,
                `${TODAY}T00:00`,
                `${TODAY}T00:00`,
                `${TODAY}T00:00`,
                title,
                owner,
              );
              ofPh.push("(?, ?, ?, ?, ?)");
              ofVals.push(i, orgId, i, kindNum, whatCol);
              ftsPh.push("(?, ?)");
              ftsVals.push(i, title);
            }

            yield* sql.unsafe(
              `INSERT INTO avalon_engine_ids (rid, org_id, kind, id, made_at, made_by) VALUES ${idPh.join(",")}`,
              idVals,
            );
            yield* sql.unsafe(
              `INSERT INTO avalon_k_${kindNum} (rid, rev, stage, cur, added_by, added_at, changed_at, stage_since, gone_at, f_${whatCol}, f_${ownerCol}, f_${notesCol}) VALUES ${rowPh.join(",")}`,
              rowVals,
            );
            yield* sql.unsafe(
              `INSERT INTO avalon_engine_words_of (word_id, org_id, rid, kind, field) VALUES ${ofPh.join(",")}`,
              ofVals,
            );
            yield* sql.unsafe(
              `INSERT INTO avalon_engine_words (rowid, t) VALUES ${ftsPh.join(",")}`,
              ftsVals,
            );
          }
        }),
      );

      const search = yield* SpaceSearch.SpaceSearch;
      // Warm up compiled company cache once, as a live server already holds it after publish.
      yield* store.company(orgId);

      const wordRes = yield* search.search(as("rhea"), { orgId, text: "Quartz Meridian" });
      assert.strictEqual(wordRes.hits[0]?.id, "tasks:42424");

      const keyRes = yield* search.search(as("rhea"), { orgId, text: "tasks:42424" });
      assert.strictEqual(keyRes.hits[0]?.id, "tasks:42424");
      assert.strictEqual(keyRes.hits[0]?.matchBy, "key");

      const personRes = yield* search.search(as("rhea"), { orgId, text: "Zoya" });
      assert.isAbove(personRes.hits.length, 0);
      assert.isTrue(personRes.hits.every((h) => h.matchBy === "person"));
    }).pipe(Effect.provide(kept)),
  );
});

const desk = `space: desk
name: Desk
kinds:
  clients:
    title: name
    fields:
      name: { type: text, need: true }
  cases:
    title: name
    fields:
      name: { type: text, need: true }
      owner: { type: person, need: true, start: "me" }
      ref: { type: serial, pattern: "C-{0}" }
      note: { type: text }
      side: { type: text }
      crate: { type: link, to: crates }
    stages: { open: { words: Open }, closed: { words: Closed } }
    moves:
      close: { from: [open], to: closed }
    done: "stage = 'closed'"
  lines:
    title: what
    fields:
      case: { type: link, to: cases, need: true, part: true }
      what: { type: text, need: true }
      crate: { type: link, to: crates }
      weighs: { type: number, suggest: "crate.weighs" }
      dues: { type: number, need: true, start: "if(blank(crate.weighs), 1, crate.weighs * 2)" }
  crates:
    title: name
    fields:
      name: { type: text, need: true }
      like: { type: link, to: crates }
      paid: { type: number, suggest: "like.weighs" }
      full: { type: number }
      ref: { type: serial, pattern: "CR-{0}" }
      weighs: { type: number }
    stages: { here: {}, gone: {} }
    moves:
      ship: { from: [here], to: gone, asks: [paid], offers: [full] }
  visits:
    title: client
    fields:
      client: { type: link, to: clients, need: true }
  shifts:
    title: who
    fields:
      who: { type: person, need: true }
roles:
  narrow:
    clients: { see: all, do: [] }
    cases: { see: "owner = me", do: [] }
    visits: { see: all, do: [add] }
    shifts: { see: all, do: [] }
screens:
  home:
    all: { list: cases, show: [name] }
`;

describe("SpaceSearch over a made-up Space", () => {
  const deskSeed = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = `${TODAY}T00:00:00.000Z`;
    yield* TestClock.setTime(1_797_919_200_000);
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Desk', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
        ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL)`;
    const store = yield* SpaceRecords.SpaceRecords;
    const published = yield* store.publish(orgId, {
      sources: [{ space: "desk", version: 1, body: desk }],
      over: 0,
      checkId: "c1",
      by: "rhea",
    });
    assert.isTrue(published.ok, JSON.stringify(published));
    yield* store.setRoles(orgId, { space: "desk", person: "dev", roles: ["narrow"], by: "rhea" });
  });
  /** Cases only Rhea can open, `count` of them. */
  const hiddenCases = Effect.fnUntraced(function* (count: number, cells: Record<string, string>) {
    for (let at = 0; at < count; at += 50)
      yield* act(
        "rhea",
        Array.from({ length: Math.min(50, count - at) }, () => ({
          do: "add" as const,
          kind: "cases",
          with: { owner: "rhea", ...cells },
        })),
      );
  });
  const mine = (cells: Record<string, string>) =>
    act("rhea", [{ do: "add", kind: "cases", as: "mine", with: { owner: "dev", ...cells } }]).pipe(
      Effect.map((made) => idOf(made, "mine")),
    );

  it.effect("finds the one record they can open under hundreds of better matches they can't", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      const id = yield* mine({ name: "Long talk about the harbor" });
      yield* hiddenCases(450, { name: "Harbor" });
      const search = yield* SpaceSearch.SpaceSearch;

      const words = yield* search.search(as("dev"), { orgId, text: "harbor", limit: 5 });
      assert.deepStrictEqual(
        words.hits.map((hit) => hit.id),
        [id],
      );
      assert.isFalse(words.more);
      const serial = yield* search.search(as("dev"), { orgId, text: "C-1" });
      assert.deepStrictEqual(
        serial.hits.map((hit) => hit.id),
        [id],
      );

      const owner = yield* search.search(as("rhea"), { orgId, text: "harbor", limit: 5 });
      assert.lengthOf(owner.hits, 5);
      assert.isTrue(owner.more);
    }).pipe(Effect.provide(kept)),
  );

  it.effect("opens a serial number that begins many others", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      yield* act(
        "rhea",
        Array.from({ length: 29 }, () => ({
          do: "add" as const,
          kind: "crates",
          with: { name: "Crate" },
        })),
      );
      yield* hiddenCases(29, { name: "Pier" });
      const search = yield* SpaceSearch.SpaceSearch;
      for (const ref of ["C-1", "c-2"]) {
        const { found } = yield* search.resolveKey(as("rhea"), { orgId, key: ref });
        assert.strictEqual(found?.key, ref.toUpperCase());
        assert.isNull((yield* search.resolveKey(as("dev"), { orgId, key: ref })).found);
      }
      const { hits } = yield* search.search(as("rhea"), { orgId, text: "C-1", limit: 1 });
      assert.strictEqual(hits[0]?.key, "C-1");
    }).pipe(Effect.provide(kept)),
  );

  it.effect("finds words spread over two fields when others hold them in one", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      const id = yield* mine({ name: "Spread", note: "copper", side: "lathe" });
      yield* hiddenCases(100, { name: "Together", note: "copper lathe" });
      const search = yield* SpaceSearch.SpaceSearch;
      const found = yield* search.search(as("dev"), { orgId, text: "copper lathe" });
      assert.deepStrictEqual(
        found.hits.map((hit) => hit.id),
        [id],
      );
    }).pipe(Effect.provide(kept)),
  );

  it.effect("scores a match the same however many hidden records hold the word", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      yield* mine({ name: "One", note: "walrus" });
      yield* hiddenCases(5, { name: "Other", note: "plain" });
      const search = yield* SpaceSearch.SpaceSearch;
      const before = yield* search.search(as("dev"), { orgId, text: "walrus" });
      yield* hiddenCases(50, { name: "Other", note: "walrus" });
      assert.lengthOf(before.hits, 1);
      assert.deepStrictEqual(yield* search.search(as("dev"), { orgId, text: "walrus" }), before);
    }).pipe(Effect.provide(kept)),
  );

  it.effect(
    "a list finds a record by the person or the record it is called by, as far as they may see",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        const { definition, sources: live } = yield* store.company(orgId);
        const body = `
space: rota
name: Rota
kinds:
  workers:
    title: person
    fields: {person: {type: person, need: true}, rate: {type: number}}
  shifts:
    title: worker
    fields: {worker: {type: link, to: workers, need: true}}
  notes:
    title: shift
    fields: {shift: {type: link, to: shifts, need: true}, said: {type: text}}
roles:
  desk: {workers: {see: all, show: [person]}, shifts: {see: all}, notes: {see: all}}
  door: {workers: {see: "person = me"}, shifts: {see: all}, notes: {see: all, show: [said]}}
screens:
  home: {all: {list: shifts, show: [worker]}}
`;
        const done = yield* store.publish(orgId, {
          sources: [...live, { space: "rota", version: 1, body }],
          over: definition,
          checkId: "chk",
          by: "rhea",
        });
        assert.isTrue(done.ok, JSON.stringify(done));
        yield* store.setRoles(orgId, { space: "rota", person: "dev", roles: ["desk"], by: "rhea" });
        yield* store.setRoles(orgId, {
          space: "rota",
          person: "zoya",
          roles: ["door"],
          by: "rhea",
        });
        yield* act("rhea", [
          { do: "add", kind: "workers", as: "w", with: { person: "dev" } },
          { do: "add", kind: "shifts", as: "s", with: { worker: "$w" } },
          { do: "add", kind: "notes", with: { shift: "$s" } },
        ]);
        const counted = Effect.fnUntraced(function* (person: string, kind: string, search: string) {
          const who = yield* store.who(orgId, { id: person, owner: person === "rhea" });
          return (yield* store.list(orgId, who, { kind, search }))?.count;
        });
        for (const kind of ["workers", "shifts", "notes"]) {
          assert.strictEqual(yield* counted("rhea", kind, "pat"), 1, kind);
          assert.strictEqual(yield* counted("dev", kind, "dev patel"), 1, kind);
          assert.strictEqual(yield* counted("rhea", kind, "dev khan"), 0, kind);
          // Zoya may open neither Dev's record nor what a note is called by.
          assert.strictEqual(yield* counted("zoya", kind, "pat"), 0, kind);
        }
      }).pipe(Effect.provide(Layer.fresh(kept))),
  );

  it.effect("asks for every word of a long search", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      yield* mine({ name: "Long", note: "one two three four five six seven eight nine" });
      const search = yield* SpaceSearch.SpaceSearch;
      const ask = (text: string) => search.search(as("dev"), { orgId, text });
      assert.lengthOf((yield* ask("one two three four five six seven eight nine")).hits, 1);
      assert.lengthOf((yield* ask("one two three four five six seven eight ten")).hits, 0);
    }).pipe(Effect.provide(kept)),
  );

  it.effect("says what a row starts as from the record picked on its open form", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      const made = yield* act("rhea", [
        { do: "add", kind: "crates", as: "crate", with: { name: "Oak", weighs: 12 } },
        // The only one there is would be picked from the start.
        { do: "add", kind: "crates", with: { name: "Elm", weighs: 5 } },
        { do: "add", kind: "cases", as: "case", with: { name: "Delivery", crate: "$crate" } },
      ]);
      const search = yield* SpaceSearch.SpaceSearch;
      const picked = { orgId, record: idOf(made, "crate") };
      const line = (name: string, field: string, on: { readonly record?: string } = picked) =>
        Effect.map(search.quickAdd(as(name), { orgId, ...on, kind: "lines" }), ({ options }) =>
          options.map((one) => one.doable.asks.find((asks) => asks.name === field)),
        );
      const weighs = (name: string) => line(name, "weighs");
      // One worked out says what it comes to, before anything is picked and after.
      const dues = Effect.map(
        Effect.all([line("rhea", "dues", {}), line("rhea", "dues")]),
        (both) => both.map(([one]) => [one?.from, one?.start]),
      );
      assert.deepStrictEqual(yield* dues, [
        ["crate", 1],
        ["crate", 24],
      ]);
      // Adding on a case already chooses its crate. There is no picker change to refresh the defaults.
      const onCase = { record: idOf(made, "case") };
      assert.strictEqual((yield* line("rhea", "dues", onCase))[0]?.start, 24);
      assert.strictEqual((yield* line("rhea", "weighs", onCase))[0]?.start, 12);
      const [asked, ...others] = yield* weighs("rhea");
      assert.lengthOf(others, 0);
      assert.strictEqual(asked?.from, "crate");
      assert.strictEqual(asked?.start, 12);
      assert.deepStrictEqual(yield* weighs("dev"), []);

      // A step starts from what its own record says, else from what a record it points at says.
      const next = yield* act("rhea", [
        {
          do: "add",
          kind: "crates",
          as: "next",
          with: { name: "Pine", like: picked.record, full: 3 },
        },
      ]);
      const ship = { orgId, record: idOf(next, "next"), step: "ship" };
      const { options } = yield* search.quickAdd(as("rhea"), ship);
      assert.deepStrictEqual(
        options[0]?.doable.asks.map(({ name, start }) => [name, start]),
        [
          ["paid", 12],
          ["full", 3],
        ],
      );
      assert.deepStrictEqual(yield* search.quickAdd(as("dev"), ship), { options: [] });
    }).pipe(Effect.provide(Layer.fresh(kept))),
  );

  it.effect("names a record by what its title points at, and offers a part only to an editor", () =>
    Effect.gen(function* () {
      yield* deskSeed;
      const made = yield* act("rhea", [
        { do: "add", kind: "clients", as: "client", with: { name: "Orbit Dental" } },
        { do: "add", kind: "visits", as: "visit", with: { client: "$client" } },
        { do: "add", kind: "shifts", as: "shift", with: { who: "dev" } },
      ]);
      const id = yield* mine({ name: "Read only" });
      const search = yield* SpaceSearch.SpaceSearch;

      const key = yield* search.resolveKey(as("dev"), { orgId, key: idOf(made, "visit") });
      assert.strictEqual(key.found?.title, "Orbit Dental");
      const onShift = yield* search.quickAdd(as("dev"), { orgId, record: idOf(made, "shift") });
      assert.strictEqual(onShift.about?.title, "Dev Patel");

      const kindsFor = (name: string) =>
        Effect.map(search.quickAdd(as(name), { orgId, record: id }), ({ options }) =>
          options.map((option) => option.kind),
        );
      assert.include(yield* kindsFor("rhea"), "lines");
      const devs = yield* kindsFor("dev");
      assert.include(devs, "visits");
      assert.notInclude(devs, "lines");
    }).pipe(Effect.provide(kept)),
  );
});
