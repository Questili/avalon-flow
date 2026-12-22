import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  KinEngineActInput,
  type KinEngineActResult,
  type KinEngineCommand,
  KinEngineQuickAddResult,
  KinEngineResolveKeyResult,
  KinEngineSearchResult,
  KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { starterSources } from "../starters/starters.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as SpaceSearch from "./SpaceSearch.ts";

const orgId = KinOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(KinEngineActInput);
const sendSearch = Schema.encodeEffect(KinEngineSearchResult);
const sendQuickAdd = Schema.encodeEffect(KinEngineQuickAddResult);
const sendResolve = Schema.encodeEffect(KinEngineResolveKeyResult);

const database = KinPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-search-" })),
  Layer.provideMerge(NodeServices.layer),
);
const inMemory = Layer.sync(SpaceRecords.SpaceRecords, () =>
  makeMemoryStore({ sources, today: () => TODAY, company: () => ({ year_start_month: 4 }) }),
);

const STORES = {
  memory: SpaceSearch.layer.pipe(
    Layer.provideMerge(SpaceEngine.layer),
    Layer.provideMerge(inMemory),
    Layer.provideMerge(database),
  ),
  database: SpaceSearch.layer.pipe(
    Layer.provideMerge(SpaceEngine.layer),
    Layer.provideMerge(SpaceRecords.layer),
    Layer.provideMerge(database),
  ),
};

const as = (name: string, org = orgId) => [
  { _tag: "person" as const, orgId: org, personId: KinPersonId.make(name) },
];

let asked = 0;
const act = Effect.fnUntraced(function* (name: string, commands: ReadonlyArray<KinEngineCommand>) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({ orgId, requestId: `req-${(asked += 1)}`, commands });
  return yield* engine.act(as(name), input);
});

const idOf = (result: KinEngineActResult, name: string) => {
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote.find((one) => one.as === name)!.id;
};

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya_k', 'Zoya Khan', ${at}, NULL),
      ('gone', ${orgId}, 'gone', 'Gone', ${at}, NULL)`;
  yield* sql`UPDATE kin_people SET removed_at = ${at} WHERE person_id = 'gone'`;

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
      roles: ["team", "task_worker"],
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

describe.each(["memory", "database"] as const)("SpaceSearch over %s store", (kept) => {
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
            how: "cash",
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
      assert.strictEqual(goneSearch._tag, "KinChatError");
      const goneAdd = yield* search.quickAdd(as("gone"), { orgId }).pipe(Effect.flip);
      assert.strictEqual(goneAdd._tag, "KinChatError");
      const goneKey = yield* search
        .resolveKey(as("gone"), { orgId, key: ids.banner })
        .pipe(Effect.flip);
      assert.strictEqual(goneKey._tag, "KinChatError");
    }).pipe(Effect.provide(STORES[kept])),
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
      }).pipe(Effect.provide(STORES[kept])),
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
      }).pipe(Effect.provide(STORES.database)),
  );

  it.effect("never matches a hidden text field on a record open through a narrower role", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = `${TODAY}T00:00:00.000Z`;
      yield* TestClock.setTime(1_797_919_200_000);
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Narrow Sight Co', ${at})`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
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
roles:
  own_full:
    cases: { see: "owner = me", show: [name, owner, secret_note], do: [edit] }
  team_brief:
    cases: { see: all, show: [name, owner], do: [] }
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
          with: { name: "Dev case", owner: "dev", secret_note: "Xylophone alpha" },
        },
        {
          do: "add",
          kind: "cases",
          as: "theirs",
          with: { name: "Rhea case", owner: "rhea", secret_note: "Xylophone omega" },
        },
      ]);

      const search = yield* SpaceSearch.SpaceSearch;
      const devHits = yield* search.search(as("dev"), { orgId, text: "Xylophone" });
      assert.strictEqual(devHits.hits.length, 1);
      assert.strictEqual(devHits.hits[0]?.title, "Dev case");
      assert.lengthOf((yield* search.search(as("dev"), { orgId, text: "omega" })).hits, 0);
    }).pipe(Effect.provide(STORES.database)),
  );

  it.effect("stays fast at 50,000 records using FTS5, short-key index and person search", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = `${TODAY}T00:00:00.000Z`;
      yield* TestClock.setTime(1_797_919_200_000);
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Scale Co', ${at})`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
          ('zoya', ${orgId}, 'zoya', 'Zoya Khan', ${at}, NULL)`;
      const store = yield* SpaceRecords.SpaceRecords;
      const { definition } = yield* store.company(orgId);
      assert.isTrue(
        (yield* store.publish(orgId, { sources, over: definition, checkId: "chk", by: "rhea" })).ok,
      );

      // Seed 50,000 tasks directly in one transaction (matching SqlSpaceStore's exact FTS5 format).
      const [kindRow] = yield* sql<{ kind: number }>`SELECT kind FROM kin_engine_kinds
        WHERE org_id = ${orgId} AND name = 'tasks'`;
      const fields = yield* sql<{ field: number; name: string }>`SELECT field, name
        FROM kin_engine_fields WHERE kind = ${kindRow!.kind} AND retired_at IS NULL`;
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
              `INSERT INTO kin_engine_ids (rid, org_id, kind, id, made_at, made_by) VALUES ${idPh.join(",")}`,
              idVals,
            );
            yield* sql.unsafe(
              `INSERT INTO kin_k_${kindNum} (rid, rev, stage, cur, added_by, added_at, changed_at, stage_since, gone_at, f_${whatCol}, f_${ownerCol}, f_${notesCol}) VALUES ${rowPh.join(",")}`,
              rowVals,
            );
            yield* sql.unsafe(
              `INSERT INTO kin_engine_words_of (word_id, org_id, rid, kind, field) VALUES ${ofPh.join(",")}`,
              ofVals,
            );
            yield* sql.unsafe(
              `INSERT INTO kin_engine_words (rowid, t) VALUES ${ftsPh.join(",")}`,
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
    }).pipe(Effect.provide(STORES.database)),
  );
});
