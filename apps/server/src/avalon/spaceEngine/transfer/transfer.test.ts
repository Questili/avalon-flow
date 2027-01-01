import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import {
  AVALON_ENGINE_TRANSFER_MAX_ROWS,
  type AvalonEngineTransferCheckInput,
} from "@t3tools/contracts/avalonEngineTransfer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { newCompanyProfileJson } from "../../work/companyProfile.ts";
import { readCsv } from "./csvFile.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { starterSources } from "../starters/starters.ts";
import { escapeCsvCell, parseNumberCell } from "./csv.ts";
import { exportTransfer } from "./exportCsv.ts";
import { readStatementTable } from "../feeds/statementTable.ts";
import { bestTab } from "./fit.ts";
import { IMPORT_CHANGED, readyImport, saveImport } from "./importSave.ts";
import { nameFinder } from "./matching.ts";
import * as SpaceViews from "../views/SpaceViews.ts";
import * as SpaceSearch from "../search/SpaceSearch.ts";
import * as SpaceTransfer from "./SpaceTransfer.ts";

const orgId = AvalonOrgId.make("org");
const TODAY = "2026-12-22";
/** Things kept in places, to try every rule an import and its undo must respect. */
const SHELF = {
  space: "shelf",
  version: 1,
  body: JSON.stringify({
    space: "shelf",
    name: "Shelf",
    kinds: {
      depots: {
        title: "name",
        currency: "own",
        fields: { name: { type: "text", need: true }, float: { type: "money" } },
      },
      bins: {
        title: "name",
        currency: "depot",
        fields: {
          name: { type: "text", need: true },
          depot: { type: "link", to: "depots", need: true },
          float: { type: "money" },
        },
      },
      boxes: {
        title: "code",
        currency: "bin",
        fields: {
          code: { type: "text", need: true },
          bin: { type: "link", to: "bins" },
          shut: { type: "choice", of: ["yes", "no"], start: "'no'" },
          worth: { type: "money" },
          keeper: { type: "person" },
        },
        stages: { open: {}, sealed: { locks: true } },
        moves: { seal: { from: ["open"], to: "sealed", tap: true } },
        unique: { fields: ["code"], where: "shut = 'no'", say: "That code is taken." },
      },
      tags: {
        title: "number",
        fields: {
          number: { type: "serial", pattern: "T-{000}" },
          what: { type: "text", need: true },
          keeper: { type: "person", start: "me" },
        },
      },
      marks: {
        posted: true,
        title: "label",
        fields: { label: { type: "text", need: true }, day: { type: "date" } },
        same: ["day"],
      },
      crates: {
        title: "name",
        fields: { name: { type: "text", need: true } },
        stages: { open: {}, closed: {} },
        moves: { close: { from: ["open"], to: "closed" }, open: { from: ["closed"], to: "open" } },
        rules: {
          filled: {
            say: "A closed crate holds something.",
            is: "stage = 'open' or count(slips) > 0",
          },
        },
      },
      leaves: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          who: { type: "person", need: true },
          sort: { type: "choice", of: ["casual", "sick", "earned"], need: true },
          given: { type: "number", unit: "days", need: true },
          opens: { type: "date", need: true },
          shuts: { type: "date", need: true },
        },
      },
      spots: {
        title: ["crate", "side"],
        fields: { crate: { type: "link", to: "crates" }, side: { type: "text" } },
      },
      stickers: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          spot: { type: "link", to: "spots", need: true },
        },
      },
      slips: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          crate: { type: "link", to: "crates", need: true },
        },
      },
    },
    roles: {
      packer: {
        boxes: { see: "blank(keeper) or keeper = me", show: "all", do: ["add"] },
        bins: { see: "all", show: "all", do: ["add"] },
        depots: { see: "all", show: "all", do: ["add"] },
      },
      tagger: { tags: { see: "keeper = me", show: "all", do: ["add"] } },
      stacker: {
        boxes: { see: "blank(keeper) or keeper = me", show: ["code", "keeper"], do: ["add"] },
      },
    },
  }),
};
const sources = [...starterSources(), SHELF];

const database = (storage: "file" | "memory") =>
  AvalonPersistence.layer.pipe(
    Layer.provideMerge(makeMigratedSqliteLayer({ storage })),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-transfer-" })),
    Layer.provideMerge(NodeServices.layer),
  );
const engineLayer = SpaceEngine.layer.pipe(Layer.provideMerge(SpaceRecords.layer));
const withDatabase = (storage: "file" | "memory") =>
  Layer.merge(SpaceTransfer.layer, SpaceSearch.layer).pipe(
    Layer.provideMerge(SpaceViews.layer),
    Layer.provideMerge(engineLayer),
    Layer.provideMerge(database(storage)),
  );
const testLayer = withDatabase("memory");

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
  return result;
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya', 'Zoya Khan', ${at}, NULL)`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const published = yield* store.publish(orgId, {
    sources,
    over: definition,
    checkId: "check",
    by: "rhea",
  });
  assert.isTrue(published.ok, JSON.stringify(published));
  // Dev can open non-private clients and add clients/contacts; cannot see private clients.
  yield* store.setRoles(orgId, { space: "clients", person: "dev", roles: ["sales"], by: "rhea" });
  yield* store.setRoles(orgId, {
    space: "tasks",
    person: "dev",
    roles: ["team"],
    by: "rhea",
  });
  yield* store.setRoles(orgId, { space: "projects", person: "dev", roles: ["team"], by: "rhea" });
  yield* store.setRoles(orgId, { space: "shelf", person: "dev", roles: ["packer"], by: "rhea" });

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

type Fill = Partial<AvalonEngineTransferCheckInput>;
const checkPaste = Effect.fnUntraced(function* (
  name: string,
  space: string,
  kind: string,
  text: string,
  fill: Fill = {},
) {
  const transfer = yield* SpaceTransfer.SpaceTransfer;
  return yield* transfer.check(as(name), {
    orgId,
    space,
    kind,
    source: { _tag: "paste", text },
    ...fill,
  });
});
const importPaste = Effect.fnUntraced(function* (
  name: string,
  space: string,
  kind: string,
  text: string,
  fill: Omit<Fill, "mapping"> = {},
) {
  const transfer = yield* SpaceTransfer.SpaceTransfer;
  const checked = yield* checkPaste(name, space, kind, text, fill);
  assert.isTrue(checked.ready, JSON.stringify([checked.problems, checked.asks]));
  return yield* transfer.apply(as(name), {
    orgId,
    space,
    kind,
    fingerprint: checked.fingerprint,
    requestId: nextReq(),
    source: { _tag: "paste", text },
    mapping: checked.mapping,
    ...fill,
  });
});

describe("SpaceTransfer", () => {
  it.effect("joins an amount its comma split, and says what it leaves out", () =>
    Effect.gen(function* () {
      yield* seed;
      const read = (rows: string, headers = "What for,Amount,Notes") =>
        checkPaste("rhea", "spending", "expenses", `${headers}\n${rows}`);
      for (const [rows, amounts] of [
        ["Lamp,1,200,", ["1,200"]],
        ["Lamp,1,200,Office", ["1,200"]],
        ["Lamp,1,200,\nBook,2,500,", ["1,200", "2,500"]],
        ["Lamp,1,200,\nBook,55,Desk", ["1,200", "55"]],
        ["Lamp,₹123,456.70,", ["₹123,456.70"]],
        ["Lamp,Rs 1,200,Office", ["Rs 1,200"]],
        ["Lamp,-2,500,", ["-2,500"]],
      ] as const) {
        const check = yield* read(rows);
        assert.isTrue(check.ready, rows);
        assert.deepStrictEqual(
          check.preview.map((one) => one.values.amount),
          [...amounts],
        );
        assert.include(check.notices.join(), `Line 2 has a comma inside an amount. It is read as`);
      }
      // One or the other, and never 1 without a word.
      for (const [rows, headers] of [
        ["Lamp,1,200,", "What for,Amount,Tax paid"],
        ["Lamp,1,200,\nBook,55,7", undefined],
        ["Lamp,1,200,DR\nPen,40,Desk,DR", undefined],
        ["Lamp,1,20,000", undefined],
        ["Lamp,1,20,000,Office", undefined],
        ["Lamp,1,234,567", undefined],
        ["Lampe,12,50,Office", undefined],
      ] as const) {
        const check = yield* read(`${rows}\nTea,30`, headers);
        assert.notInclude(
          check.preview.map((one) => one.line),
          2,
          rows,
        );
        assert.include(check.notices.join(), "Left out line 2, where an amount may be split.");
      }
      const alone = yield* Effect.flip(read("Lamp,1,20,000,Office"));
      assert.include(alone.message, "Line 2 has more cells than headings");
      // A comma in words, or a second split amount, never moves another figure into the amount.
      for (const [rows, line, why] of [
        ["Tea,30,Desk\nRent, 2026,45000,Office", 3, "which has more cells than headings"],
        ["Tea,30,Desk\nRent,2026,45000,Office", 3, "which has more cells than headings"],
        ["Cab,1,200\nLamp,1,300,Office\nTea,30,Desk", 2, "where an amount may be split"],
        ["Cab,1,200\nLamp,1,300,Office\nTea,30,Desk,", 2, "where an amount may be split"],
        ["Cab,1,200\nLamp,1,300,\nTea,30,Desk", 2, "where an amount may be split"],
        ["Cab,12,50\nTea,13,75,Desk\nPen,5,Desk", 2, "where an amount may be split"],
      ] as const) {
        const check = yield* read(rows);
        assert.notInclude(
          check.preview.map((one) => one.line),
          line,
          rows,
        );
        assert.include(check.notices.join(), `Left out line ${line}, ${why}`);
      }
      const worded = yield* Effect.flip(read("Rent, 2026,45000,Office\nFees, 2025,900,Desk"));
      assert.include(worded.message, "Line 2 has more cells than headings");

      const spare = yield* read("Lamp,40,Office,DR\nBook,55,Desk,DR");
      assert.isTrue(spare.ready);
      assert.strictEqual(spare.willAdd, 2);
      assert.include(spare.notices.join(), "Left out on line 2, with no heading: DR");
      for (const separator of [",", ";", "\t"]) {
        const text = "What for,Amount,Notes\nLamp,40,Office,\nBook,55".replaceAll(",", separator);
        const padded = yield* checkPaste("rhea", "spending", "expenses", text);
        assert.isTrue(padded.ready);
        assert.deepStrictEqual(padded.notices, []);
      }
      // As many cells as headings: the headings say whether it is one amount, else it is asked.
      for (const [row, headers, fits] of [
        ["Lamp,1,200", undefined, ["1,200", "1"]],
        ["Lamp,₹1,200", undefined, ["₹1,200", "₹1"]],
        ["Lamp,1,20,000", "What for,Amount,Notes,Shop", ["1,20,000", "1"]],
        ["Lamp,12,50", undefined, ["12,50", "12"]],
        ["Lamp,1,200", "What for,Amount,Ref no", undefined],
        ["Lamp,1,200\nPen,5,45000", "What for,Amount,Shelf", undefined],
        ["Lamp,1.00,200", undefined, undefined],
        ["Lamp;1;200", "What for;Amount;Notes", undefined],
      ] as const) {
        const check = yield* read(row, headers);
        assert.deepStrictEqual(check.problems[0]?.fits, fits, `${row} ${headers ?? ""}`);
        assert.strictEqual(check.ready, fits === undefined);
      }
      for (const amount of ["1,200", "1"]) {
        const said = yield* checkPaste(
          "rhea",
          "spending",
          "expenses",
          "What for,Amount,Notes\nLamp,1,200",
          { edits: { "1": { amount } } },
        );
        assert.isTrue(said.ready);
        const notes = amount === "1" ? "200" : "";
        assert.deepInclude(said.preview[0]!.values, { amount, notes });
      }
      for (const [rows, line] of [
        ['Lamp,40,"Office\nBook,55,Desk', 2],
        ['"Desk\nlamp",40,"Office', 3],
      ] as const) {
        const error = yield* Effect.flip(read(rows));
        assert.include(error.message, `line ${line}`);
      }
      yield* importPaste(
        "rhea",
        "spending",
        "expenses",
        'What for,Amount,Notes\nLamp,"1,200","Office\n""West""",\nBook,55,Desk,\nDesk,1,200,Office',
      );
    }).pipe(Effect.provide(withDatabase("file"))),
  );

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
        assert.strictEqual(undone.removed, 1);
        assert.strictEqual(undone.kept.length, 2);
        assert.isTrue(undone.kept.some((k) => k.id === paperId && k.reason.includes("changed")));
        assert.isTrue(undone.kept.some((k) => k.id === studioId && k.reason.includes("links")));

        // Kaveri Foods is gone and its unique name can be added again cleanly.
        const who = yield* store.who(orgId, { id: "rhea", owner: true });
        assert.isUndefined(yield* store.record(orgId, who, applied.ids[0]!));
        yield* act("rhea", [{ do: "add", kind: "clients", with: { name: "Kaveri Foods" } }]);

        // Undoing again takes nothing more while those two are still changed and linked.
        const again = yield* transfer.undo(as("rhea"), { orgId, batch: applied.batch });
        assert.deepStrictEqual([again.removed, again.left], [0, 2]);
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
          fingerprint: check2.fingerprint,
          requestId: nextReq(),
          source: { _tag: "upload", name: "contacts.csv", upload: check1.upload! },
          mapping: check2.mapping,
          links: { "2": { client: seeded.lumen } },
        });
        assert.strictEqual(applied.added, 2);

        // 2. Look-alikes: close spelling ("Orbit Dentl") asks, an exact match asks too, numbered ("Orbit 02") does not false-positive.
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
        assert.isFalse(exact.uniqueBlock);

        // Decide: add row 1 (keep both), skip row 2 (exact duplicate).
        const decided = yield* transfer.check(as("rhea"), {
          orgId,
          space: "clients",
          kind: "clients",
          source: { _tag: "paste", text: csvLook },
          mapping: lookCheck.mapping,
          keepBoth: [1],
          skipRows: [2],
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

  it.effect("undo takes what came in locked, and leaves what was locked or is needed since", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const store = yield* SpaceRecords.SpaceRecords;
      const boxes = yield* importPaste(
        "rhea",
        "shelf",
        "boxes",
        "Code\tStage\nA1\tSealed\nA2\tOpen",
      );
      yield* act("rhea", [{ do: "move", id: boxes.ids[1]!, by: "seal" }]);
      const boxesUndone = yield* transfer.undo(as("rhea"), { orgId, batch: boxes.batch });
      assert.strictEqual(boxesUndone.removed, 1);
      assert.deepStrictEqual(
        boxesUndone.kept.map((one) => [one.id, one.title]),
        [[boxes.ids[1]!, "A2"]],
      );
      assert.include(boxesUndone.kept[0]!.reason, "locked");

      const crate = (yield* act("rhea", [{ do: "add", kind: "crates", with: { name: "Crate" } }]))
        .wrote[0]!.id;
      const slips = yield* importPaste(
        "rhea",
        "shelf",
        "slips",
        "Name\tCrate\nOne\tCrate\nTwo\tCrate",
      );
      yield* act("rhea", [{ do: "move", id: crate, by: "close" }]);
      const slipsUndone = yield* transfer.undo(as("rhea"), { orgId, batch: slips.batch });
      assert.strictEqual(slipsUndone.removed, 0);
      assert.strictEqual(slipsUndone.kept.length, 2);
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      assert.isDefined(yield* store.record(orgId, rhea, slips.ids[0]!));

      // The crate opens, so the same undo can now finish what it left.
      yield* act("rhea", [{ do: "move", id: crate, by: "open" }]);
      const rest = yield* transfer.undo(as("rhea"), { orgId, batch: slips.batch });
      assert.strictEqual(rest.removed, 2);
      assert.strictEqual((yield* transfer.undo(as("rhea"), { orgId, batch: slips.batch })).left, 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "the same file imported, undone and imported again is a new import with its own undo",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const text = "Name\nTile Works\nReed House";
        const first = yield* importPaste("rhea", "shelf", "crates", text);
        yield* transfer.undo(as("rhea"), { orgId, batch: first.batch });
        const second = yield* importPaste("rhea", "shelf", "crates", text);
        assert.notStrictEqual(second.batch, first.batch);
        const { runs } = yield* transfer.runs(as("rhea"), { orgId, space: "shelf" });
        assert.deepStrictEqual(
          new Map(runs.map((run) => [run.batch, run.undone === null])),
          new Map([
            [first.batch, false],
            [second.batch, true],
          ]),
        );
        const undone = yield* transfer.undo(as("rhea"), { orgId, batch: second.batch });
        assert.strictEqual(undone.removed, 2);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("sending the same import again answers with the first one and adds nothing", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const text = "Name\nTile Works";
      const checked = yield* checkPaste("rhea", "shelf", "crates", text);
      const input = {
        orgId,
        space: "shelf",
        kind: "crates",
        fingerprint: checked.fingerprint,
        requestId: nextReq(),
        source: { _tag: "paste" as const, text },
        mapping: checked.mapping,
      };
      const first = yield* transfer.apply(as("rhea"), input);
      const again = yield* transfer.apply(as("rhea"), input);
      assert.isTrue(again.repeat);
      assert.deepStrictEqual(again.ids, first.ids);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("undo never names a record that has since been hidden from whoever imported it", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const boxes = yield* importPaste("dev", "shelf", "boxes", "Code\nB1\nB2");
      yield* act("rhea", [{ do: "edit", id: boxes.ids[0]!, with: { keeper: "rhea" } }]);
      const undone = yield* transfer.undo(as("dev"), { orgId, batch: boxes.batch });
      const told = { removed: 0, left: 0, stayed: "Some changes stay." };
      assert.deepInclude(undone, { ...told, kept: [] });
      assert.notInclude(JSON.stringify(undone), boxes.ids[0]!);
      const listed = (name: string) =>
        Effect.map(transfer.runs(as(name), { orgId, space: "shelf" }), ({ runs }) => {
          const { at: _, by: _by, byName: _name, ...rest } = runs[0]!.undone!;
          return rest;
        });
      assert.deepStrictEqual(yield* listed("dev"), told);
      assert.deepStrictEqual(yield* listed("rhea"), { removed: 1, left: 1 });
      // What an owner's undo kept is read back by the same rule.
      const again = yield* transfer.undo(as("rhea"), { orgId, batch: boxes.batch });
      assert.strictEqual(again.kept[0]?.id, boxes.ids[0]);
      assert.deepInclude(again, { removed: 0, left: 1 });
      assert.notProperty(again, "stayed");
      // An owner's Undo of it leaves dev no number either.
      const more = yield* importPaste("dev", "shelf", "boxes", "Code\nB3\nB4");
      yield* act("rhea", [{ do: "edit", id: more.ids[0]!, with: { keeper: "rhea" } }]);
      yield* transfer.undo(as("rhea"), { orgId, batch: more.batch });
      assert.deepStrictEqual(yield* listed("rhea"), { removed: 1, left: 1 });
      assert.deepStrictEqual(yield* listed("dev"), told);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("undo tells nothing of a step, a removal or a Space the importer can't see", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const store = yield* SpaceRecords.SpaceRecords;
      const roles = (some: ReadonlyArray<string>) =>
        store.setRoles(orgId, { space: "shelf", person: "zoya", roles: some, by: "rhea" });
      yield* roles(["stacker"]);
      const { batch, ids } = yield* importPaste("zoya", "shelf", "boxes", "Code\nZ1\nZ2\nZ3");
      const [edited, sealed, hidden] = ids as [string, string, string];
      yield* act("rhea", [
        { do: "edit", id: edited, with: { shut: "yes" } },
        { do: "move", id: sealed, by: "seal" },
        { do: "edit", id: hidden, with: { keeper: "rhea" } },
      ]);
      const undo = transfer.undo(as("zoya"), { orgId, batch });
      const before = yield* undo;
      assert.deepInclude(before, { removed: 0, left: 2, stayed: "Some changes stay." });
      assert.strictEqual(before.kept[0]!.reason, before.kept[1]!.reason);
      yield* act("rhea", [{ do: "reverse", id: hidden }]);
      assert.deepStrictEqual(yield* undo, before);
      yield* roles([]);
      assert.propertyVal(yield* Effect.flip(undo), "reason", "not_found");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an undo is news to everyone with the page open, and shows in no search", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const store = yield* SpaceRecords.SpaceRecords;
      const made = yield* importPaste("rhea", "shelf", "crates", "Name\nTile Works");
      const seen = yield* store
        .changes(orgId, made.seq)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild({ startImmediately: true }));
      yield* transfer.undo(as("rhea"), { orgId, batch: made.batch });
      const [news] = yield* Fiber.join(seen);
      assert.deepStrictEqual(news?.kinds, ["crates"]);
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const found = yield* store.list(orgId, rhea, { kind: "crates", search: "Tile" });
      assert.strictEqual(found?.count, 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "the Space's own rules decide what is a duplicate, and every look-alike can be kept",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* act("rhea", [{ do: "add", kind: "boxes", with: { code: "C1", shut: "yes" } }]);
        // `unique` counts only open boxes, so three shut ones may share a code.
        yield* importPaste("rhea", "shelf", "boxes", "Code\tShut\nC1\tyes\nC1\tyes", {
          keepBoth: [1, 2],
        });
        const clash = yield* checkPaste("rhea", "shelf", "boxes", "Code\tShut\nD1\tno\nD1\tno");
        assert.isFalse(clash.ready);
        assert.include(JSON.stringify(clash.problems), "That code is taken.");

        const day = { day: "2026-12-01" };
        yield* act(
          "rhea",
          [1, 2, 3, 4, 5, 6, 7].map((n) => ({
            do: "add" as const,
            kind: "marks",
            with: { label: `Mark ${n}`, ...day },
            notSameAs: Array.from({ length: n }, (_, at) => `marks:${at + 1}`),
          })),
        );
        const text = "Label\tDay\nFresh\t2026-12-01";
        const asked = yield* checkPaste("rhea", "shelf", "marks", text);
        assert.strictEqual(asked.asks.lookAlikes.length, 1);
        const kept = yield* checkPaste("rhea", "shelf", "marks", text, { keepBoth: [1] });
        assert.isTrue(kept.ready, JSON.stringify(kept.asks));
      }).pipe(Effect.provide(testLayer)),
  );

  it("finds a record by one whole part of its name among more than it may compare", () => {
    const names = ["26-1 · Hotel boiler", "26-2 · Hotel boiler", "26-3"].map((name) => ({
      id: name,
      key: name,
      name,
    }));
    const finder = nameFinder(names, { left: 0, missed: false });
    const found = ["26-1", "26-2", "hotel boiler", "26-9"].map((typed) => {
      const match = finder.match(typed);
      return match._tag === "found" ? match.item.id : match._tag;
    });
    assert.deepStrictEqual(found, [names[0]!.id, names[1]!.id, "ambiguous", "none"]);
  });

  it.effect("finds a record by the name of what it is called after, and its second name", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const spot = (side: string) => ({
        do: "add" as const,
        kind: "spots",
        with: { crate: "$crate", side },
      });
      yield* act("rhea", [
        { do: "add", kind: "crates", as: "crate", with: { name: "Blue crate" } },
        spot("left"),
        spot("right"),
      ]);
      const sheet = "Name\tSpot\nFragile\tBlue crate · right";
      const made = yield* importPaste("rhea", "shelf", "stickers", sheet);
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const sticker = yield* store.record(orgId, rhea, made.ids[0]!);
      assert.strictEqual(sticker?.cells.spot, "spots:2");
      // Two rows are one spot only where both its names agree.
      const rows = ["top\tTape", "top\tGlue", "base\tFelt"].map((one) => `Blue crate\t${one}`);
      const spots = yield* checkPaste(
        "rhea",
        "shelf",
        "spots",
        ["Crate\tSide\tSticker", ...rows].join("\n"),
        { mapping: { columns: ["crate", "side", "stickers.name"] } },
      );
      assert.deepStrictEqual(
        [spots.asks.lookAlikes, spots.willAdd, spots.beside?.[0]?.count],
        [[], 2, 3],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an amount takes its currency from the far end of a chain of links", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      yield* act("rhea", [
        { do: "add", kind: "depots", as: "osaka", with: { name: "Osaka", currency: "JPY" } },
        { do: "add", kind: "bins", with: { name: "Top bin", depot: "$osaka" } },
      ]);
      const made = yield* importPaste(
        "rhea",
        "shelf",
        "boxes",
        "Code\tBin\tWorth\nE1\tTop bin\t1250",
      );
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const box = yield* store.record(orgId, rhea, made.ids[0]!);
      assert.deepStrictEqual(box?.cells.worth, { JPY: 1250 });
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a column is known by what it holds, and one that is nowhere is asked for once", () =>
    Effect.gen(function* () {
      yield* seed;
      const sheet = [
        "Name\tEmployee\tLeave type\tYearly\tStart\tEnd",
        "Zoya casual\tZoya\tCasual\t12\t2026-01-01\t2026-12-31",
        "Dev sick\tDev\tSICK\t6 days\t2026-01-01\t2026-12-31",
        "Dev earned\tDev Patel\tearned leave\t10\t2026-04-01\t2027-03-31",
      ].join("\n");
      const matched = yield* checkPaste("rhea", "shelf", "leaves", sheet);
      assert.deepStrictEqual(matched.mapping.columns, [
        "name",
        "who",
        "sort",
        "given",
        "opens",
        "shuts",
      ]);
      assert.isTrue(matched.ready, JSON.stringify([matched.problems, matched.asks]));
      // What will be kept shows, not what was typed.
      assert.deepStrictEqual(matched.preview[1]!.values, {
        name: "Dev sick",
        who: "Dev Patel",
        sort: "Sick",
        given: "6",
        opens: "1 Jan 2026",
        shuts: "31 Dec 2026",
      });

      // Two amounts could each be the one asked for, so neither is taken.
      const twice = "Name\tEmployee\tSort\tA\tB\nOne\tZoya\tSick\t4\t5\nTwo\tDev\tSick\t4\t5";
      const unsure = yield* checkPaste("rhea", "shelf", "leaves", twice);
      assert.deepStrictEqual(unsure.mapping.columns, ["name", "who", "sort", "skip", "skip"]);
      assert.deepStrictEqual(unsure.asks.fields, ["given", "opens", "shuts"]);
      assert.deepStrictEqual(unsure.problems, []);
      assert.isFalse(unsure.ready);

      const said = yield* checkPaste("rhea", "shelf", "leaves", twice, {
        mapping: {
          ...unsure.mapping,
          columns: ["name", "who", "sort", "given", "skip"],
          same: { opens: "2026-01-01", shuts: "2026-12-31" },
        },
      });
      assert.isUndefined(said.asks.fields);
      assert.isTrue(said.ready, JSON.stringify([said.problems, said.asks]));
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("the same wrong name on many rows is one question with one answer", () =>
    Effect.gen(function* () {
      yield* seed;
      const sheet =
        "Name\tOwner\nAster\tMeena\nBluebell\tdev\nCobalt\tMeena\nDune\tMeena\nElm\tPriya";
      const asked = yield* checkPaste("rhea", "clients", "clients", sheet);
      assert.deepStrictEqual(
        asked.problems.map((one) => [one.value, one.rows]),
        [
          ["Meena", [1, 3, 4]],
          ["Priya", [5]],
        ],
      );
      assert.deepStrictEqual(asked.problemRows, [1, 3, 4, 5]);
      const [meena, priya] = asked.problems;
      assert.include(meena!.fits ?? [], "Dev Patel");
      const answer = (rows: ReadonlyArray<number>, looks_after: string) =>
        Object.fromEntries(rows.map((row) => [row, { looks_after }]));
      const settled = yield* checkPaste("rhea", "clients", "clients", sheet, {
        edits: { ...answer(meena!.rows, "Dev Patel"), ...answer(priya!.rows, "") },
      });
      assert.isTrue(settled.ready, JSON.stringify(settled.problems));
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a client list as people keep it finds its fields without being told", () =>
    Effect.gen(function* () {
      yield* seed;
      const guessed = (sheet: string) =>
        Effect.map(checkPaste("rhea", "clients", "clients", sheet), (one) => [
          one.mapping.columns,
          one.asks.fields,
        ]);
      const rows = "\nAster Foods\tClient\tZoya\tPays late\nBluebell School\tclient\tdev\t";
      // "Owner" sounds like "Owners only", which holds a yes or a no.
      for (const name of ["Company Name", "Client", "Client name", "Party"])
        assert.deepStrictEqual(
          yield* guessed(`${name}\tType\tOwner\tRemarks${rows}`),
          [["name", "type", "looks_after", "notes"], undefined],
          name,
        );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "a client list brings each client's contact with it, and takes back both or neither",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const store = yield* SpaceRecords.SpaceRecords;
        const plain = [
          "Client\tEmail\tPhone\tCity",
          "Aster Foods\tana@aster.test / pay@aster.test\t98765 43210\tPune",
          "Bluebell School\t\t9.876501234E+09\tDelhi",
          "Cobalt Works\t-\t\tPune",
        ].join("\n");
        const checked = yield* checkPaste("rhea", "clients", "clients", plain);
        assert.deepStrictEqual(checked.mapping.columns, [
          "name",
          "contacts.emails",
          "contacts.phones",
          "skip",
        ]);
        assert.isTrue(checked.ready, JSON.stringify([checked.problems, checked.asks]));
        assert.strictEqual(
          checked.fields.find((one) => one.name === "contacts.emails")?.label,
          "Contact person's emails",
        );
        // Nothing is made for the client whose cells are empty.
        assert.strictEqual(checked.willAdd, 3);
        assert.deepStrictEqual(checked.beside, [
          { kind: "contacts", label: "Contact people", count: 2 },
        ]);
        const made = yield* importPaste("rhea", "clients", "clients", plain);
        assert.deepStrictEqual([made.added, made.beside?.[0]?.count], [3, 2]);
        const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
        const contacts = (yield* store.list(orgId, rhea, { kind: "contacts" }))!.rows;
        assert.sameDeepMembers(
          contacts.map(({ cells }) => [cells.name, cells.emails, cells.phones]),
          [
            ["Aster Foods", ["ana@aster.test", "pay@aster.test"], ["98765 43210"]],
            ["Bluebell School", null, ["9876501234"]],
          ],
        );
        const { runs } = yield* transfer.runs(as("rhea"), { orgId, space: "clients" });
        assert.deepStrictEqual([runs[0]!.added, runs[0]!.beside?.[0]?.count], [3, 2]);
        // A client someone has worked on since stays, and so does the contact that came with it.
        const aster = contacts.find(({ cells }) => cells.name === "Aster Foods")!;
        yield* act("rhea", [
          { do: "edit", id: String(aster.cells.client), with: { notes: "Called" } },
        ]);
        const undone = yield* transfer.undo(as("rhea"), { orgId, batch: made.batch });
        assert.deepStrictEqual([undone.removed, undone.left], [3, 2]);
        assert.deepStrictEqual(
          (yield* store.list(orgId, rhea, { kind: "contacts" }))!.rows.map(({ id }) => id),
          [aster.id],
        );
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an email or web address in a client list is never the client's street", () =>
    Effect.gen(function* () {
      yield* seed;
      const columns = (header: string, row: string) =>
        Effect.map(
          checkPaste("rhea", "clients", "clients", `${header}\n${row}`),
          ({ mapping }) => mapping.columns,
        );
      assert.deepStrictEqual(
        yield* columns(
          "Email Address\tContact Person\tCompany Name\tOffice Address",
          "ana@aster.test\tAna\tAster Foods\t1 Lake Road",
        ),
        ["contacts.emails", "contacts.name", "name", "address"],
      );
      assert.deepStrictEqual(
        yield* columns("Company Name\tWebsite Address", "Aster Foods\thttps://aster.test"),
        ["name", "skip"],
      );
      // Two people called Ana stay two clients when no column names a firm.
      assert.strictEqual(
        (yield* columns(
          "Email Address\tFirst Name\tLast Name",
          "ana@aster.test\tAna\tRao\nana@birch.test\tAna\tShah",
        ))[0],
        "name",
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "rows about one client are joined, and asked about where they say different things",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        const sheet = [
          "Company\tName\tEmail\tAddress",
          "Aster Foods\tAna\tana@aster.test\t1 Lake Road",
          "Aster Foods\tBen\tben@aster.test\t",
          "\tCy\tcy@aster.test\t",
          "Bluebell\tDee\tdee@bluebell.test\t2 Hill Road",
          "Bluebell\tEli\teli@bluebell.test\t9 Far Street",
          "Bluebell\tDee\tdee@bluebell.test\t2 Hill Road",
        ].join("\n");
        const asked = yield* checkPaste("rhea", "clients", "clients", sheet);
        assert.deepStrictEqual(asked.mapping.columns, [
          "name",
          "contacts.name",
          "contacts.emails",
          "address",
        ]);
        assert.include(asked.notices.join(), "Rows 2, 3 are about the same client as a row above");
        assert.deepStrictEqual(asked.problems, []);
        assert.deepStrictEqual(
          asked.asks.lookAlikes.map((one) => [one.row, one.joins]),
          [
            [5, 4],
            [6, undefined],
          ],
        );
        assert.include(
          asked.asks.lookAlikes[0]!.reason,
          '"2 Hill Road" there and "9 Far Street" here',
        );
        const answers = { joinRows: [5], skipRows: [6] };
        const settled = yield* checkPaste("rhea", "clients", "clients", sheet, answers);
        assert.isTrue(settled.ready, JSON.stringify([settled.problems, settled.asks]));
        assert.deepStrictEqual([settled.willAdd, settled.beside?.[0]?.count], [2, 5]);
        // Kept apart, it is a client of its own.
        const apart = yield* checkPaste("rhea", "clients", "clients", sheet, {
          keepBoth: [5],
          skipRows: [6],
        });
        assert.strictEqual(apart.willAdd, 3, JSON.stringify(apart.asks));
        // What follows a row that is left out is about that row, not the one above it.
        const without = yield* checkPaste("rhea", "clients", "clients", sheet, {
          skipRows: [2, 5, 6],
        });
        assert.strictEqual(without.skippedCount, 4);
        yield* importPaste("rhea", "clients", "clients", sheet, answers);
        const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
        const clients = (yield* store.list(orgId, rhea, { kind: "clients" }))!.rows;
        const nameOf = new Map(clients.map((one) => [one.id, [one.cells.name, one.cells.address]]));
        const contacts = (yield* store.list(orgId, rhea, { kind: "contacts" }))!.rows;
        assert.sameDeepMembers(
          contacts.map(({ cells }) => [cells.name, nameOf.get(String(cells.client))]),
          [
            ["Ana", ["Aster Foods", "1 Lake Road"]],
            ["Ben", ["Aster Foods", "1 Lake Road"]],
            ["Cy", ["Aster Foods", "1 Lake Road"]],
            ["Dee", ["Bluebell", "2 Hill Road"]],
            ["Eli", ["Bluebell", "2 Hill Road"]],
          ],
        );
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an invoice said once for each line is one invoice with its lines", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const sheet = [
        "Invoice No\tClient\tFor\tDue\tParticulars\tQty\tRate",
        "7\tOrbit Dental\tDesign\t30 Dec 2026\tLogo\t1\t$ 1,200.50",
        "7\tOrbit Dental\tDesign\t30 Dec 2026\tCards\t2\t$ 40",
        "8\tOrbit Dental\tDesign\t30 Dec 2026\tSigns\t3\t1.5L",
        "\t\t\t\tTotal\t6\t",
      ].join("\n");
      const guessed = yield* checkPaste("rhea", "invoices", "invoices", sheet);
      assert.strictEqual(guessed.mapping.columns[0], "number");
      // An old number needs the day it was issued. Left out, it still says which lines go together.
      assert.deepStrictEqual(guessed.asks.fields, ["issued"]);
      const columns = ["skip", ...guessed.mapping.columns.slice(1)];
      const checked = yield* checkPaste("rhea", "invoices", "invoices", sheet, {
        mapping: { ...guessed.mapping, columns },
      });
      assert.deepStrictEqual(checked.mapping.columns, [
        "skip",
        "client",
        "what",
        "due",
        "lines.what",
        "lines.qty",
        "lines.rate",
      ]);
      assert.include(checked.notices.join(), "Left out a total: Total 6");
      // A bare $ names no currency, so the one it was read as is shown.
      assert.isTrue(checked.asks.currency);
      const mapping = { ...checked.mapping, currency: "USD" };
      const usd = yield* checkPaste("rhea", "invoices", "invoices", sheet, { mapping });
      assert.isTrue(usd.ready, JSON.stringify([usd.problems, usd.asks]));
      assert.deepStrictEqual([usd.willAdd, usd.beside?.[0]?.count], [2, 3]);
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const made = yield* transfer.apply(as("rhea"), {
        orgId,
        space: "invoices",
        kind: "invoices",
        fingerprint: usd.fingerprint,
        requestId: nextReq(),
        source: { _tag: "paste", text: sheet },
        mapping: usd.mapping,
      });
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const lines = (yield* store.list(orgId, rhea, { kind: "lines" }))!.rows;
      assert.sameDeepMembers(
        lines.map(({ cells }) => [cells.what, cells.qty, cells.rate]),
        [
          ["Logo", 1, { USD: 120_050 }],
          ["Cards", 2, { USD: 4_000 }],
          ["Signs", 3, { USD: 15_000_000 }],
        ],
      );
      const undone = yield* transfer.undo(as("rhea"), { orgId, batch: made.batch });
      assert.deepStrictEqual([undone.removed, undone.left], [5, 0]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "a file is offered the kind it suits, and a workbook the sheet that suits the kind",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const engine = yield* SpaceEngine.SpaceEngine;
        const best = (who: string, name: string, text: string) =>
          Effect.map(
            transfer.fit(as(who), { orgId, name, data: Buffer.from(text).toString("base64") }),
            (one) => one.best.map(({ kind }) => kind),
          );
        const clients = "Client,Email,Phone,City\nAster Foods,ana@aster.test,98765 43210,Pune";
        const tasks = "Task,Assigned to,Deadline\nShip header,Dev,12 Dec 2026\nCall Orbit,Rhea,";
        const spent = "Date,Particulars,Category,Amount\n2026-12-01,Taxi,Travel,1250";
        assert.deepStrictEqual(yield* best("rhea", "list.csv", clients), ["clients"]);
        assert.deepStrictEqual(yield* best("rhea", "sheet.csv", tasks), ["tasks"]);
        assert.deepStrictEqual(yield* best("rhea", "sheet.csv", spent), ["expenses"]);
        for (const unsure of ["a,b,c\nq,w,e\nr,t,y", "Name\nPune\nDelhi", "Step,What\n1,Open it"])
          assert.deepStrictEqual(yield* best("rhea", "sheet.csv", unsure), [], unsure);
        // What someone can't add to is never offered.
        assert.deepStrictEqual(yield* best("dev", "sheet.csv", spent), []);

        const asker = yield* engine.asker(as("rhea"), orgId);
        const tabs = [
          { name: "READ ME", rows: [["How to use this"], ["One row a client"], ["Send it back"]] },
          {
            name: "Lists",
            rows: [
              ["Source", "City"],
              ["Referral", "Pune"],
              ["Website", "Delhi"],
            ],
          },
          { name: "Sheet3", rows: clients.split("\n").map((line) => line.split(",")) },
          { name: "Sheet4", rows: tasks.split("\n").map((line) => line.split(",")) },
        ];
        const tab = (space: string, kind: string) => bestTab(asker, { space, kind }, tabs);
        assert.strictEqual(yield* tab("clients", "clients"), "Sheet3");
        assert.strictEqual(yield* tab("tasks", "tasks"), "Sheet4");
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "a column of ticks is no field's by itself, and names of records are their link's",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const ticks = yield* checkPaste("rhea", "clients", "clients", "Name\tVisited\nAster\t✓");
        assert.deepStrictEqual(ticks.mapping.columns, ["name", "skip"]);
        // A Yes/No column filled with "No" must not be value-guessed as Place of supply ("NO" -> Norway).
        const quiet = yield* checkPaste(
          "rhea",
          "clients",
          "clients",
          "Name,Gone quiet\r\nKestrel Coffee,No\r\nMoana Surf,No",
        );
        assert.deepStrictEqual(quiet.mapping.columns, ["name", "skip"]);
        const byHeader = yield* checkPaste(
          "rhea",
          "clients",
          "clients",
          "Name,State\r\nKestrel Coffee,Maharashtra",
        );
        assert.deepStrictEqual(byHeader.mapping.columns, ["name", "place_of_supply"]);
        const ticked = yield* checkPaste("rhea", "clients", "clients", "Name\tProspect\nAster\t✓");
        assert.isTrue(ticked.ready, JSON.stringify(ticked.problems));
        const party = "Subject\tParty\nSigns\tOrbit Dental\nCards\tLumen Grove";
        const linked = yield* checkPaste("rhea", "invoices", "invoices", party);
        assert.deepStrictEqual(linked.mapping.columns, ["what", "client"]);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "an import goes on after the person leaves, is found again, and is never added twice",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const text = `Name\n${Array.from({ length: 40 }, (_, n) => `Crate ${n}`).join("\n")}`;
        const source = { _tag: "paste" as const, text, name: "crates.csv" };
        const into = { orgId, space: "shelf", kind: "crates" };
        const { mapping, fingerprint } = yield* transfer.check(as("rhea"), { ...into, source });
        const requestId = "left-early";
        const ask = transfer.apply(as("rhea"), {
          ...into,
          source,
          mapping,
          fingerprint,
          requestId,
        });
        const page = yield* Effect.forkChild(ask, { startImmediately: true });
        const runs = (name: string) => transfer.runs(as(name), into);
        const going = yield* runs("rhea");
        assert.deepStrictEqual(going.running, ["crates.csv"]);
        yield* Fiber.interrupt(page);
        // Asked for again from a new page, it is the same import.
        assert.strictEqual((yield* ask).added, 40);
        const after = yield* runs("rhea");
        assert.deepStrictEqual(
          [after.running, after.runs.map((run) => run.added)],
          [undefined, [40]],
        );
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "says an import never finished, and lets its file be tried again while it is held",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const into = { orgId, space: "shelf", kind: "crates" };
        const ask = Effect.fnUntraced(function* (
          name: string,
          by: SpaceTransfer.SpaceTransfer["Service"],
          fingerprint?: string,
        ) {
          const source = { _tag: "paste" as const, text: `Name\nCrate of ${name}`, name };
          const checked = yield* transfer.check(as("rhea"), { ...into, source });
          return by.apply(as("rhea"), {
            ...into,
            source,
            mapping: checked.mapping,
            fingerprint: fingerprint ?? checked.fingerprint,
            requestId: nextReq(),
          });
        });
        // A host that stops in the middle of one: what it held is gone with it.
        const asked = yield* Effect.scoped(
          Effect.gen(function* () {
            const stopped = Context.get(
              yield* Layer.build(Layer.fresh(SpaceTransfer.layer)),
              SpaceTransfer.SpaceTransfer,
            );
            yield* Effect.forkChild(yield* ask("stopped.csv", stopped), { startImmediately: true });
            return (yield* stopped.runs(as("rhea"), into)).running;
          }),
        );
        assert.deepStrictEqual(asked, ["stopped.csv"]);
        yield* Effect.flip(yield* ask("failed.csv", transfer, "another"));

        const { lost = [], runs } = yield* transfer.runs(as("rhea"), into);
        assert.deepStrictEqual(runs, []);
        assert.sameMembers(
          lost.map((one) => `${one.file} ${one.again === undefined ? "gone" : "held"}`),
          ["stopped.csv gone", "failed.csv held"],
        );
        assert.isUndefined((yield* transfer.runs(as("dev"), into)).lost);

        const again = lost.find((one) => one.again !== undefined)!.again!;
        const { fingerprint, mapping } = yield* transfer.check(as("rhea"), again);
        const done = { ...again, mapping, fingerprint, requestId: nextReq() };
        assert.strictEqual((yield* transfer.apply(as("rhea"), done)).added, 1);
        const left = yield* transfer.runs(as("rhea"), into);
        assert.deepStrictEqual(
          left.lost?.map((one) => one.file),
          ["stopped.csv"],
        );
        yield* TestClock.adjust("8 days");
        assert.isUndefined((yield* transfer.runs(as("rhea"), into)).lost);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("adds a file once when two imports of it are under way together", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const engine = yield* SpaceEngine.SpaceEngine;
      const source = { _tag: "paste" as const, text: "Name\nNorth crate\nSouth crate" };
      const into = { orgId, space: "shelf", kind: "crates" };
      const { mapping, fingerprint } = yield* transfer.check(as("rhea"), { ...into, source });
      const asker = yield* engine.asker(as("rhea"), orgId);
      // Both were looked through before either was saved.
      const [one, two] = yield* Effect.forEach(["one", "two"], (requestId) =>
        readyImport(asker, { ...into, source, mapping, fingerprint, requestId }),
      );
      if ("applied" in one! || "applied" in two!) throw new Error("already added");
      assert.strictEqual((yield* saveImport(asker, one!)).added, 2);
      const again = yield* Effect.flip(saveImport(asker, two!));
      assert.include(String(again), IMPORT_CHANGED);
      const { runs } = yield* transfer.runs(as("rhea"), into);
      assert.deepStrictEqual(
        runs.map((run) => run.added),
        [2],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("refuses a list CSV when a published filter restarts on a different first row", () =>
    Effect.gen(function* () {
      const { orbit } = yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const views = yield* SpaceViews.SpaceViews;
      const asker = yield* engine.asker(as("rhea"), orgId);
      const { store } = asker;
      const { definition } = yield* store.company(orgId);
      const read: typeof views.query = (one, input) =>
        views.query(one, { ...input, size: 1 }).pipe(
          Effect.tap(({ block }) =>
            Effect.gen(function* () {
              if (input.cursor !== undefined) return;
              assert.isDefined(block.next);
              const name = block.rows[0]!.id === orbit ? "Lumen Grove" : "Orbit Dental";
              const published = yield* store
                .publish(orgId, {
                  sources: sources.map((source) =>
                    source.space !== "clients"
                      ? source
                      : {
                          ...source,
                          version: source.version + 1,
                          body: source.body.replace(
                            "stage = 'active' and standing = 'client'",
                            `name = '${name}'`,
                          ),
                        },
                  ),
                  over: definition,
                  checkId: "filter",
                  by: "rhea",
                })
                .pipe(Effect.orDie);
              assert.isTrue(published.ok, JSON.stringify(published));
            }),
          ),
        );
      const error = yield* Effect.flip(
        exportTransfer(
          asker,
          { orgId, space: "clients", list: { screen: "home", block: "home.all" } },
          read,
        ),
      );
      assert.include(String(error), "Export it again.");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "a whole-kind CSV continues after an unrelated publish but refuses a changed kind",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const engine = yield* SpaceEngine.SpaceEngine;
        const views = yield* SpaceViews.SpaceViews;
        const asker = yield* engine.asker(as("rhea"), orgId);
        const { store } = asker;
        const duringPublish = (space: string) =>
          Effect.gen(function* () {
            const { definition, sources: current } = yield* store.company(orgId);
            const list: typeof store.list = (org, who, ask) =>
              store.list(org, who, { ...ask, size: 1 }).pipe(
                Effect.tap((page) =>
                  Effect.gen(function* () {
                    if (ask.cursor !== undefined) return;
                    assert.isDefined(page?.next);
                    const published = yield* store.publish(orgId, {
                      sources: current.map((one) =>
                        one.space === space ? { ...one, version: one.version + 1 } : one,
                      ),
                      over: definition,
                      checkId: `republish-${space}`,
                      by: "rhea",
                    });
                    assert.isTrue(published.ok);
                  }),
                ),
              );
            return yield* exportTransfer(
              { ...asker, store: { ...store, list } },
              { orgId, space: "clients", kind: "clients" },
              views.query,
            );
          });
        const whole = yield* duringPublish("shelf");
        const rows = whole.files[0]!.csv.split("\r\n").slice(1);
        assert.lengthOf(rows, 4);
        assert.strictEqual(new Set(rows).size, 4);
        const error = yield* Effect.flip(duringPublish("clients"));
        assert.include(String(error), "A Space changed during the export. Export it again.");
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a file or a list too large is said so or brought whole, never cut", () =>
    Effect.gen(function* () {
      yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const views = yield* SpaceViews.SpaceViews;
      const text = `Name\n${"Crate\n".repeat(AVALON_ENGINE_TRANSFER_MAX_ROWS + 1)}`;
      const refused = yield* Effect.flip(checkPaste("rhea", "shelf", "crates", text));
      assert.strictEqual(
        refused.message,
        "This has 20,001 rows. One import takes up to 20,000, so split it and import each part.",
      );

      const asker = yield* engine.asker(as("rhea"), orgId);
      const pages = 260;
      const long = (name: string) => ({
        ...asker,
        store: {
          ...asker.store,
          list: (_org: string, _who: unknown, ask: { readonly cursor?: string }) => {
            const at = Number(ask.cursor ?? 0);
            const rows = Array.from({ length: 200 }, (_, n) => ({
              id: `crates:${at * 200 + n + 1}`,
              kind: "crates",
              rev: 1,
              stage: "open",
              currency: null,
              cells: { name },
            }));
            return Effect.succeed({
              rows,
              count: pages * 200,
              ...(at + 1 < pages ? { next: String(at + 1) } : {}),
            });
          },
        },
      });
      const whole = yield* exportTransfer(
        long("Crate"),
        { orgId, space: "shelf", kind: "crates" },
        views.query,
      );
      assert.strictEqual(whole.files[0]?.rows, pages * 200);
      assert.strictEqual(whole.files[0]?.csv.split("\r\n").length, pages * 200 + 1);
      const over = yield* Effect.flip(
        exportTransfer(
          long("C".repeat(500)),
          { orgId, space: "shelf", kind: "crates" },
          views.query,
        ),
      );
      assert.include(String(over), "too large");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "an id someone's app sends never stands for an import, an undo or another person's",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const transfer = yield* SpaceTransfer.SpaceTransfer;
        const engine = yield* SpaceEngine.SpaceEngine;
        const made = yield* importPaste(
          "rhea",
          "clients",
          "clients",
          "Name\nKaveri Foods\nStudio 01",
        );
        const add = (name: string, requestId: string) =>
          engine.act(as(name), {
            orgId,
            requestId,
            commands: [
              { do: "add", kind: "clients", with: { name: `Plain ${name} ${requestId}` } },
            ],
          });
        for (const id of [
          `transfer-undo:${made.batch}`,
          "transfer-meta:mine",
          `transfer:${made.batch}`,
          "same-id",
        ])
          assert.strictEqual((yield* add("dev", id))._tag, "done", id);
        assert.strictEqual((yield* add("rhea", "same-id"))._tag, "done");

        const { runs } = yield* transfer.runs(as("rhea"), { orgId, space: "clients" });
        assert.deepStrictEqual(
          runs.map(({ batch, undone }) => ({ batch, undone })),
          [{ batch: made.batch, undone: null }],
        );
        const undone = yield* transfer.undo(as("rhea"), { orgId, batch: made.batch });
        assert.strictEqual(undone.removed, 2);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a Space someone can't open answers as one that isn't there", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const store = yield* SpaceRecords.SpaceRecords;
      const made = yield* importPaste("rhea", "clients", "clients", "Name\nKaveri Foods");
      const answers = (space: string, kind: string, batch: string) =>
        Effect.gen(function* () {
          const check = yield* Effect.flip(checkPaste("zoya", space, kind, "Name\nOne"));
          const runs = yield* Effect.flip(transfer.runs(as("zoya"), { orgId, space }));
          const undo = yield* Effect.flip(transfer.undo(as("zoya"), { orgId, batch }));
          const file = yield* Effect.flip(transfer.exportCsv(as("zoya"), { orgId, space }));
          return [check, runs, undo, file].map(({ reason, message }) => ({ reason, message }));
        });
      const nowhere = yield* answers("nowhere", "nothing", "imp-none");
      assert.deepStrictEqual(yield* answers("clients", "clients", made.batch), nowhere);
      yield* store.pause(orgId, "clients", true, "rhea");
      assert.deepStrictEqual(yield* answers("clients", "clients", made.batch), nowhere);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an amount that can be read two ways is asked about, never guessed", () =>
    Effect.gen(function* () {
      yield* seed;
      const text = "Client\tFor\tTotal, tax included\tDue\nOrbit Dental\tDesign\t1.234\t2026-12-30";
      const asked = yield* checkPaste("rhea", "invoices", "invoices", text);
      assert.isFalse(asked.ready);
      assert.isTrue(asked.asks.decimalMark);
      assert.deepStrictEqual(asked.problems, []);
      const settled = yield* checkPaste("rhea", "invoices", "invoices", text, {
        mapping: { ...asked.mapping, decimalMark: "," },
      });
      assert.isTrue(settled.ready, JSON.stringify(settled.problems));
      const tooFine = yield* checkPaste("rhea", "invoices", "invoices", text, {
        mapping: { ...asked.mapping, decimalMark: "." },
      });
      assert.isFalse(tooFine.ready);
      assert.include(JSON.stringify(tooFine.problems), "2 decimal places");

      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const source = {
        _tag: "paste" as const,
        numberColumns: [[], [1], []],
        text: "What for\tAmount (KWD)\tBought on\nHosting\t1.234\t2026-12-20\nDomain\t12,5\t2026-12-20",
      };
      const input = { orgId, space: "spending", kind: "expenses", source };
      const book = yield* transfer.check(as("rhea"), input);
      assert.isTrue(book.ready, JSON.stringify(book.problems));
      assert.isUndefined(book.asks.decimalMark);
      const edited = yield* transfer.check(as("rhea"), {
        ...input,
        edits: { "1": { amount: "2,345" } },
      });
      assert.isTrue(edited.asks.decimalMark);
      const mapping = { ...book.mapping, decimalMark: "," as const };
      const mixed = yield* transfer.check(as("rhea"), { ...input, mapping });
      yield* transfer.apply(as("rhea"), {
        ...input,
        mapping,
        fingerprint: mixed.fingerprint,
        requestId: nextReq(),
      });
      const store = yield* SpaceRecords.SpaceRecords;
      const who = yield* store.who(orgId, { id: "rhea", owner: true });
      const rows = (yield* store.list(orgId, who, { kind: "expenses" }))!.rows;
      assert.sameMembers(
        rows.map((row) => row.cells.amount),
        [1234, 12500],
      );

      // A percent with three decimals is a rate, never thousands of percent.
      const rate = yield* checkPaste(
        "rhea",
        "invoices",
        "invoices",
        "For;Client;Total, tax included;Tax rate;Prices include tax\r\nWeb work;Orbit Dental;2.360,00;19,000;No\r\nPrint;Orbit Dental;100,00;7,500%;No",
      );
      assert.isTrue(rate.ready, JSON.stringify([rate.problems, rate.asks]));
      assert.isUndefined(rate.asks.decimalMark);
      assert.deepStrictEqual(
        rate.preview.map((one) => one.values.tax_percent),
        ["19", "7.5"],
      );
      // Any other number with three places still asks.
      assert.deepInclude(parseNumberCell("19,000", { places: 3 }), { ok: false, ask: "decimal" });
      // 1. 1.234 in a two-place field is refused, never inflated to 1234.
      const twoPlace = yield* checkPaste(
        "rhea",
        "shelf",
        "leaves",
        "Name\tWho\tSort\tGiven\tOpens\tShuts\nAnnual\tRhea Kapoor\tcasual\t1.234\t2026-01-01\t2026-12-31",
      );
      assert.isFalse(twoPlace.ready);
      assert.include(JSON.stringify(twoPlace.problems), "2 decimal places");
      // 2. 1.000 and 1.00 in a whole field read as 1, while 1,000 stays 1000.
      assert.deepStrictEqual(parseNumberCell("1.000", { places: 0 }), { ok: true, value: 1 });
      assert.deepStrictEqual(parseNumberCell("1.00", { places: 0 }), { ok: true, value: 1 });
      assert.deepStrictEqual(parseNumberCell("1,000", { places: 0 }), { ok: true, value: 1000 });
      // 3. Dots never ask, even on a three-place field like Tax rate.
      const dotRate = yield* checkPaste(
        "rhea",
        "invoices",
        "invoices",
        "For;Client;Total, tax included;Tax rate;Prices include tax\r\nWeb work;Orbit Dental;2360.00;19.000;No",
      );
      assert.isTrue(dotRate.ready, JSON.stringify([dotRate.problems, dotRate.asks]));
      assert.isUndefined(dotRate.asks.decimalMark);
      // 4. Own exports with a three-place Tax rate never ask when re-checked.
      yield* act("rhea", [
        { do: "add", kind: "clients", with: { name: "Export Co", tax_percent: 19 } },
      ]);
      const exported = yield* transfer.exportCsv(as("rhea"), { orgId, space: "clients" });
      const clientsCsv = exported.files.find((one) => one.kind === "clients")!.csv;
      const rechecked = yield* checkPaste("rhea", "clients", "clients", clientsCsv);
      assert.isUndefined(rechecked.asks.decimalMark, JSON.stringify(rechecked.asks));
      assert.deepStrictEqual(rechecked.problems, []);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a bank CSV reaches the same checked lines through fit, upload and apply", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const made = yield* act("rhea", [
        {
          do: "add",
          kind: "accounts",
          as: "bank",
          with: { name: "Lake", opened_on: "2026-12-01" },
        },
        {
          do: "add",
          kind: "statements",
          as: "dec",
          with: {
            account: "$bank",
            starts: "2026-12-01",
            ends: "2026-12-20",
            opening: { minor: 10000, currency: "INR" },
            closing: { minor: 11000, currency: "INR" },
          },
        },
      ]);
      const id = made.wrote.find((one) => one.as === "dec")!.id;
      const source = {
        _tag: "file" as const,
        name: "lake.csv",
        data: Buffer.from(
          "Currency: INR\nDate,Description,Debit,Credit,Balance\n2026-12-01,Balance brought forward,,100.00,100.00\n2026-12-14,Oak,10.00,,90.00\n2026-12-15,Elm,,20.00,110.00",
        ).toString("base64"),
      };
      const input = { orgId, space: "bank", kind: "bank_lines", source };
      const check = yield* transfer.check(as("rhea"), input);
      assert.strictEqual(check.rows, 2);
      const fit = yield* transfer.fit(as("rhea"), { orgId, name: source.name, data: source.data });
      assert.strictEqual(fit.best[0]?.kind, input.kind);
      const again = {
        ...input,
        source: { _tag: "upload" as const, name: source.name, upload: check.upload! },
        mapping: { ...check.mapping, same: { statement: id } },
      };
      const ready = yield* transfer.check(as("rhea"), again);
      assert.isTrue(ready.ready, JSON.stringify(ready));
      const result = yield* transfer.apply(as("rhea"), {
        ...again,
        mapping: ready.mapping,
        requestId: nextReq(),
        fingerprint: ready.fingerprint,
      });
      assert.strictEqual(result.added, 2);
      yield* act("rhea", [{ do: "move", id, by: "confirm" }]);
    }).pipe(Effect.provide(withDatabase("file"))),
  );
  it.effect("a normalized statement keeps its three decimal places after a comma override", () =>
    Effect.gen(function* () {
      yield* seed;
      const bytes = Buffer.from(
        "Currency: KWD\nOpening Balance: 100.000\nDate,Description,Debit,Credit,Balance\n2026-12-14,Oak,20.125,,79.875\n2026-12-15,Elm,5.125,,74.750",
      );
      const table = yield* readStatementTable(
        bytes,
        "INR",
        undefined,
        undefined,
        () => Effect.undefined,
      );
      if (table._tag !== "table") return assert.fail(table._tag);
      const source = {
        _tag: "paste" as const,
        text: table.csv,
        numberColumns: "numberColumns" in table ? table.numberColumns : undefined,
      };
      const input = { orgId, space: "spending", kind: "expenses", source };
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const first = yield* transfer.check(as("rhea"), input);
      assert.isUndefined(first.asks.decimalMark);
      const mapping = {
        ...first.mapping,
        columns: first.mapping.columns.map((column) => (column === "notes" ? "what" : column)),
        decimalMark: "," as const,
      };
      const checked = yield* transfer.check(as("rhea"), { ...input, mapping });
      assert.isTrue(checked.ready, JSON.stringify(checked));
      yield* transfer.apply(as("rhea"), {
        ...input,
        mapping,
        requestId: nextReq(),
        fingerprint: checked.fingerprint,
      });
      const store = yield* SpaceRecords.SpaceRecords;
      const who = yield* store.who(orgId, { id: "rhea", owner: true });
      const rows = (yield* store.list(orgId, who, { kind: "expenses" }))!.rows;
      assert.sameMembers(
        rows.map((row) => row.cells.amount),
        [20125, 5125],
      );
    }).pipe(Effect.provide(withDatabase("file"))),
  );

  it.effect("a plain word such as Amount finds the one field that could hold it", () =>
    Effect.gen(function* () {
      yield* seed;
      const read = yield* checkPaste(
        "rhea",
        "shelf",
        "boxes",
        "Title\tAmount\tOwner\tRemarks\nB-1\t400\tRhea Kapoor\tNone",
      );
      assert.deepStrictEqual(
        read.columns.map((one) => one.target),
        ["code", "worth", "keeper", "skip"],
      );
      const spoken = yield* checkPaste(
        "rhea",
        "shelf",
        "boxes",
        "Item Name\tAmount\tOwner\nB-2\t40/-\tRhea Kapoor\nB-3\tRs 1,250 /-\tRhea Kapoor",
      );
      assert.deepStrictEqual(
        spoken.columns.map((one) => one.target),
        ["code", "worth", "keeper"],
      );
      assert.deepStrictEqual(spoken.problems, []);
    }).pipe(Effect.provide(testLayer)),
  );

  // A pattern that goes back over the text takes hours on this one, and nothing else runs meanwhile.
  it.effect("a long text in an email column is refused at once", () =>
    Effect.gen(function* () {
      yield* seed;
      const checked = yield* checkPaste(
        "rhea",
        "clients",
        "contacts",
        `Name,Client,Emails\nAna,Orbit Dental,${"@.".repeat(20_000)} x\nBen,Orbit Dental,ben@lumen.test\nCy,Orbit Dental,cy@lumen`,
      );
      assert.deepStrictEqual(
        checked.problems.filter((one) => one.field === "emails").map((one) => one.row),
        [1, 3],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a Space says which of its kinds this person may add to", () =>
    Effect.gen(function* () {
      yield* seed;
      const engine = yield* SpaceEngine.SpaceEngine;
      const adds = (name: string) =>
        Effect.map(engine.spaces(as(name), orgId), ({ spaces }) =>
          spaces
            .find((one) => one.space === "clients")
            ?.kinds.flatMap((one) => (one.add ? [one.kind] : [])),
        );
      assert.deepStrictEqual(yield* adds("rhea"), ["clients", "contacts", "touches"]);
      assert.isUndefined(yield* adds("zoya"));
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
        // A teammate with Clients reads all but its terms and tax details.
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

        // Whatever a list can be narrowed by on screen narrows its export too.
        const narrowed = (contains: string) =>
          transfer.exportCsv(as("dev"), {
            orgId,
            space: "tasks",
            list: { screen: "home", block: "home.mine", filters: [{ name: "what", contains }] },
          });
        assert.strictEqual((yield* narrowed("header")).files[0]!.rows, 1);
        assert.strictEqual((yield* narrowed("no such words")).files[0]!.rows, 0);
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
          `${invNumber},money received,500,41500,03/12/2026`,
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
        assert.isUndefined(payCheck2.ahead);
        // A day that hasn't come is told of before the import, and doesn't stop it.
        const late = yield* transfer.check(as("rhea"), {
          orgId,
          space: "invoices",
          kind: "payments",
          source: { _tag: "paste", text: payCsv.replace("03/12/2026", "05/02/2027") },
          mapping: payCheck2.mapping,
        });
        assert.isTrue(late.ready, JSON.stringify(late.problems));
        assert.deepStrictEqual(late.ahead, [
          { label: "Paid on", count: 1, line: 2, day: "2027-02-05", counts: true },
        ]);
        const payApplied = yield* transfer.apply(as("rhea"), {
          orgId,
          space: "invoices",
          kind: "payments",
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

  it.effect("reads a state however the sheet says it, and names what it can't place", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, json_set(json_remove(${yield* newCompanyProfileJson}, '$.countryPending'),
          '$.homeCurrency', 'INR', '$.country', 'IN'), 1, ${TODAY}, 'person', 'rhea')`;
      const sheet = [
        "Name\tGSTIN\tState",
        "Kaveri Foods\t29 bbbbb 2222b1z5\t29",
        "Harbour\t\tUSA",
        "Pier\t\tka",
        "Quay\t\tKARNATKA",
        "Copse\t29BBBBB2222\tKerala",
        "Dune\t\tGA",
      ].join("\n");
      const checked = yield* checkPaste("rhea", "clients", "clients", sheet);
      assert.deepEqual(checked.mapping.columns, ["name", "gstin", "place_of_supply"]);
      assert.deepEqual(
        checked.problems
          .map(({ row, field, say, fits }) => [row, field, say, fits])
          .sort(([a], [b]) => Number(a) - Number(b)),
        [
          [
            4,
            "place_of_supply",
            'There is no place called "KARNATKA". Did you mean Karnataka?',
            ["Karnataka"],
          ],
          [
            5,
            "gstin",
            "That isn't a GSTIN. It has 15 letters and digits, like 29ABCDE1234F1Z5.",
            undefined,
          ],
        ],
      );
      const edits = {
        "4": { place_of_supply: "karnataka" },
        "5": { gstin: "29BBBBB2222B1Z5" },
      };
      yield* importPaste("rhea", "clients", "clients", sheet, { edits });
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const kept = yield* transfer.exportCsv(as("rhea"), {
        orgId,
        space: "clients",
        kind: "clients",
      });
      const [head, ...rows] = kept.files[0]!.csv.split("\r\n").map((one) => one.split(","));
      const at = (name: string) => head!.indexOf(name);
      assert.sameDeepMembers(
        rows
          .filter((one) => one[at("Place of supply")] || one[at("GSTIN")])
          .map((one) => [one[at("Name")], one[at("GSTIN")], one[at("Place of supply")]]),
        [
          ["Kaveri Foods", "29BBBBB2222B1Z5", "Karnataka"],
          ["Harbour", "", "United States"],
          ["Pier", "", "Karnataka"],
          ["Quay", "", "Karnataka"],
          ["Copse", "29BBBBB2222B1Z5", "Kerala"],
          ["Dune", "", "Goa"],
        ],
      );
      // Sales opens these clients and isn't shown their numbers, so nothing tells it a state either.
      const theirs = yield* transfer.exportCsv(as("dev"), {
        orgId,
        space: "clients",
        kind: "clients",
      });
      assert.include(theirs.files[0]!.csv, "Kaveri Foods");
      assert.notMatch(theirs.files[0]!.csv, /Karnataka|Kerala|29BBBBB/);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("old invoices keep their numbers, and the app counts on after them", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, json_set(json_remove(${yield* newCompanyProfileJson}, '$.countryPending'),
          '$.homeCurrency', 'INR', '$.country', 'IN', '$.financialYearStartMonth', 4), 1, ${TODAY},
          'person', 'rhea')`;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const store = yield* SpaceRecords.SpaceRecords;
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const stands = (id: string) =>
        Effect.map(store.record(orgId, rhea, id), (row) => [row?.cells.number, row?.stage]);
      const issue = (what: string) =>
        Effect.gen(function* () {
          const [made] = (yield* act("rhea", [
            {
              do: "add",
              kind: "invoices",
              as: "it",
              with: { what, typed_total: 100, tax_percent: 0 },
            },
            { do: "move", id: "$it", by: "issue", with: { issued: TODAY } },
          ])).wrote;
          return (yield* stands(made!.id))[0];
        });
      const sheet = [
        "Invoice No,Client,For,Inv Date,Total,Tax rate,Status",
        "INV/26-27/118,Orbit Dental,Signs,2026-05-04,1200,0,",
        "inv/26-27/0041,Orbit Dental,Menus,2026-04-09,300,0,Issued",
        "INV/25-26/007,Lumen Grove,Cards,2025-06-01,90,0,Void",
        "2019/A-7,Lumen Grove,Site,2019-06-01,90,0,",
        ",Lumen Grove,Next one,,90,0,",
      ].join("\n");
      const checked = yield* checkPaste("rhea", "invoices", "invoices", sheet);
      assert.strictEqual(checked.mapping.columns[0], "number");
      assert.strictEqual(checked.preview[0]!.values.number, "INV/26-27/118");
      assert.isUndefined(checked.ahead);
      // Only one that goes out on a later day is told of: a void one and a draft count for nothing.
      const later = [
        "Invoice No,Client,For,Inv Date,Total,Tax rate,Status",
        "9/A,Orbit Dental,Signs,2027-05-04,1200,0,Issued",
        "9/B,Orbit Dental,Signs,2027-05-04,1200,0,Void",
        ",Orbit Dental,Signs,2027-05-04,1200,0,Draft",
      ].join("\n");
      assert.deepStrictEqual((yield* checkPaste("rhea", "invoices", "invoices", later)).ahead, [
        { label: "Issued on", count: 1, line: 2, day: "2027-05-04", counts: true },
      ]);
      const made = yield* importPaste("rhea", "invoices", "invoices", sheet);
      assert.deepStrictEqual(yield* Effect.forEach(made.ids, stands), [
        ["INV/26-27/118", "issued"],
        ["inv/26-27/0041", "issued"],
        ["INV/25-26/007", "void"],
        ["2019/A-7", "issued"],
        [null, "draft"],
      ]);
      const search = yield* SpaceSearch.SpaceSearch;
      const found = yield* search.search(as("rhea"), { orgId, text: "2019/a-7" });
      assert.strictEqual(found.hits[0]?.id, made.ids[3]);
      const engine = yield* SpaceEngine.SpaceEngine;
      const past = yield* engine.history(as("rhea"), { orgId, record: made.ids[3]! });
      assert.deepStrictEqual(
        past.entries.map((one) => [one.summary, one.via?.name]),
        [["Added this invoice with its old number 2019/A-7", "Import"]],
      );

      // Two people at once each get their own, after the highest that came in for this year.
      assert.sameMembers(yield* Effect.all([issue("One"), issue("Two")], { concurrency: 2 }), [
        "INV/26-27/119",
        "INV/26-27/120",
      ]);
      const undone = yield* transfer.undo(as("rhea"), { orgId, batch: made.batch });
      assert.deepStrictEqual([undone.removed, undone.left], [5, 0]);
      assert.strictEqual(yield* issue("Three"), "INV/26-27/121");
      yield* importPaste("rhea", "invoices", "invoices", sheet);
      assert.strictEqual(yield* issue("Four"), "INV/26-27/122");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a number that is taken, said twice or no number stops on its row", () =>
    Effect.gen(function* () {
      yield* seed;
      const head = "Invoice No,Client,For,Invoice date,Total,Tax rate,Status";
      const row = (number: string, status = "") =>
        `${number},Orbit Dental,Signs,2026-05-04,1200,0,${status}`;
      yield* importPaste("rhea", "invoices", "invoices", [head, row("Réf  7/A")].join("\n"));
      const sheet = [
        head,
        row("REF 7/a"),
        row("8/A"),
        row(" 8/a "),
        row("INV-9 <b>"),
        row(`9-${"0".repeat(60)}`),
        row("10/A", "Draft"),
        row("", "Issued"),
        row(`INV/26-27/${"0".repeat(60)}5`),
      ].join("\n");
      const checked = yield* checkPaste("rhea", "invoices", "invoices", sheet);
      assert.deepStrictEqual(
        checked.problems.map(({ row: at, field, say }) => [at, field, say]),
        [
          [1, "number", "This number is already used."],
          [3, "number", "Row 2 has this number too."],
          [4, "number", "This doesn't look like a number."],
          [5, "number", "This is too long. A number has up to 40 characters."],
          [6, "stage", 'One with a number can\'t start in "Draft".'],
          [7, "stage", 'Only one with a number can start in "Issued".'],
          [8, "number", "This is too long. A number has up to 40 characters."],
        ],
      );
      const edits = {
        "1": { number: "7/B" },
        "3": { number: "8/B" },
        "4": { number: "INV-9" },
        "5": { number: "9-0" },
        "6": { stage: "" },
        "7": { stage: "Draft" },
        "8": { number: "INV/26-27/005" },
      };
      const made = yield* importPaste("rhea", "invoices", "invoices", sheet, { edits });
      assert.strictEqual(made.added, 8);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a check never tells which numbers are on records the importer can't open", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const store = yield* SpaceRecords.SpaceRecords;
      yield* store.setRoles(orgId, {
        space: "shelf",
        person: "zoya",
        roles: ["tagger"],
        by: "rhea",
      });
      yield* act("rhea", [
        { do: "add", kind: "tags", with: { what: "Theirs" } },
        { do: "add", kind: "tags", with: { what: "Hers", keeper: "zoya" } },
      ]);
      const sheet = (...numbers: ReadonlyArray<string>) =>
        ["Number,What", ...numbers.map((number) => `${number},Seen`)].join("\n");
      const checked = yield* checkPaste("zoya", "shelf", "tags", sheet("t-001", "t-002", "T-900"));
      assert.deepStrictEqual(
        checked.problems.map(({ rows, say }) => [rows, say]),
        [[[2], "This number is already used."]],
      );
      assert.include(checked.notices.join(), "you can't open, nothing is imported.");
      const refused = yield* Effect.flip(
        importPaste("zoya", "shelf", "tags", sheet("T-800", "t-001", "T-900")),
      );
      assert.include(refused.message, "A number here is already on a record you can't open");
      const zoya = yield* store.who(orgId, { id: "zoya", owner: false });
      assert.strictEqual((yield* store.list(orgId, zoya, { kind: "tags" }))?.count, 1);
      const added = yield* importPaste("zoya", "shelf", "tags", sheet("T-800", "T-900"));
      assert.strictEqual(added.added, 2);
      assert.include(
        (yield* transfer.check(as("rhea"), {
          orgId,
          space: "shelf",
          kind: "tags",
          source: { _tag: "paste", text: sheet("t-001") },
        })).problems[0]!.say,
        "already used",
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("only an import by someone who may give a number brings one", () =>
    Effect.gen(function* () {
      yield* seed;
      const store = yield* SpaceRecords.SpaceRecords;
      const engine = yield* SpaceEngine.SpaceEngine;
      const text = "Number,For,Client\nINV-7,Signs,Orbit Dental";
      yield* store.setRoles(orgId, {
        space: "invoices",
        person: "dev",
        roles: ["project_lead"],
        by: "rhea",
      });
      // A lead adds drafts and never issues one, so nothing they send makes the column a number.
      const theirs = yield* checkPaste("dev", "invoices", "invoices", text, {
        mapping: { columns: ["number", "what", "client"] },
      });
      assert.notInclude(
        theirs.fields.map((one) => one.name),
        "number",
      );
      assert.strictEqual(theirs.mapping.columns[0], "skip");

      const draft = { do: "add", kind: "invoices", as: "it" } as const;
      const sent = { number: "INV-7", what: "Signs", typed_total: 100, tax_percent: 0 };
      const { number, ...plain } = sent;
      const { wrote } = yield* act("rhea", [{ ...draft, with: plain }]);
      const id = wrote[0]!.id;
      for (const commands of [
        [{ ...draft, with: sent }],
        [{ do: "edit", id, with: { number } }],
        [{ do: "move", id, by: "issue", with: { issued: TODAY, number } }],
      ] as ReadonlyArray<ReadonlyArray<AvalonEngineCommand>>) {
        const said = yield* engine.act(as("rhea"), { orgId, requestId: nextReq(), commands });
        assert.deepInclude(said, { _tag: "refused", say: "The app gives this number." });
      }
      // Beside the commands is where an import puts them; from anywhere else that goes nowhere.
      const smuggled = {
        orgId,
        requestId: nextReq(),
        commands: [
          { ...draft, with: plain },
          { do: "move", id: "$it", by: "issue", with: { issued: TODAY } },
        ] as ReadonlyArray<AvalonEngineCommand>,
        numbers: { it: { number } },
      };
      const done = yield* engine.act(as("rhea"), smuggled);
      assert.strictEqual(done._tag, "done");
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const rows = (yield* store.list(orgId, rhea, { kind: "invoices" }))!.rows;
      assert.notInclude(
        rows.map((one) => one.cells.number),
        number,
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("reads a file of bare $ or ¥ as USD or JPY, changeable, and asks when mixed", () =>
    Effect.gen(function* () {
      yield* seed;
      const mixed =
        "What for,Amount,Bought on\r\nUS SaaS,$50,2026-12-20\r\nTokyo train,¥1500,2026-12-20";
      const first = yield* checkPaste("rhea", "spending", "expenses", mixed);
      assert.isFalse(first.ready);
      assert.isTrue(first.asks.currency);
      assert.isUndefined(first.mapping.currency);
      // Picking INR or USD on a mixed $ / ¥ file still blocks incompatible rows.
      const asInr = yield* checkPaste("rhea", "spending", "expenses", mixed, {
        mapping: { ...first.mapping, currency: "INR" },
      });
      assert.isFalse(asInr.ready);
      assert.isAbove(asInr.problems.length, 0);
      const asUsd = yield* checkPaste("rhea", "spending", "expenses", mixed, {
        mapping: { ...first.mapping, currency: "USD" },
      });
      assert.isFalse(asUsd.ready);
      assert.strictEqual(asUsd.problems.length, 1);
      assert.include(asUsd.problems[0]!.value, "¥1500");

      // The preview's default must not overwrite currencies identified by their marks on save.
      yield* importPaste(
        "rhea",
        "spending",
        "expenses",
        "What for,Amount,Bought on\nTea,£50,2026-12-20\nTaxi,500元,2026-12-20\nFare,Rs. 150,2026-12-20",
      );

      const file = (...rows: ReadonlyArray<string>) =>
        ["What for\tAmount\tBought on", ...rows.map((row) => `${row}\t2026-12-20`)].join("\n");
      for (const [sheet, currency] of [
        [file("US SaaS\t$50", "Domain\t$1,200.50"), "USD"],
        [file("Tokyo train\t¥1500"), "JPY"],
      ] as const) {
        const assumed = yield* checkPaste("rhea", "spending", "expenses", sheet);
        assert.isTrue(assumed.ready, JSON.stringify(assumed.problems));
        assert.isTrue(assumed.asks.currency);
        assert.strictEqual(assumed.mapping.currency, currency);
      }
      const dollars = file("US SaaS\t$50");
      const canadian = yield* checkPaste("rhea", "spending", "expenses", dollars, {
        mapping: { ...first.mapping, currency: "CAD" },
      });
      assert.isTrue(canadian.ready);
      assert.strictEqual(canadian.mapping.currency, "CAD");
      yield* importPaste("rhea", "spending", "expenses", dollars);
      const store = yield* SpaceRecords.SpaceRecords;
      const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
      const rows = (yield* store.list(orgId, rhea, { kind: "expenses" }))!.rows;
      const saved = rows.find((one) => one.cells.what === "US SaaS")!;
      assert.deepStrictEqual([saved.cells.amount, saved.currency], [5_000, "USD"]);
      // A bare amount beside it may be rupees, so nothing is taken for granted.
      const bare = yield* checkPaste(
        "rhea",
        "spending",
        "expenses",
        file("US SaaS\t$50", "Tea\t700"),
      );
      assert.isFalse(bare.ready);
      assert.isTrue(bare.asks.currency);
      assert.isUndefined(bare.mapping.currency);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "keeps a currency written in a column heading and refuses it on fixed-currency fields",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        const sheet =
          "What for\tAmount (usd)\tBought on\nHosting\t120\t2026-12-20\nDomain\t45\t2026-12-20";
        const checked = yield* checkPaste("rhea", "spending", "expenses", sheet);
        assert.isTrue(checked.ready, JSON.stringify(checked.problems));
        assert.strictEqual(checked.columns[1]!.header, "Amount (usd)");
        assert.isUndefined(checked.asks.currency);
        assert.isUndefined(checked.mapping.currency);
        yield* importPaste("rhea", "spending", "expenses", sheet);
        const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
        const rows = (yield* store.list(orgId, rhea, { kind: "expenses" }))!.rows;
        assert.sameDeepMembers(
          rows.map((one) => [one.cells.what, one.cells.amount, one.currency]),
          [
            ["Hosting", 12_000, "USD"],
            ["Domain", 4_500, "USD"],
          ],
        );

        // A linked-currency field kept in INR refuses a foreign currency in the heading.
        yield* act("rhea", [{ do: "add", kind: "depots", with: { name: "Main" } }]);
        const bin = yield* checkPaste(
          "rhea",
          "shelf",
          "bins",
          "Name\tDepot\tFloat (USD)\nA1\tMain\t100",
        );
        assert.isFalse(bin.ready);
        assert.include(bin.problems[0]!.say, "INR");
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("checks every row that gives the currency of a new linked record", () =>
    Effect.gen(function* () {
      yield* seed;
      for (const currency of ["EUR", "ZZZ", "usd"]) {
        const rows = [
          "Name\tDepot\tDepot currency\tFloat",
          "A1\tTreasury\tUSD\t100",
          `A2\tTreasury\t${currency}\t200`,
        ].join("\n");
        const checked = yield* checkPaste("rhea", "shelf", "bins", rows, {
          mapping: { columns: ["name", "depot", "depot.currency", "float"], adds: ["depot"] },
        });
        assert.strictEqual(checked.ready, currency === "usd");
        if (currency === "usd") continue;
        assert.strictEqual(checked.problems.length, 1);
        assert.deepInclude(checked.problems[0]!, { row: 2, value: currency });
        if (currency === "EUR")
          assert.strictEqual(checked.problems[0]!.say, 'Row 1 says "USD" for Treasury.');
      }
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "importing a completed repeating task and its successor does not spawn a duplicate next occurrence",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        const csv = [
          "What,Owner,Due,Repeats every,Stage",
          "Weekly backup,Rhea Kapoor,2026-12-15,week,Done",
          "Weekly backup,Rhea Kapoor,2026-12-22,week,Not started",
        ].join("\r\n");
        const checked = yield* checkPaste("rhea", "tasks", "tasks", csv);
        assert.isTrue(checked.ready, JSON.stringify(checked.problems));
        assert.strictEqual(checked.willAdd, 2);
        const applied = yield* importPaste("rhea", "tasks", "tasks", csv);
        assert.strictEqual(applied.added, 2);
        const rhea = yield* store.who(orgId, { id: "rhea", owner: true });
        const backups = (yield* store.list(orgId, rhea, { kind: "tasks" }))!.rows.filter(
          (row) => row.cells.what === "Weekly backup",
        );
        assert.strictEqual(backups.length, 2);
        // Completing the open task afterwards still spawns the next week normally.
        const open = backups.find((row) => row.stage !== "done")!;
        yield* act("rhea", [{ do: "move", id: open.id, by: "finish" }]);
        const after = (yield* store.list(orgId, rhea, { kind: "tasks" }))!.rows.filter(
          (row) => row.cells.what === "Weekly backup",
        );
        assert.strictEqual(after.length, 3);
      }).pipe(Effect.provide(testLayer)),
  );
});
