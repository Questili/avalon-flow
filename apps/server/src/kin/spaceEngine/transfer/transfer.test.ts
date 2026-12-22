import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { KinOrgId, KinPersonId, type KinEngineCommand } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { readCsv } from "../../work/importFile.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { starterSources } from "../starters/starters.ts";
import { escapeCsvCell } from "./csv.ts";
import * as SpaceTransfer from "./SpaceTransfer.ts";

const orgId = KinOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();

const database = KinPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-transfer-" })),
  Layer.provideMerge(NodeServices.layer),
);
const engineLayer = SpaceEngine.layer.pipe(Layer.provideMerge(SpaceRecords.layer));
const testLayer = SpaceTransfer.layer.pipe(
  Layer.provideMerge(engineLayer),
  Layer.provideMerge(database),
);

const as = (name: string) => [{ _tag: "person" as const, orgId, personId: KinPersonId.make(name) }];

let reqSeq = 0;
const nextReq = () => `req-${(reqSeq += 1)}`;

const act = Effect.fnUntraced(function* (name: string, commands: ReadonlyArray<KinEngineCommand>) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const result = yield* engine.act(as(name), { orgId, requestId: nextReq(), commands });
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result;
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya', 'Zoya Khan', ${at}, NULL)`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  assert.isTrue(
    (yield* store.publish(orgId, { sources, over: definition, checkId: "check", by: "rhea" })).ok,
  );
  // Dev can open non-private clients and add clients/contacts; cannot see private clients.
  yield* store.setRoles(orgId, { space: "clients", person: "dev", roles: ["sales"], by: "rhea" });
  yield* store.setRoles(orgId, {
    space: "tasks",
    person: "dev",
    roles: ["team", "task_worker"],
    by: "rhea",
  });
  yield* store.setRoles(orgId, { space: "projects", person: "dev", roles: ["team"], by: "rhea" });

  const made = yield* act("rhea", [
    { do: "add", kind: "clients", as: "orbit", with: { name: "Orbit Dental" } },
    { do: "add", kind: "clients", as: "lumen", with: { name: "Lumen Grove" } },
    { do: "add", kind: "clients", as: "lumenWest", with: { name: "Lumen West" } },
    {
      do: "add",
      kind: "clients",
      as: "secret",
      with: { name: "HIDDEN Sovereign", private: "yes", notes: "TOP_SECRET_NOTE" },
    },
    {
      do: "add",
      kind: "projects",
      as: "proj",
      with: { name: "Website", client: "$secret", lead: "dev", value: 55544433 },
    },
    {
      do: "add",
      kind: "tasks",
      as: "openTask",
      with: { what: "Ship header", owner: "dev", project: "$proj" },
    },
    {
      do: "add",
      kind: "tasks",
      as: "secretTask",
      with: { what: "HIDDEN executive review", owner: "rhea", private: "yes" },
    },
  ]);

  const idOf = (alias: string) => made.wrote.find((one) => one.as === alias)!.id;
  return {
    orbit: idOf("orbit"),
    lumen: idOf("lumen"),
    lumenWest: idOf("lumenWest"),
    secret: idOf("secret"),
    proj: idOf("proj"),
  };
});

describe("SpaceTransfer", () => {
  it("escapes spreadsheet formulas while keeping plain signed numbers numeric", () => {
    assert.strictEqual(escapeCsvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
    assert.strictEqual(escapeCsvCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
    assert.strictEqual(escapeCsvCell("-1+1"), "'-1+1");
    assert.strictEqual(escapeCsvCell("@SUM(1+1)"), "'@SUM(1+1)");
    assert.strictEqual(escapeCsvCell("\t=1+1"), "'\t=1+1");
    assert.strictEqual(escapeCsvCell('  =HYPERLINK("http://x")'), '"\'  =HYPERLINK(""http://x"")"');
    assert.strictEqual(escapeCsvCell("-42.50", { numeric: true }), "-42.50");
    assert.strictEqual(escapeCsvCell("-42.50", { numeric: false }), "'-42.50");
    assert.strictEqual(escapeCsvCell("Orbit, Inc."), '"Orbit, Inc."');
  });

  it.effect(
    "guesses columns, validates row by row, supports inline edits, enforces Space rules, commits all-or-nothing and undoes cleanly",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const store = yield* SpaceRecords.SpaceRecords;

        // Tab-separated spreadsheet paste with one invalid vendor+prospect rule and one good row.
        const paste = [
          "Name\tKind\tProspect\tLooked after by\tCame from",
          "Kaveri Foods\tclient\tno\tRhea Kapoor\tReferral",
          "Paper Mill\tvendor\tyes\tDev Patel\tTrade show",
          "Studio 01\tclient\tno\tZoya Khan\tWebsite",
        ].join("\n");

        const first = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: paste },
        });

        assert.isFalse(first.ready);
        assert.deepStrictEqual(
          first.columns.map((c) => c.target),
          ["name", "type", "prospect", "looks_after", "source"],
        );
        assert.isTrue(first.columns.every((c) => c.guessed));
        // Row 2 breaks Space rule `vendor_no_prospect`.
        assert.strictEqual(first.problems.length, 1);
        assert.strictEqual(first.problems[0]!.row, 2);
        assert.include(first.problems[0]!.say, "prospect");

        // Trying to apply before fixing is refused and writes ZERO records (all or none).
        const refusedApply = yield* Effect.exit(
          transfer.apply(as("rhea"), {
            orgId,
            space: "clients",
            kind: "clients",
            batch: first.batch,
            fingerprint: first.fingerprint,
            requestId: nextReq(),
            source: { _tag: "paste", text: paste },
            mapping: first.mapping,
          }),
        );
        assert.strictEqual(refusedApply._tag, "Failure");

        // Fix row 2 inline (`prospect: "no"`) and re-check.
        const fixed = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: paste },
          mapping: first.mapping,
          edits: { "2": { prospect: "no" } },
        });
        assert.isTrue(fixed.ready, JSON.stringify(fixed.problems));
        assert.strictEqual(fixed.willAdd, 3);

        // Apply atomically.
        const applied = yield* transfer.apply(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          batch: fixed.batch,
          fingerprint: fixed.fingerprint,
          requestId: nextReq(),
          source: { _tag: "paste", text: paste },
          mapping: fixed.mapping,
          edits: { "2": { prospect: "no" } },
        });
        assert.strictEqual(applied.added, 3);
        assert.strictEqual(applied.ids.length, 3);

        // Runs list shows the batch.
        const listed = yield* transfer.runs(as("rhea"), { orgId, space: "clients" });
        assert.strictEqual(listed.runs.length, 1);
        assert.strictEqual(listed.runs[0]!.batch, applied.batch);
        assert.isNull(listed.runs[0]!.undone);

        // Edit one imported record (Paper Mill) and link a contact to Studio 01 before undoing.
        const paperId = applied.ids[1]!;
        const studioId = applied.ids[2]!;
        yield* act("rhea", [
          { do: "edit", id: paperId, with: { notes: "Edited after import" } },
          { do: "add", kind: "contacts", with: { name: "Sam", client: studioId } },
        ]);

        // Undo keeps the edited record and the linked record, removes the untouched one (Kaveri).
        const undone = yield* transfer.undo(as("rhea"), { orgId, batch: applied.batch });
        assert.isFalse(undone.alreadyUndone);
        assert.strictEqual(undone.removed, 1);
        assert.strictEqual(undone.kept.length, 2);
        assert.isTrue(undone.kept.some((k) => k.id === paperId && k.reason.includes("changed")));
        assert.isTrue(undone.kept.some((k) => k.id === studioId && k.reason.includes("links")));

        // Kaveri Foods is gone and its unique name can be added again cleanly.
        const who = yield* store.who(orgId, { id: "rhea", owner: true });
        assert.isUndefined(yield* store.record(orgId, who, applied.ids[0]!));
        yield* act("rhea", [{ do: "add", kind: "clients", with: { name: "Kaveri Foods" } }]);

        // Second undo is idempotent.
        const again = yield* transfer.undo(as("rhea"), { orgId, batch: applied.batch });
        assert.isTrue(again.alreadyUndone);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "matches links by name, asks about ambiguous links and look-alikes, and hides private records from teammates",
    () =>
      Effect.gen(function* () {
        const seeded = yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;

        // 1. Ambiguous link ("Lumen" matches Lumen Grove and Lumen West) + exact link ("Orbit Dental").
        const csvContacts = [
          "Name,Client,Role,Emails",
          "Ana Silva,Orbit Dental,Finance,ana@orbit.test",
          "Ben Rao,Lumen,Ops,ben@lumen.test",
        ].join("\n");
        const encoded = Buffer.from(csvContacts, "utf8").toString("base64");

        const check1 = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "contacts",
          source: { _tag: "file", name: "contacts.csv", data: encoded },
        });
        assert.isDefined(check1.upload);
        assert.isFalse(check1.ready);
        assert.strictEqual(check1.asks.links.length, 1);
        assert.strictEqual(check1.asks.links[0]!.row, 2);
        assert.strictEqual(check1.asks.links[0]!.candidates.length, 2);

        // Resolve ambiguous link using held upload token (no need to resend bytes).
        const check2 = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "contacts",
          source: { _tag: "upload", name: "contacts.csv", upload: check1.upload! },
          mapping: check1.mapping,
          links: { "2": { client: seeded.lumen } },
        });
        assert.isTrue(check2.ready, JSON.stringify(check2.problems));
        const applied = yield* transfer.apply(as("rhea"), {
          orgId,
          space: "clients",
          kind: "contacts",
          batch: check2.batch,
          fingerprint: check2.fingerprint,
          requestId: nextReq(),
          source: { _tag: "upload", name: "contacts.csv", upload: check1.upload! },
          mapping: check2.mapping,
          links: { "2": { client: seeded.lumen } },
        });
        assert.strictEqual(applied.added, 2);

        // 2. Look-alikes: close spelling ("Orbit Dentl") asks, unique exact match blocks, numbered ("Orbit 02") does not false-positive.
        const csvLook = [
          "Name,Kind",
          "Orbit Dentl,client",
          "Orbit Dental,client",
          "Studio 02,client",
        ].join("\n");
        const lookCheck = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: csvLook },
        });
        assert.isFalse(lookCheck.ready);
        assert.strictEqual(lookCheck.asks.lookAlikes.length, 2);
        const fuzzy = lookCheck.asks.lookAlikes.find((one) => one.row === 1)!;
        const exact = lookCheck.asks.lookAlikes.find((one) => one.row === 2)!;
        assert.isFalse(fuzzy.uniqueBlock);
        assert.isTrue(exact.uniqueBlock);

        // Decide: add row 1 (keep both), skip row 2 (exact duplicate).
        const decided = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: csvLook },
          mapping: lookCheck.mapping,
          lookAlikes: { "1": "add", "2": "skip" },
        });
        assert.isTrue(decided.ready, JSON.stringify(decided.problems));
        assert.strictEqual(decided.willAdd, 2);
        assert.strictEqual(decided.skippedCount, 1);

        // 3. Security: teammate `dev` cannot discover or link to private client `HIDDEN Sovereign`.
        const devPaste = ["Name,Client", "Sneak,HIDDEN Sovereign"].join("\n");
        const devCheck = yield* transfer.check(as("dev"), {
          orgId,
          space: "clients",
          kind: "touches",
          source: {
            _tag: "paste",
            text: "Client,How,When,Note\nHIDDEN Sovereign,call,2026-12-21T10:00,Hi",
          },
        });
        assert.isFalse(devCheck.ready);
        assert.notInclude(JSON.stringify(devCheck), seeded.secret);
        assert.strictEqual(devCheck.problems.length, 1);
        assert.include(devCheck.problems[0]!.say, "No client named");

        // Even if dev guesses the private client's record ID in `links`, it is rejected.
        const devSpoof = yield* transfer.check(as("dev"), {
          orgId,
          space: "clients",
          kind: "touches",
          source: {
            _tag: "paste",
            text: "Client,How,When,Note\nHIDDEN Sovereign,call,2026-12-21T10:00,Hi",
          },
          links: { "1": { client: seeded.secret } },
        });
        assert.isFalse(devSpoof.ready);
        assert.notInclude(JSON.stringify(devSpoof), seeded.secret);
        void devPaste;
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("imports and undoes posted kinds using engine reverse", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;

      const csvTouches = [
        "Client,How,When,Note",
        "Orbit Dental,call,2026-12-21T10:00,Intro call",
        "Lumen Grove,email,2026-12-20T14:30,Sent proposal",
      ].join("\n");

      const checked = yield* transfer.check(as("rhea"), {
        orgId,
        space: "clients",
        kind: "touches",
        source: { _tag: "paste", text: csvTouches },
      });
      assert.isTrue(checked.ready, JSON.stringify(checked.problems));

      const applied = yield* transfer.apply(as("rhea"), {
        orgId,
        space: "clients",
        kind: "touches",
        batch: checked.batch,
        fingerprint: checked.fingerprint,
        requestId: nextReq(),
        source: { _tag: "paste", text: csvTouches },
        mapping: checked.mapping,
      });
      assert.strictEqual(applied.added, 2);

      // Re-importing the same posted touch triggers `same` look-alike question.
      const dupeCheck = yield* transfer.check(as("rhea"), {
        orgId,
        space: "clients",
        kind: "touches",
        source: { _tag: "paste", text: csvTouches },
      });
      assert.isFalse(dupeCheck.ready);
      assert.strictEqual(dupeCheck.asks.lookAlikes.length, 2);

      // Undo reverses the posted batch cleanly.
      const undone = yield* transfer.undo(as("rhea"), { orgId, batch: applied.batch });
      assert.strictEqual(undone.removed, 2);
      assert.strictEqual(undone.kept.length, 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "exports a list or whole Space to CSV with viewer sight enforcement and formula escaping",
    () =>
      Effect.gen(function* () {
        const seeded = yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;

        // Add a client with a dangerous spreadsheet formula in its notes & name.
        yield* act("rhea", [
          {
            do: "add",
            kind: "clients",
            with: { name: '=HYPERLINK("http://evil")', notes: "+cmd|' /C calc'!A0" },
          },
        ]);

        // Owner exports the whole Clients Space (multiple kinds -> zipBase64 + individual CSVs).
        const ownerExport = yield* transfer.exportCsv(as("rhea"), {
          orgId,
          space: "clients",
        });
        assert.strictEqual(ownerExport.files.length, 3);
        assert.isDefined(ownerExport.zipBase64);
        const clientsCsv = ownerExport.files.find((f) => f.kind === "clients")!;
        assert.include(clientsCsv.csv, "HIDDEN Sovereign");
        assert.include(clientsCsv.csv, "'=HYPERLINK");
        assert.include(clientsCsv.csv, "'+cmd|");
        // Round-trip parses cleanly through readCsv.
        const parsed = readCsv(new TextEncoder().encode(clientsCsv.csv));
        assert.isFalse("reason" in parsed);

        // Teammate `dev` exports whole Clients Space: private client and hidden fields NEVER leak!
        const devClientsExport = yield* transfer.exportCsv(as("dev"), {
          orgId,
          space: "clients",
        });
        const devText = JSON.stringify(devClientsExport);
        assert.notInclude(devText, "HIDDEN");
        assert.notInclude(devText, "TOP_SECRET_NOTE");
        assert.notInclude(devText, seeded.secret);
        // `address` and `gstin` are not in sales role's `show` list, so they are absent as columns.
        const devClientsFile = devClientsExport.files.find((f) => f.kind === "clients")!;
        assert.notInclude(devClientsFile.csv.split("\r\n")[0]!, "GSTIN");

        // Teammate `dev` exports a filtered Tasks list: private task and private project client NEVER leak!
        const devListExport = yield* transfer.exportCsv(as("dev"), {
          orgId,
          space: "tasks",
          list: { screen: "home", block: "home.mine", search: "header" },
        });
        assert.strictEqual(devListExport.files.length, 1);
        assert.strictEqual(devListExport.files[0]!.rows, 1);
        assert.include(devListExport.files[0]!.csv, "Ship header");
        assert.notInclude(devListExport.files[0]!.csv, "HIDDEN");
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "handles multi-currency linked inheritance, ambiguous date formats, stage moves, permissions, and paused Spaces",
    () =>
      Effect.gen(function* () {
        const seeded = yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const engine = yield* SpaceEngine.SpaceEngine;
        const store = yield* SpaceRecords.SpaceRecords;

        // 1. Multi-currency invoice (USD) + payment inheriting USD from the invoice while `arrived` stays home currency (INR).
        const madeInv = yield* act("rhea", [
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: {
              currency: "USD",
              what: "Design sprint",
              client: seeded.orbit,
              typed_total: { minor: 100_000, currency: "USD" },
              due: "2026-12-30",
            },
          },
          { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-01" } },
        ]);
        const invId = madeInv.wrote.find((w) => w.as === "inv")!.id;
        const rheaWho = yield* store.who(orgId, { id: "rhea", owner: true });
        const invRec = yield* store.record(orgId, rheaWho, invId);
        const invNumber = String(invRec!.cells.number);

        const payCsv = [
          "Invoice,How,Amount,Reached the bank,Paid on",
          `${invNumber},cash,500,41500,03/12/2026`,
        ].join("\n");
        const payCheck1 = yield* transfer.check(as("rhea"), {
          orgId,
          space: "invoices",
          kind: "payments",
          source: { _tag: "paste", text: payCsv },
        });
        // 03/12/2026 is ambiguous between DMY and MDY, so it asks for dateFormat.
        assert.isFalse(payCheck1.ready);
        assert.isTrue(payCheck1.asks.dateFormat);

        const payCheck2 = yield* transfer.check(as("rhea"), {
          orgId,
          space: "invoices",
          kind: "payments",
          source: { _tag: "paste", text: payCsv },
          mapping: { ...payCheck1.mapping, dateFormat: "dmy" },
        });
        assert.isTrue(payCheck2.ready, JSON.stringify(payCheck2.problems));
        const payApplied = yield* transfer.apply(as("rhea"), {
          orgId,
          space: "invoices",
          kind: "payments",
          batch: payCheck2.batch,
          fingerprint: payCheck2.fingerprint,
          requestId: nextReq(),
          source: { _tag: "paste", text: payCsv },
          mapping: payCheck2.mapping,
        });
        assert.strictEqual(payApplied.added, 1);
        const savedPay = yield* store.record(orgId, rheaWho, payApplied.ids[0]!);
        assert.strictEqual(savedPay!.cells.paid_on, "2026-12-03");
        assert.deepStrictEqual(savedPay!.cells.amount, { USD: 50_000 });
        assert.strictEqual(savedPay!.cells.arrived, 4_150_000);

        // 2. Stage move on import: import a task directly into "In progress" (`doing`).
        const taskCsv = ["Task,Assigned to,Stage", "Prepare deck,Dev Patel,In progress"].join("\n");
        const taskCheck = yield* transfer.check(as("rhea"), {
          orgId,
          space: "tasks",
          kind: "tasks",
          source: { _tag: "paste", text: taskCsv },
        });
        assert.isTrue(taskCheck.ready, JSON.stringify(taskCheck.problems));
        const taskApplied = yield* transfer.apply(as("rhea"), {
          orgId,
          space: "tasks",
          kind: "tasks",
          batch: taskCheck.batch,
          fingerprint: taskCheck.fingerprint,
          requestId: nextReq(),
          source: { _tag: "paste", text: taskCsv },
          mapping: taskCheck.mapping,
        });
        const savedTask = yield* store.record(orgId, rheaWho, taskApplied.ids[0]!);
        assert.strictEqual(savedTask!.stage, "doing");

        // 3. Permissions & paused Space: teammate `dev` imports own client, sees only own run, cannot undo rhea's batch.
        const rheaClientCheck = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: "Name\nRhea Added Co" },
        });
        const rheaClientBatch = yield* transfer.apply(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          batch: rheaClientCheck.batch,
          fingerprint: rheaClientCheck.fingerprint,
          requestId: nextReq(),
          source: { _tag: "paste", text: "Name\nRhea Added Co" },
          mapping: rheaClientCheck.mapping,
        });

        const devClientCheck = yield* transfer.check(as("dev"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: "Name\nDev Added Co" },
        });
        assert.isTrue(devClientCheck.ready, JSON.stringify(devClientCheck.problems));
        const devClientBatch = yield* transfer.apply(as("dev"), {
          orgId,
          space: "clients",
          kind: "clients",
          batch: devClientCheck.batch,
          fingerprint: devClientCheck.fingerprint,
          requestId: nextReq(),
          source: { _tag: "paste", text: "Name\nDev Added Co" },
          mapping: devClientCheck.mapping,
        });

        const devRuns = yield* transfer.runs(as("dev"), { orgId, space: "clients" });
        assert.deepStrictEqual(
          devRuns.runs.map((r) => r.batch),
          [devClientBatch.batch],
        );

        // Dev cannot undo Rhea's batch.
        const forbiddenUndo = yield* Effect.exit(
          transfer.undo(as("dev"), { orgId, batch: rheaClientBatch.batch }),
        );
        assert.strictEqual(forbiddenUndo._tag, "Failure");

        // Dev can undo own batch.
        const devUndone = yield* transfer.undo(as("dev"), { orgId, batch: devClientBatch.batch });
        assert.strictEqual(devUndone.removed, 1);

        // Paused Space refuses import check.
        yield* engine.pause(as("rhea"), { orgId, space: "clients", paused: true });
        const pausedCheck = yield* Effect.exit(
          transfer.check(as("rhea"), {
            orgId,
            space: "clients",
            kind: "clients",
            source: { _tag: "paste", text: "Name\nWhile Paused Co" },
          }),
        );
        assert.strictEqual(pausedCheck._tag, "Failure");
      }).pipe(Effect.provide(testLayer)),
  );
});
