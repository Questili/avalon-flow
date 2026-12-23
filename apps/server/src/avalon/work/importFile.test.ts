// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AVALON_CURRENCY_CODES,
  formatAvalonMoney,
  AVALON_IMPORT_MAX_FILE_BYTES,
  AvalonAgentId,
  AvalonChatError,
  AvalonImportApplyInput,
  AvalonImportCheck,
  type AvalonImportMapping,
  type AvalonImportTarget,
  AvalonOrgId,
  AvalonPersonId,
  ThreadId,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Deals from "./deals.ts";
import * as ImportFile from "./importFile.ts";
import * as AvalonImport from "./AvalonImport.ts";
import * as AvalonRecords from "./AvalonRecords.ts";
import { dayIn, parseAmount } from "./money.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as Clients from "./ownerClients.ts";

// Invented company (Ambermill), people, clients and amounts only.
const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("rhea");
const at = "2026-11-11T00:00:00.000Z";
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const ZONE = "Pacific/Auckland";
const rhea = { _tag: "person" as const, orgId, personId: ownerId };
const meera = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("meera") };
const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
const isChatError = Schema.is(AvalonChatError);

const identity = Layer.mock(AvalonIdentity)({
  owner: rhea,
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: AvalonAgentId.make("lead"),
      ownerPersonId: ownerId,
      threadId: ThreadId.make("lead-thread"),
    }),
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
const layer = AvalonImport.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(AvalonRecords.layer, identity, gate, AvalonShell.layer)),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-import-file-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

/** Rhea owns Ambermill; Meera is a co-owner; Zoya sells with Clients on. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, ${ZONE}, '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_clients = 1 WHERE person_id = 'zoya'`;
  yield* scopesNamed(orgId);
  const party = (name: string) =>
    Clients.createParty([rhea], { orgId, name, clientRequestId: name });
  const kestrel = yield* party("Invented Kestrel Freight");
  const orbit = yield* party("Invented Orbit Dental");
  const lumen = yield* party("Invented Lumen Grove");
  const cafe = yield* party("Invented Corner Cafe");
  const contact = (key: string, name: string, email: string) =>
    Clients.createContact([rhea], { orgId, party: key, name, email, clientRequestId: email });
  yield* contact(kestrel.key, "Lars Holm", "lars@kestrel.example");
  yield* contact(orbit.key, "Ana Berg", "ana@orbitdental.example");
  yield* contact(cafe.key, "Kim Lee", "kim.cafe@gmail.com");
  return { kestrel: kestrel.key, orbit: orbit.key, lumen: lumen.key };
});

const fileOf = (text: string | Uint8Array, name = "old-crm.csv") => ({
  name,
  data: Buffer.from(text).toString("base64"),
});
const utf16 = (text: string, big: boolean, mark: boolean) => {
  const le = Buffer.from(text, "utf16le");
  if (big)
    for (let index = 0; index < le.length; index += 2)
      le.writeUInt16BE(le.readUInt16LE(index), index);
  const bom = big ? [0xfe, 0xff] : [0xff, 0xfe];
  return new Uint8Array(mark ? [...bom, ...le] : [...le]);
};
const decodeCheck = Schema.decodeEffect(AvalonImportCheck);
const decodeApply = Schema.decodeEffect(AvalonImportApplyInput);
const reviewed = ({ batch, clientReview, rowReview }: AvalonImportCheck) => ({
  batch,
  clientReview,
  rowReview,
});
const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (isChatError(error) ? `${error.reason}: ${error.message}` : error._tag)),
  );
const readOk = (bytes: Uint8Array) => {
  const csv = ImportFile.readCsv(bytes);
  if (isChatError(csv)) throw new Error(csv.message);
  return csv;
};

describe("reading a CSV", () => {
  it("reads each encoding and separator to the same rows", () => {
    const table = "Company,E-mail\nInvented Acme,ana@acme.example\n";
    const as = (separator: string) => table.replaceAll(",", separator);
    const cases: ReadonlyArray<readonly [string, Uint8Array]> = [
      ["UTF-8, comma", new TextEncoder().encode(as(","))],
      [
        "UTF-8 with a mark, semicolon",
        new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(as(";"))]),
      ],
      ["UTF-16 LE with a mark, tab", utf16(as("\t"), false, true)],
      ["UTF-16 BE with a mark, comma", utf16(as(","), true, true)],
      ["UTF-16 LE without a mark, semicolon", utf16(as(";"), false, false)],
      ["CRLF line ends", new TextEncoder().encode(as(",").replaceAll("\n", "\r\n"))],
    ];
    for (const [name, bytes] of cases)
      assert.deepStrictEqual(
        readOk(bytes),
        {
          headers: ["Company", "E-mail"],
          rows: [{ line: 2, cells: ["Invented Acme", "ana@acme.example"] }],
        },
        name,
      );
  });

  it("keeps separators, doubled quotes and line breaks inside a quoted field, numbering lines as the file does", () => {
    const csv = readOk(
      new TextEncoder().encode(
        'Company;Notes\n"Invented; Acme";"Met at stand B12\nwants a ""pilot"""\n\nInvented Orbit;x\n',
      ),
    );
    assert.deepStrictEqual(csv.rows, [
      { line: 2, cells: ["Invented; Acme", 'Met at stand B12\nwants a "pilot"'] },
      { line: 5, cells: ["Invented Orbit", "x"] },
    ]);
  });

  it("refuses past its caps and what isn't text, in plain sentences", () => {
    const header = "Company\n";
    const rows = (count: number) => header + "Invented Row\n".repeat(count);
    assert.strictEqual(readOk(new TextEncoder().encode(rows(50_000))).rows.length, 50_000);
    const cases: ReadonlyArray<readonly [Uint8Array, string]> = [
      [
        new TextEncoder().encode(rows(50_001)),
        "The file has more than 50,000 rows; Avalon Flow takes up to 50,000 at a time. Split it into smaller files and import each.",
      ],
      [new Uint8Array(AVALON_IMPORT_MAX_FILE_BYTES + 1).fill(65), ImportFile.TOO_BIG],
      [
        new Uint8Array([0x43, 0x6f, 0xff, 0xfe, 0xfd, 0x0a]),
        "Avalon Flow reads files saved as CSV in UTF-8 or UTF-16, and this one is neither. Save it again as CSV UTF-8 and choose it again.",
      ],
      [new TextEncoder().encode("\n\n"), "The file is empty."],
      [new TextEncoder().encode(header), "The file has a header row and nothing under it."],
    ];
    for (const [bytes, sentence] of cases) {
      const read = ImportFile.readCsv(bytes);
      assert.strictEqual(isChatError(read) ? read.message : "read", sentence);
    }
    assert.strictEqual(
      ImportFile.TOO_BIG,
      "The file is over 10 MB; Avalon Flow takes up to 10 MB at a time. Split it into smaller files and import each.",
    );
  });
});

describe("proposing columns", () => {
  it("knows the header words, takes several email and phone columns, and leaves out why we may mail them", () => {
    assert.deepStrictEqual(
      ImportFile.proposeColumns([
        "Company",
        "Status",
        "Contact name",
        "E-mail",
        "Work email",
        "Phone",
        "Mobile",
        "Opportunity",
        "Amount",
        "Pipeline stage",
        "Owner",
        "Source",
        "Notes",
        "Fax",
        "Why we may mail them",
        "Account name",
      ]),
      [
        "client.name",
        "client.kind",
        "contact.name",
        "contact.email",
        "contact.email",
        "contact.phone",
        "contact.phone",
        "deal.title",
        "deal.value",
        "deal.stage",
        "owner",
        "client.source",
        "client.notes",
        "skip",
        "skip",
        "skip",
      ],
    );
  });

  it("reads amounts with their currency and days in the chosen format", () => {
    const money: ReadonlyArray<readonly [string, ReturnType<typeof ImportFile.parseMoneyCell>]> = [
      ["18000", { amount: "18000", currency: undefined }],
      ["€18.000,50", { amount: "18000.50", currency: "EUR" }],
      ["18 000 NOK", { amount: "18000", currency: "NOK" }],
      ["USD 1,200.5", { amount: "1200.5", currency: "USD" }],
      ["1,234", { amount: "1234", currency: undefined }],
      ["12,5", { amount: "12.5", currency: undefined }],
      ["$900", { amount: "900", currency: undefined }],
      ["USD 1,000", { amount: "1000", currency: "USD" }],
      ["USD 12,500", { amount: "12500", currency: "USD" }],
      ["INR 50,000", { amount: "50000", currency: "INR" }],
      ["JPY 1,000", { amount: "1000", currency: "JPY" }],
      ["KWD 12.500", { amount: "12.500", currency: "KWD" }],
      ["about ten", undefined],
    ];
    for (const [cell, read] of money)
      assert.deepStrictEqual(ImportFile.parseMoneyCell(cell), read, cell);
    for (const currency of AVALON_CURRENCY_CODES) {
      for (const minor of [1, 500, 12_500, 123_456_789_012]) {
        const formatted = formatAvalonMoney(minor, currency, { cents: "always" });
        for (const decimalMark of [".", ","] as const) {
          const cell =
            decimalMark === "."
              ? formatted
              : formatted.replace(/[.,]/g, (mark) => (mark === "." ? "," : "."));
          const value = ImportFile.parseMoneyCell(cell, { currency, decimalMark });
          assert.isDefined(value, cell);
          assert.deepStrictEqual(
            parseAmount(value!.amount, value!.currency!),
            { money: { minor, currency } },
            cell,
          );
        }
      }
    }
    assert.deepStrictEqual(
      [
        ImportFile.parseDayCell("2026-04-03", undefined),
        ImportFile.parseDayCell("03/04/2026", undefined),
        ImportFile.parseDayCell("03/04/2026", "dmy"),
        ImportFile.parseDayCell("03/04/2026", "mdy"),
        ImportFile.parseDayCell("31.02.26", "dmy"),
      ],
      ["2026-04-03", undefined, "2026-04-03", "2026-03-04", undefined],
    );
  });
});

const HEADERS =
  "Company,Status,Contact name,E-mail,Email 2,Phone,Address,Opportunity,Amount,Pipeline stage,Close date,Owner,Why we may mail them";
const ROWS = [
  // Named otherwise than Avalon's client: a contact's email Avalon has only asks.
  "Kestrel Freight Ltd,Customer,Lars Holm,lars@kestrel.example,,,Harbour Road 1,,,,,,yes",
  // So does the web domain of another contact's email, at one client.
  "Orbit Dental Group,Customer,Mia Berg,mia@orbitdental.example,,,,,,,,,",
  // The folded name.
  "INVENTED  LUMEN GROVE,Customer,,,,,,,,,,,",
  // Close to Lumen Grove: never merged by itself.
  "Invented Lumen Grove (Oslo),Prospect,,,,,,,,,,,",
  // A public mail domain says nothing: Corner Cafe's contact is at gmail too.
  "Invented Pebble Bakery,Lead,Pia Lund,pia.bakery@gmail.com,,,,,,,,,",
  // One client twice, by name in another case; a third name at its web domain is its own client.
  "Invented Harbour Tiles,Prospect,Oda Dahl,oda@harbourtiles.example,,+47 900 00 001,,Showroom refit,18000,Negotiation,03/04/2026,Zoya,",
  "invented harbour tiles,,Oda Dahl,ODA@harbourtiles.example,,+47 900 00 002,,,,,,,",
  "Harbour Tiles Holdings,,Per Dahl,per@harbourtiles.example; sales@harbourtiles.example,per.dahl@harbourtiles.example,+47 900 00 003; +47 900 00 004,,Second site,EUR 2400,In talks,05/04/2026,Someone Else,",
];
const csvText = `${HEADERS}\n${ROWS.join("\n")}\n`;
const mapping = (extra: Partial<AvalonImportMapping> = {}): AvalonImportMapping => ({
  columns: ImportFile.proposeColumns(HEADERS.split(",")) as ReadonlyArray<AvalonImportTarget>,
  ...extra,
});
const ready = { currency: "EUR", dateFormat: "dmy" } as const;

describe("bringing a file in", () => {
  it.effect(
    "proposes, matches by each rule, asks what it can't know, and is ready once decided",
    () =>
      Effect.gen(function* () {
        const { kestrel, orbit, lumen } = yield* seed;
        const file = fileOf(csvText);
        const proposed = yield* ImportFile.check([rhea], { orgId, file });
        assert.isFalse(proposed.checked);
        assert.deepStrictEqual(
          proposed.notImported.map((one) => one.header),
          ["Why we may mail them"],
        );
        assert.strictEqual(proposed.columns[0]?.sample, "Kestrel Freight Ltd");

        const first = yield* ImportFile.check([rhea], { orgId, file, mapping: mapping() });
        assert.deepStrictEqual(first.asks, {
          currency: true,
          dateFormat: true,
          dateExamples: ["03/04/2026", "05/04/2026"],
        });
        assert.deepStrictEqual(
          first.matches.map((one) => [one.name, one.key, one.by, one.kept]),
          [["INVENTED  LUMEN GROVE", lumen, "name", []]],
        );
        assert.deepStrictEqual(
          first.decide.map((one) => [
            one.name,
            one.candidates.map((candidate) => candidate.key),
            one.decision,
          ]),
          [
            ["Kestrel Freight Ltd", [kestrel], null],
            ["Orbit Dental Group", [orbit], null],
            ["Invented Lumen Grove (Oslo)", [lumen], null],
          ],
        );
        assert.deepStrictEqual(first.stages, [{ value: "Negotiation", rows: 1, decision: null }]);
        assert.isFalse(first.ready);

        const decided = yield* ImportFile.check([rhea], {
          orgId,
          file,
          mapping: mapping(ready),
          decisions: {
            clients: { r2: kestrel, r3: orbit, r5: "new" },
            stages: { negotiation: "deciding" },
          },
        });
        assert.isTrue(decided.ready);
        // Pebble and Oslo are prospects; Harbour Tiles' two rows are one prospect.
        assert.deepStrictEqual(decided.will, { prospects: 3, clients: 1, contacts: 4, deals: 2 });
        assert.strictEqual(decided.matched, 3);
        assert.strictEqual(decided.ownersUnknown, 1);
        // Checking writes nothing.
        const sql = yield* SqlClient.SqlClient;
        const [held] = yield* sql<{
          n: number;
        }>`SELECT COUNT(*) AS n FROM avalon_records WHERE org_id = ${orgId}`;
        assert.strictEqual(held?.n, 7);
      }).pipe(Effect.provide(layer)),
  );

  const dealRows = (rows: ReadonlyArray<string>) => ({
    orgId,
    file: fileOf("Company;Deal;Stage;Amount;Currency;Other\n" + rows.join("\n") + "\n"),
    mapping: {
      columns: [
        "client.name",
        "deal.title",
        "deal.stage",
        "deal.value",
        "deal.currency",
        "deal.value",
      ] as const,
      currency: "KWD",
    },
  });
  const amounts = (rows: ReadonlyArray<string>) =>
    dealRows(rows.map((row, i) => `Invented Horizon;Order ${i + 1};in-talks;${row}`));
  const importedAmounts = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`SELECT title, json_extract(fields_json, '$.value.currency') AS currency,
      json_extract(fields_json, '$.value.minor') AS minor FROM avalon_records
      WHERE org_id = ${orgId} AND register_id = 'deals' ORDER BY title`;
  });

  const unusedRows = [
    { why: "no client", row: ";Ghost;in-talks", decisions: {} },
    { why: "skipped client", row: "Skip;Ghost;in-talks", decisions: { clients: { r2: "skip" } } },
    { why: "skipped stage", row: "Skip;Ghost;later", decisions: { stages: { later: "skip" } } },
    { why: "discarded duplicate", row: "Acme;Real;in-talks", decisions: {}, duplicate: true },
    { why: "no deal", row: "Skip;;in-talks", decisions: {} },
  ] as const;

  it.effect.each(unusedRows)("does not ask about an unused amount ($why)", (unused) =>
    Effect.gen(function* () {
      yield* seed;
      const rows = [`${unused.row};12,500;KWD`, "Acme;Real;in-talks;500;USD"];
      if ("duplicate" in unused) rows.reverse();
      const input = { ...dealRows(rows), decisions: unused.decisions };
      const check = yield* ImportFile.check([rhea], input);
      assert.isTrue(check.ready);
      assert.isNotTrue(check.asks.decimalMark);
      assert.isUndefined(check.asks.amountExamples);
      assert.strictEqual(check.will.deals, 1);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
      assert.deepStrictEqual(yield* importedAmounts, [
        { title: "Real", currency: "USD", minor: 50_000 },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    ...unusedRows,
    { why: "excess precision", row: "Skip;Ghost;in-talks", decisions: {}, value: "1.234,567;USD" },
  ] as const)("still uses the column evidence of an unused amount ($why)", (unused) =>
    Effect.gen(function* () {
      yield* seed;
      const value = "value" in unused ? unused.value : "1.234,50;EUR";
      const rows = [`${unused.row};${value}`, "Acme;Real;in-talks;12,500;USD"];
      if ("duplicate" in unused) rows.reverse();
      const input = { ...dealRows(rows), decisions: unused.decisions };
      const check = yield* ImportFile.check([rhea], input);
      assert.isTrue(check.ready);
      assert.isNotTrue(check.asks.decimalMark);
      assert.strictEqual(check.will.deals, 0);
      const line = "duplicate" in unused ? 2 : 3;
      assert.include(check.leftOut.find((one) => one.line === line)?.reason ?? "", "12,500");
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
      assert.deepStrictEqual(yield* importedAmounts, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("only asks about deals the import engine would create", () =>
    Effect.gen(function* () {
      yield* seed;
      const original = dealRows(["Acme;Existing;in-talks;500;USD"]);
      const first = yield* ImportFile.check([rhea], original);
      yield* ImportFile.apply([rhea], { ...original, ...reviewed(first) });
      const blocked = "Acme;Existing;in-talks;12,500;KWD";
      const real = "Acme;Real;in-talks;10,500;KWD";
      const input = dealRows([blocked, real]);
      const check = yield* ImportFile.check([rhea], input);
      assert.deepStrictEqual(
        check.asks.amountExamples?.map(({ line }) => line),
        [3],
      );
      assert.strictEqual(check.will.deals, 1);
      const answered = { ...input, mapping: { ...input.mapping, decimalMark: "," as const } };
      const checked = yield* ImportFile.check([rhea], answered);
      const done = yield* ImportFile.apply([rhea], { ...answered, ...reviewed(checked) });
      assert.deepStrictEqual(done.leftOut, checked.leftOut);
      assert.strictEqual(done.added.deals, 1);
      for (const retry of [input, dealRows([blocked])]) {
        const preview = yield* ImportFile.check([rhea], retry);
        assert.isTrue(preview.ready);
        assert.isUndefined(preview.asks.amountExamples);
        const applied = yield* ImportFile.apply([rhea], { ...retry, ...reviewed(preview) });
        assert.deepStrictEqual(applied.leftOut, preview.leftOut);
        assert.strictEqual(applied.added.deals, 0);
      }
      assert.deepStrictEqual(yield* importedAmounts, [
        { title: "Existing", currency: "USD", minor: 50_000 },
        { title: "Real", currency: "KWD", minor: 10_500 },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reports a skipped row once even if its contact is invalid", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = {
        orgId,
        file: fileOf(
          "Company;Email;Deal;Stage;Amount\nSkip;bad;Ghost;in-talks;12,500\nAcme;;Real;in-talks;500\n",
        ),
        mapping: {
          columns: [
            "client.name",
            "contact.email",
            "deal.title",
            "deal.stage",
            "deal.value",
          ] as const,
          currency: "KWD",
        },
        decisions: { clients: { r2: "skip" as const } },
      };
      const check = yield* ImportFile.check([rhea], input);
      assert.deepStrictEqual(check.leftOut, [{ line: 2, reason: "Left out, as you chose." }]);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists every warning on a row that still comes in", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = {
        orgId,
        file: fileOf("Company;Email;Deal;Stage;Amount\nAcme;bad;Real;in-talks;lots\n"),
        mapping: {
          columns: [
            "client.name",
            "contact.email",
            "deal.title",
            "deal.stage",
            "deal.value",
          ] as const,
          currency: "KWD",
        },
      };
      const check = yield* ImportFile.check([rhea], input);
      assert.deepStrictEqual(check.leftOut, [
        {
          line: 2,
          reason: "bad isn't an email address, so it stays out; the rest of the row comes in.",
        },
        {
          line: 2,
          reason:
            "lots isn't an amount Avalon Flow can read, so the deal comes in without a value.",
        },
      ]);
      assert.strictEqual(check.more, 0);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
      assert.strictEqual(done.added.deals, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives only the chosen reason for a skipped client in a mixed column", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = {
        ...dealRows([
          "Skip;Ghost;in-talks;1,000;USD",
          "Acme;One;in-talks;1.25;USD",
          "Acme;Two;in-talks;1,25;EUR",
        ]),
        decisions: { clients: { r2: "skip" as const } },
      };
      const check = yield* ImportFile.check([rhea], input);
      assert.deepStrictEqual(check.leftOut, [{ line: 2, reason: "Left out, as you chose." }]);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
      assert.strictEqual(done.added.deals, 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    {
      rule: "both decimal marks after four whole digits",
      rows: ["1234,500;KWD", "1,234.50;USD", "12,500;KWD"],
      expected: [["KWD", 1_234_500], ["USD", 123_450], null],
    },
    {
      rule: "a decimal comma versus yen and dollars",
      rows: ["EUR 250,50;", "JPY 1,000;", "USD 12,500;"],
      expected: [["EUR", 25_050], null, null],
    },
    {
      rule: "a later decimal comma versus whole dollars",
      rows: ["USD 1,000;", "USD 2,000;", "EUR 99,50;"],
      expected: [null, null, ["EUR", 9_950]],
    },
    {
      rule: "a decimal point versus yen",
      rows: ["USD 250.50;", "JPY 1.000;"],
      expected: [["USD", 25_050], null],
    },
    {
      rule: "a leading zero proves a decimal comma",
      rows: ["0,125;KWD", "12,500;KWD", "12,500;USD"],
      expected: [["KWD", 125], ["KWD", 12_500], null],
    },
    {
      rule: "leading zeros prove both decimal marks",
      rows: ["0,125;KWD", "0.500;KWD", "1,000;USD", "12.500;KWD"],
      expected: [["KWD", 125], ["KWD", 500], null, null],
    },
  ] as const)("leaves out conflicting amounts: $rule", ({ rows, expected }) =>
    Effect.gen(function* () {
      yield* seed;
      const input = amounts(rows);
      const check = yield* ImportFile.check([rhea], input);
      assert.isTrue(check.ready);
      assert.isNotTrue(check.asks.decimalMark);
      assert.isUndefined(check.asks.amountExamples);
      const saved = expected.flatMap((value, i) =>
        value === null ? [] : [{ title: `Order ${i + 1}`, currency: value[0], minor: value[1] }],
      );
      assert.strictEqual(check.will.deals, saved.length);
      assert.deepStrictEqual(
        check.leftOut.map(({ line }) => line),
        expected.flatMap((value, i) => (value === null ? [i + 2] : [])),
      );
      for (const { line, reason } of check.leftOut)
        assert.include(reason, `“${rows[line! - 2]!.split(";")[0]}”`);
      const chosen = yield* ImportFile.check([rhea], {
        ...input,
        mapping: { ...input.mapping, decimalMark: "." },
      });
      assert.deepStrictEqual(chosen.leftOut, check.leftOut);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
      assert.deepStrictEqual(yield* importedAmounts, saved);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    {
      rule: "currency precision without column evidence",
      rows: [
        "USD 1,000;",
        "USD 12,500;",
        "INR 50,000;",
        "JPY 1,000;",
        "KWD 12.500;",
        // Leading zeros are decimal evidence, so keep them in their own source column.
        ";;KWD 0.500",
        ";;0,125",
        ";;USD 0.500",
      ],
      expected: [
        ["USD", 100_000],
        ["USD", 1_250_000],
        ["INR", 5_000_000],
        ["JPY", 1_000],
        ["KWD", 12_500],
        ["KWD", 500],
        ["KWD", 125],
        ["USD", 50],
      ],
    },
    {
      rule: "space grouping before a decimal comma",
      rows: ["1 234,500;KWD", "12,500;KWD"],
      expected: [
        ["KWD", 1_234_500],
        ["KWD", 12_500],
      ],
    },
    {
      rule: "apostrophe grouping before a decimal comma",
      rows: ["1'234,500;KWD", "12,500;KWD"],
      expected: [
        ["KWD", 1_234_500],
        ["KWD", 12_500],
      ],
    },
    {
      rule: "Indian, western and apostrophe grouping",
      rows: ["1,23,456;INR", "1,23,456.78;INR", "1,000,000;USD", "CHF 1'234.50;"],
      expected: [
        ["INR", 12_345_600],
        ["INR", 12_345_678],
        ["USD", 100_000_000],
        ["CHF", 123_450],
      ],
    },
    {
      rule: "a grouping point consistent with a decimal comma",
      rows: ["EUR 250,50;", "EUR 1.000;", "1.000.000;EUR", "EUR 1 234,50;"],
      expected: [
        ["EUR", 25_050],
        ["EUR", 100_000],
        ["EUR", 100_000_000],
        ["EUR", 123_450],
      ],
    },
    {
      rule: "a decimal point later in the column",
      rows: ["1,000;USD", "12,500;KWD", "250.50;USD"],
      expected: [
        ["USD", 100_000],
        ["KWD", 12_500_000],
        ["USD", 25_050],
      ],
    },
    {
      rule: "a decimal comma in a grouped amount",
      rows: ["1.234,50;USD", "12.500;USD", "12.500;KWD", "12,500;KWD", "1.234,500;KWD"],
      expected: [
        ["USD", 123_450],
        ["USD", 1_250_000],
        ["KWD", 12_500_000],
        ["KWD", 12_500],
        ["KWD", 1_234_500],
      ],
    },
    {
      rule: "repeated grouping marks",
      rows: ["1,234,567;USD", "12,500;KWD"],
      expected: [
        ["USD", 123_456_700],
        ["KWD", 12_500_000],
      ],
    },
    {
      rule: "four fractional digits",
      rows: ["250,5000;USD", "12,500;KWD"],
      expected: [
        ["USD", 25_050],
        ["KWD", 12_500],
      ],
    },
    {
      // A text marker or a stray space is not grouping: no evidence, and never a thousandth.
      rule: "stray apostrophes and spaces",
      rows: [
        "'12,500;USD",
        "12,500;USD",
        "'1,000;JPY",
        "1, 000;USD",
        "1 2,500;USD",
        "12,500';USD",
        "'1.000;EUR",
        "1. 000;EUR",
      ],
      expected: [
        ["USD", 1_250_000],
        ["USD", 1_250_000],
        ["JPY", 1_000],
        ["USD", 100_000],
        ["USD", 1_250_000],
        ["USD", 1_250_000],
        ["EUR", 100_000],
        ["EUR", 100_000],
      ],
    },
  ])("imports amounts without a question using $rule", ({ rows, expected }) =>
    Effect.gen(function* () {
      yield* seed;
      const input = amounts(rows);
      const check = yield* ImportFile.check([rhea], input);
      assert.isTrue(check.ready);
      assert.isNotTrue(check.asks.decimalMark);
      assert.isUndefined(check.asks.amountExamples);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, []);
      assert.deepStrictEqual(
        yield* importedAmounts,
        expected.map(([currency, minor], i) => ({
          title: `Order ${i + 1}`,
          currency,
          minor,
        })),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves out ambiguous deals from a mixed column but imports the clear amounts", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = amounts([
        "1,234.50;USD",
        "1.234,50;USD",
        "USD 1,000;",
        "12.500;KWD",
        "0,125;KWD",
      ]);
      const check = yield* ImportFile.check([rhea], input);
      assert.isTrue(check.ready);
      assert.isNotTrue(check.asks.decimalMark);
      assert.isUndefined(check.asks.amountExamples);
      assert.strictEqual(check.will.deals, 3);
      assert.deepStrictEqual(
        check.leftOut.map((one) => one.line),
        [4, 5],
      );
      assert.include(check.leftOut[0]!.reason, "USD 1,000");
      assert.include(check.leftOut[1]!.reason, "12.500");
      const withChoice = yield* ImportFile.check([rhea], {
        ...input,
        mapping: { ...input.mapping, decimalMark: "," },
      });
      assert.deepStrictEqual(withChoice.leftOut, check.leftOut);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, check.leftOut);
      assert.deepStrictEqual(yield* importedAmounts, [
        { title: "Order 1", currency: "USD", minor: 123_450 },
        { title: "Order 2", currency: "USD", minor: 123_450 },
        { title: "Order 5", currency: "KWD", minor: 125 },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps evidence in its own source column even with a choice", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = {
        orgId,
        file: fileOf(
          "Company;Deal;Stage;Amount;Other;Currency\n" +
            "Invented Horizon;First;in-talks;1,25;;USD\n" +
            "Invented Horizon;Second;in-talks;12,500;;KWD\n" +
            "Invented Horizon;Third;in-talks;;1.25;USD\n" +
            "Invented Horizon;Fourth;in-talks;;12,500;KWD\n",
        ),
        mapping: {
          columns: [
            "client.name",
            "deal.title",
            "deal.stage",
            "deal.value",
            "deal.value",
            "deal.currency",
          ] as const,
          decimalMark: "." as const,
        },
      };
      const check = yield* ImportFile.check([rhea], input);
      assert.isTrue(check.ready);
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, []);
      assert.deepStrictEqual(yield* importedAmounts, [
        { title: "First", currency: "USD", minor: 125 },
        { title: "Fourth", currency: "KWD", minor: 12_500_000 },
        { title: "Second", currency: "KWD", minor: 12_500 },
        { title: "Third", currency: "USD", minor: 125 },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts a deal even while asking about its value", () =>
    Effect.gen(function* () {
      yield* seed;
      const check = yield* ImportFile.check([rhea], amounts(["KWD 12,500;"]));
      assert.isTrue(check.asks.decimalMark);
      assert.strictEqual(check.will.deals, 1);
      assert.deepStrictEqual(check.leftOut, []);
      // A spreadsheet's text marker doesn't settle the question.
      const marked = yield* ImportFile.check([rhea], amounts(["'12,500;KWD"]));
      assert.isTrue(marked.asks.decimalMark);
      assert.strictEqual(marked.will.deals, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([".", ","] as const)(
    "applies the chosen decimal mark %s only to unresolved amounts",
    (decimalMark) =>
      Effect.gen(function* () {
        yield* seed;
        const input = amounts(["12,500;KWD", "JPY 1,000;", "KWD 12.500;", ";;0,125"]);
        const check = yield* ImportFile.check([rhea], input);
        assert.isFalse(check.ready);
        assert.isTrue(check.asks.decimalMark);
        const apply = { ...input, ...reviewed(check) };
        assert.include(yield* refusal(ImportFile.apply([rhea], apply)), "invalid_state");
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(
          yield* sql`SELECT title FROM avalon_records WHERE org_id=${orgId} AND title='Invented Horizon'`,
          [],
        );
        const resolved = { ...apply, mapping: { ...input.mapping, decimalMark } };
        const checked = yield* ImportFile.check([rhea], resolved);
        assert.isTrue(checked.ready);
        assert.deepStrictEqual(checked.asks.amountExamples, check.asks.amountExamples);
        assert.include(yield* refusal(ImportFile.apply([rhea], resolved)), "Check the file again");
        const done = yield* ImportFile.apply([rhea], { ...resolved, ...reviewed(checked) });
        assert.deepStrictEqual(done.leftOut, []);
        assert.deepStrictEqual(yield* importedAmounts, [
          { title: "Order 1", currency: "KWD", minor: decimalMark === "." ? 12_500_000 : 12_500 },
          { title: "Order 2", currency: "JPY", minor: 1_000 },
          { title: "Order 3", currency: "KWD", minor: 12_500 },
          { title: "Order 4", currency: "KWD", minor: 125 },
        ]);
        assert.deepStrictEqual(check.asks.amountExamples, [
          {
            line: 2,
            source: "12,500",
            dot: formatAvalonMoney(12_500_000, "KWD", { cents: "always" }),
            comma: formatAvalonMoney(12_500, "KWD", { cents: "always" }),
          },
        ]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("offers only the existing vendor or skip when the vendor name matches", () =>
    Effect.gen(function* () {
      yield* seed;
      const name = "Invented Seaside Tools";
      const vendor = yield* Clients.createParty([rhea], {
        orgId,
        name,
        kind: "vendor",
        clientRequestId: "first",
      });
      const input = {
        orgId,
        file: fileOf(`Company,Kind,Contact\n${name},Vendor,Sam\n`),
        mapping: { columns: ["client.name", "client.kind", "contact.name"] as const },
      };
      const check = yield* ImportFile.check([rhea], input);
      assert.strictEqual(check.matches[0]?.key, vendor.key);
      const chosen = { ...input, decisions: { clients: { r2: "new" as const } } };
      assert.isNotTrue(check.matches[0]?.canCreate);
      assert.include(yield* refusal(ImportFile.check([rhea], chosen)), "invalid_state");
      assert.include(
        yield* refusal(ImportFile.apply([rhea], { ...chosen, ...reviewed(check) })),
        "invalid_state",
      );
      const done = yield* ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      assert.deepStrictEqual(done.leftOut, []);
      assert.strictEqual(done.added.clients, 0);
      assert.strictEqual(done.added.contacts, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([{ same: "vendor" }, { same: "one client" }, { same: "two clients" }])(
    "keeps contacts and deals with the approved new client despite a matching name ($same)",
    ({ same }) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const name = "Seaside Tools";
        const first = yield* Clients.createParty([rhea], {
          orgId,
          name,
          kind: same === "vendor" ? "vendor" : "client",
          clientRequestId: "first",
        });
        if (same === "two clients")
          yield* Clients.createParty([rhea], {
            orgId,
            name,
            distinctFrom: first.key,
            clientRequestId: "second",
          });
        const mapping: AvalonImportMapping = {
          columns: ["client.name", "contact.name", "contact.email", "deal.title", "deal.stage"],
        };
        const input = {
          orgId,
          file: fileOf(
            "Company,Person,Email,Deal,Stage\nSeaside Tools,Sam,sam@seaside.example,Launch,in-talks\n",
          ),
          mapping,
        };
        const check = yield* ImportFile.check([rhea], input);
        if (same === "one client") {
          assert.deepInclude(check.matches[0], {
            key: first.key,
            decision: "same",
            canCreate: true,
          });
          assert.strictEqual(check.matched, 1);
          assert.strictEqual(check.will.clients, 0);
        } else assert.deepStrictEqual(check.matches, []);
        if (same === "two clients") assert.strictEqual(check.decide[0]?.candidates.length, 2);
        const chosen = {
          ...input,
          batch: check.batch,
          decisions: same === "vendor" ? {} : { clients: { r2: "new" as const } },
        };
        const checked = yield* ImportFile.check([rhea], chosen);
        if (same === "one client") assert.strictEqual(checked.matches[0]?.decision, "new");
        assert.strictEqual(checked.matched, 0);
        const applying = { ...chosen, ...reviewed(checked) };
        const result = yield* ImportFile.apply([rhea], applying);
        const links = yield* sql`SELECT child.title, parent.category, parent.origin_key AS origin
          FROM avalon_records child JOIN avalon_records parent
            ON parent.org_id = child.org_id AND parent.record_id = child.party_id
          WHERE child.org_id = ${orgId} AND parent.title = ${name} ORDER BY child.title`;
        const origin = `import:${check.batch}:client:r2`;
        assert.deepStrictEqual(links, [
          { title: "Launch", category: "client", origin },
          { title: "Sam", category: "client", origin },
        ]);
        assert.deepStrictEqual(result.added, { clients: 1, contacts: 1, deals: 1, prospects: 0 });
        assert.deepStrictEqual(checked.will, result.added);
        assert.deepStrictEqual((yield* ImportFile.apply([rhea], applying)).added, {
          clients: 0,
          contacts: 0,
          deals: 0,
          prospects: 0,
        });
        yield* sql`UPDATE avalon_records SET title = 'Other' WHERE org_id = ${orgId} AND origin_key = ${origin}`;
        assert.include(
          yield* refusal(ImportFile.apply([rhea], applying)),
          "Review the previous import",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["one left", "none left", "exact replaced", "new now matches"])(
    "refuses a changed client identity between check and apply (%s)",
    (change) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const name = "Seaside Tools";
        const first = yield* Clients.createParty([rhea], { orgId, name, clientRequestId: "first" });
        const another = Clients.createParty([rhea], {
          orgId,
          name,
          distinctFrom: first.key,
          clientRequestId: "second",
        });
        const choose = change === "one left" || change === "none left";
        if (choose) yield* another;
        if (change === "new now matches")
          yield* sql`UPDATE avalon_records SET title = 'Other' WHERE org_id = ${orgId} AND key = ${first.key}`;
        const input = {
          orgId,
          file: fileOf("Company,Contact,Deal,Stage\nSeaside Tools,Sam,Launch,in-talks\n"),
          mapping: {
            columns: ["client.name", "contact.name", "deal.title", "deal.stage"] as const,
          },
        };
        const decisions = choose ? { clients: { r2: first.key } } : {};
        const check = yield* ImportFile.check([rhea], { ...input, decisions });
        assert.isTrue(check.ready);
        if (choose)
          assert.include(
            check.decide[0]!.candidates.map((one) => one.key),
            first.key,
          );
        else if (change === "exact replaced") assert.strictEqual(check.matches[0]?.key, first.key);
        else assert.strictEqual(check.will.clients, 1);
        if (change === "exact replaced" || change === "new now matches") yield* another;
        if (change === "none left")
          yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE org_id = ${orgId} AND title = ${name}`;
        else if (change !== "new now matches")
          yield* sql`UPDATE avalon_records SET title = 'Other' WHERE org_id = ${orgId} AND key = ${first.key}`;
        const outcome = yield* ImportFile.apply([rhea], {
          ...input,
          ...reviewed(check),
          decisions,
        }).pipe(Effect.result);
        const writes = yield* sql`SELECT r.title, p.key AS parent FROM avalon_records r
          LEFT JOIN avalon_records p ON p.org_id = r.org_id AND p.record_id = r.party_id
          WHERE r.org_id = ${orgId} AND r.origin_key LIKE ${`import:${check.batch}:%`} ORDER BY r.title`;
        assert.deepStrictEqual(writes, []);
        assert.strictEqual(outcome._tag, "Failure");
        if (outcome._tag === "Failure")
          assert.include(outcome.failure.message, "Check the file again");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("only applies the confirmed client key and keeps it on a retry", () =>
    Effect.gen(function* () {
      const { kestrel } = yield* seed;
      const name = "Invented Kestrel Freight";
      const second = yield* Clients.createParty([rhea], {
        orgId,
        name,
        distinctFrom: kestrel,
        clientRequestId: "second",
      });
      const input = {
        orgId,
        file: fileOf(`Company,Contact,Deal,Stage\n${name},Sam,Launch,in-talks\n`),
        mapping: { columns: ["client.name", "contact.name", "deal.title", "deal.stage"] as const },
        decisions: { clients: { r2: second.key } },
      };
      const check = yield* decodeCheck(yield* ImportFile.check([rhea], input));
      assert.strictEqual(check.decide[0]?.decision, second.key);
      const apply = yield* decodeApply({ ...input, ...reviewed(check) });
      assert.include(
        yield* refusal(ImportFile.apply([rhea], { ...input, batch: check.batch })),
        "Update Avalon Flow",
      );
      assert.include(
        yield* refusal(
          ImportFile.apply([rhea], {
            ...apply,
            decisions: { clients: { r2: kestrel } },
          }),
        ),
        "Check the file again",
      );
      const actual = yield* ImportFile.apply([rhea], apply);
      assert.deepStrictEqual(actual.added, { clients: 0, prospects: 0, contacts: 1, deals: 1 });
      const retry = yield* ImportFile.apply([rhea], apply);
      assert.deepStrictEqual(retry.added, { clients: 0, prospects: 0, contacts: 0, deals: 0 });
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT r.title, p.key AS parent FROM avalon_records r
        JOIN avalon_records p ON p.org_id = r.org_id AND p.record_id = r.party_id
        WHERE r.org_id = ${orgId} AND r.origin_key LIKE ${`import:${check.batch}:%`} ORDER BY r.title`,
        [
          { title: "Launch", parent: second.key },
          { title: "Sam", parent: second.key },
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finds each same name by the title index as it did without it", () =>
    Effect.gen(function* () {
      const { kestrel, orbit } = yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const decisions = {
        clients: { r2: kestrel, r3: orbit, r5: "new" as const },
        stages: { negotiation: "deciding" },
      };
      const first = fileOf(csvText);
      const firstCheck = yield* ImportFile.check([rhea], {
        orgId,
        file: first,
        mapping: mapping(ready),
        decisions,
      });
      yield* ImportFile.apply([rhea], {
        orgId,
        file: first,
        mapping: mapping(ready),
        decisions,
        ...reviewed(firstCheck),
      });
      // Names Avalon has in another case, a contact and a deal at their client, a deal's name at
      // another client, and one deal twice in the file.
      const again = fileOf(
        `${HEADERS}\n${[
          "INVENTED HARBOUR TILES,,OdA DaHl,,,,,SHOWROOM REFIT,500,In talks,01/05/2026,,",
          "invented kestrel freight,,LARS HOLM,,,,,Second site,100,In talks,01/05/2026,,",
          "Invented Fjord Mills,Prospect,Ivo Lind,ivo@fjordmills.example,,,,Second Site,100,In talks,01/05/2026,,",
          "Invented Fjord Mills,,,,,,,second site,100,In talks,01/05/2026,,",
        ].join("\n")}\n`,
        "again.csv",
      );
      const check = ImportFile.check([rhea], { orgId, file: again, mapping: mapping(ready) });
      const indexed = yield* check;
      yield* sql`DROP INDEX idx_avalon_records_title`;
      assert.deepStrictEqual(yield* check, indexed);
      assert.deepStrictEqual(indexed.will, { prospects: 1, clients: 0, contacts: 1, deals: 0 });
      assert.deepStrictEqual(
        indexed.matches.map((one) => [one.name, one.by]),
        [
          ["INVENTED HARBOUR TILES", "name"],
          ["invented kestrel freight", "name"],
        ],
      );
      assert.deepStrictEqual(
        indexed.leftOut.map((one) => [one.line, one.reason]),
        [
          [2, "There is already a deal named SHOWROOM REFIT: DL-1."],
          [3, "There is already a deal named Second site: DL-2."],
          [4, "There is already a deal named Second Site: DL-2."],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("imports only the reviewed deal when a skipped stage becomes known", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const input = {
        orgId,
        file: fileOf(
          "Company,Deal,Stage\nInvented Kestrel Freight,Do not import,Unlisted\nInvented Orbit Dental,Keep,in-talks\n",
        ),
        mapping: { columns: ["client.name", "deal.title", "deal.stage"] as const },
        decisions: { stages: { unlisted: "skip" } },
      };
      const checked = yield* ImportFile.check([rhea], input);
      assert.isTrue(checked.ready);
      assert.strictEqual(checked.will.deals, 1);
      assert.deepStrictEqual(checked.leftOut, [
        { line: 2, reason: "Left out, as you chose for its stage." },
      ]);
      const current = yield* Deals.stages([rhea], { orgId });
      yield* Deals.setStages([rhea], {
        orgId,
        rev: current.rev,
        stages: [...current.stages.map(({ id, name }) => ({ id, name })), { name: "Unlisted" }],
      });
      const result = yield* ImportFile.apply(
        [rhea],
        yield* decodeApply({ ...input, ...reviewed(yield* decodeCheck(checked)) }),
      );
      const persisted = yield* sql`SELECT title FROM avalon_records WHERE org_id = ${orgId}
        AND register_id = 'deals' ORDER BY title`;
      assert.deepStrictEqual(persisted, [{ title: "Keep" }]);
      assert.deepStrictEqual(result.added, checked.will);
      assert.deepStrictEqual(result.leftOut, checked.leftOut);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a reviewed conflict out even when a different deal now conflicts", () =>
    Effect.gen(function* () {
      yield* seed;
      const company = "Invented Kestrel Freight";
      const file = (titles: string[]) => ({
        orgId,
        file: fileOf(
          "Company,Deal,Stage\n" + titles.map((title) => `${company},${title},in-talks\n`).join(""),
        ),
        mapping: { columns: ["client.name", "deal.title", "deal.stage"] as const },
      });
      const prior = file(["First"]);
      const first = yield* ImportFile.check([rhea], prior);
      yield* ImportFile.apply([rhea], { ...prior, ...reviewed(first) });
      const input = file(["First", "Second"]);
      const check = yield* ImportFile.check([rhea], input);
      assert.strictEqual(check.will.deals, 1);
      assert.strictEqual(check.leftOut[0]?.line, 2);
      const other = file(["Second"]);
      const second = yield* ImportFile.check([rhea], other);
      yield* ImportFile.apply([rhea], { ...other, ...reviewed(second) });
      const apply = ImportFile.apply([rhea], { ...input, ...reviewed(check) });
      const fewer = yield* apply;
      assert.strictEqual(fewer.added.deals, 0);
      assert.deepStrictEqual(
        fewer.leftOut.map((row) => row.line),
        [2, 3],
      );
      yield* ImportFile.undo([rhea], { orgId, batch: first.batch });
      assert.strictEqual((yield* apply).added.deals, 0);
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT title FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'deals'`,
        [{ title: "Second" }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fills the reviewed contact by id after a namesake takes their old name", () =>
    Effect.gen(function* () {
      const { kestrel } = yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const add = (id: string) =>
        Clients.createContact([rhea], {
          orgId,
          party: kestrel,
          name: "Sam",
          email: id + "@example.test",
          clientRequestId: id,
        });
      const original = yield* add("old-contact");
      const input = {
        orgId,
        file: fileOf("Company,Contact,Phone\nInvented Kestrel Freight,Sam,90000001\n"),
        mapping: { columns: ["client.name", "contact.name", "contact.phone"] as const },
      };
      const checked = yield* ImportFile.check([rhea], input);
      assert.isTrue(checked.ready);
      yield* Clients.updateContact([rhea], {
        orgId,
        key: original.key,
        rev: original.rev,
        name: "Sam Jones",
      });
      const replacement = yield* add("new-contact");
      const result = yield* ImportFile.apply(
        [rhea],
        yield* decodeApply({ ...input, ...reviewed(yield* decodeCheck(checked)) }),
      );
      const persisted =
        yield* sql`SELECT key, json_extract(fields_json,'$.phone') AS phone FROM avalon_records
        WHERE org_id = ${orgId} AND key IN (${original.key}, ${replacement.key}) ORDER BY key`;
      assert.deepStrictEqual(persisted, [
        { key: original.key, phone: "90000001" },
        { key: replacement.key, phone: null },
      ]);
      assert.strictEqual(result.filled, 1);
      const fresh = yield* ImportFile.check([rhea], input);
      yield* Clients.createParty([rhea], {
        orgId,
        name: "Invented Hawthorn",
        clientRequestId: "unrelated",
      });
      const apply = ImportFile.apply([rhea], { ...input, ...reviewed(fresh) });
      assert.strictEqual((yield* apply).filled, 1);
      assert.strictEqual((yield* apply).filled, 0);
      // Neither review fills its target twice.
      assert.strictEqual(
        (yield* ImportFile.apply([rhea], { ...input, ...reviewed(checked) })).filled,
        0,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("imports the rest when the reviewed contact is gone", () =>
    Effect.gen(function* () {
      const { kestrel } = yield* seed;
      const original = yield* Clients.createContact([rhea], {
        orgId,
        party: kestrel,
        name: "Sam",
        clientRequestId: "sam",
      });
      const input = {
        orgId,
        file: fileOf(
          "Company,Contact,Phone\nInvented Kestrel Freight,Sam,90000001\nInvented Orbit Dental,Lee,90000002\n",
        ),
        mapping: { columns: ["client.name", "contact.name", "contact.phone"] as const },
      };
      const checked = yield* ImportFile.check([rhea], input);
      yield* Clients.updateContact([rhea], {
        orgId,
        key: original.key,
        rev: original.rev,
        active: false,
      });
      const result = yield* ImportFile.apply([rhea], { ...input, ...reviewed(checked) });
      assert.strictEqual(result.added.contacts, 1);
      assert.strictEqual(result.filled, 0);
      assert.include(result.leftOut[0]!.reason, "Sam");
      assert.include(result.receipt!, "Imported 1. Left out 1: Sam");
      assert.strictEqual(result.leftOut[0]!.line, 2);
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT title FROM avalon_records WHERE org_id=${orgId} AND register_id='contacts' AND origin_key LIKE ${"import:" + checked.batch + ":%"}`,
        [{ title: "Lee" }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the phone fields the review left out while filling another field", () =>
    Effect.gen(function* () {
      const { kestrel } = yield* seed;
      const original = yield* Clients.createContact([rhea], {
        orgId,
        party: kestrel,
        name: "Sam",
        phone: "90000003",
        clientRequestId: "sam",
      });
      const input = {
        orgId,
        file: fileOf("Company,Contact,Phone,Role\nInvented Kestrel Freight,Sam,90000001,Buyer\n"),
        mapping: {
          columns: ["client.name", "contact.name", "contact.phone", "contact.role"] as const,
        },
      };
      const checked = yield* ImportFile.check([rhea], input);
      assert.include(checked.matches[0]!.kept, "Sam's phone");
      yield* Clients.updateContact([rhea], {
        orgId,
        key: original.key,
        rev: original.rev,
        phone: null,
      });
      const result = yield* ImportFile.apply([rhea], { ...input, ...reviewed(checked) });
      assert.strictEqual(result.filled, 1);
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT json_extract(fields_json,'$.phone') AS phone, json_extract(fields_json,'$.role') AS role
        FROM avalon_records WHERE org_id=${orgId} AND key=${original.key}`,
        [{ phone: null, role: "Buyer" }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("imports the rest when the reviewed stage disappears", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = {
        orgId,
        file: fileOf(
          "Company,Deal,Stage\nInvented Kestrel Freight,Pilot,proposal\nInvented Orbit Dental,Keep,in-talks\n",
        ),
        mapping: { columns: ["client.name", "deal.title", "deal.stage"] as const },
      };
      const checked = yield* ImportFile.check([rhea], input);
      assert.strictEqual(checked.will.deals, 2);
      const current = yield* Deals.stages([rhea], { orgId });
      yield* Deals.setStages([rhea], {
        orgId,
        rev: current.rev,
        stages: current.stages.filter((one) => one.id !== "proposal"),
      });
      const result = yield* ImportFile.apply([rhea], { ...input, ...reviewed(checked) });
      assert.strictEqual(result.added.deals, 1);
      assert.include(result.leftOut[0]!.reason, "stage");
      assert.include(result.receipt!, "Imported 1. Left out 1: Pilot");
      assert.strictEqual(result.leftOut[0]!.line, 2);
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT title FROM avalon_records WHERE org_id=${orgId} AND register_id='deals'`,
        [{ title: "Keep" }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "checks and imports clients, but counts their deals as left out while Deals is off",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const input = {
          orgId,
          file: fileOf("Company,Deal,Stage,Value\nInvented Alder,First order,in-talks,EUR 110\n"),
          mapping: { columns: ["client.name", "deal.title", "deal.stage", "deal.value"] as const },
        };
        const on = yield* ImportFile.check([rhea], input);
        assert.strictEqual(on.will.deals, 1);
        const shell = yield* AvalonShell.AvalonShell;
        yield* shell.set(orgId, ownerId, 0, [{ id: "deals", on: false }]);
        const checked = yield* ImportFile.check([rhea], input);
        assert.isTrue(checked.ready);
        assert.strictEqual(checked.will.deals, 0);
        assert.deepStrictEqual(checked.leftOut, [
          { line: 2, reason: "Deals is turned off for this company." },
        ]);
        const applied = yield* ImportFile.apply([rhea], { ...input, ...reviewed(on) });
        assert.deepStrictEqual(applied.added, { ...on.will, deals: 0 });
        assert.deepStrictEqual(applied.leftOut, checked.leftOut);
        assert.deepStrictEqual(
          yield* sql`SELECT register_id AS list FROM avalon_records WHERE org_id = ${orgId}
          AND title IN ('Invented Alder', 'First order') ORDER BY register_id`,
          [{ list: "clients" }],
        );
        yield* shell.set(orgId, ownerId, 1, [{ id: "deals", on: true }]);
        assert.strictEqual(
          (yield* ImportFile.apply([rhea], { ...input, ...reviewed(on) })).added.deals,
          1,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("imports dotless and punctuated addresses while reporting a refused address", () =>
    Effect.gen(function* () {
      yield* seed;
      const input = {
        orgId,
        file: fileOf(
          "Company,Contact name,E-mail\nTidewater Freight,Rhea, rhea@team ;rhea(ops)@team.example;rhea:ops@team.example;rhea at team\n",
        ),
        mapping: { columns: ["client.name", "contact.name", "contact.email"] as const },
      };
      const checked = yield* ImportFile.check([rhea], input);
      assert.deepStrictEqual(checked.leftOut, [
        {
          line: 2,
          reason:
            "rhea at team isn't an email address, so it stays out; the rest of the row comes in.",
        },
      ]);
      const applied = yield* ImportFile.apply([rhea], { ...input, ...reviewed(checked) });
      assert.strictEqual(applied.added.contacts, 1);
      assert.deepStrictEqual(applied.leftOut, checked.leftOut);
      const sql = yield* SqlClient.SqlClient;
      const [contact] = yield* sql<{
        fields: string;
      }>`SELECT fields_json AS fields FROM avalon_records
        WHERE org_id = ${orgId} AND register_id = 'contacts' AND title = 'Rhea'`;
      assert.deepStrictEqual(JSON.parse(contact!.fields), {
        email: "rhea@team",
        emails: ["rhea@team", "rhea(ops)@team.example", "rhea:ops@team.example"],
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    { stored: "zoya@team", incoming: "meera@team", match: false },
    { stored: "arjun@gmail", incoming: "ravi@gmail", match: false },
    { stored: "zoya@team", incoming: "zoya@team", match: true },
  ])(
    "checks unnamed CSV rows with dotless emails ($incoming, stored $stored)",
    ({ stored, incoming, match }) =>
      Effect.gen(function* () {
        const { kestrel } = yield* seed;
        yield* Clients.createContact([rhea], {
          orgId,
          party: kestrel,
          name: "Contact at Invented Kestrel Freight",
          email: stored,
          clientRequestId: stored,
        });
        const checked = yield* ImportFile.check([rhea], {
          orgId,
          file: fileOf(`Company,Contact name,E-mail\n,Contact,${incoming}\n`),
          mapping: { columns: ["client.name", "contact.name", "contact.email"] },
        });
        assert.deepStrictEqual(
          checked.matches.map(({ key, by }) => [key, by]),
          match ? [[kestrel, "email"]] : [],
        );
        assert.deepStrictEqual(
          checked.leftOut,
          match
            ? []
            : [
                {
                  line: 2,
                  reason: "This row names no client, and no client Avalon Flow has uses its email.",
                },
              ],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "imports as checked: in-file duplicates collapse, several emails and phones, deals through Deals, and a rerun changes nothing",
    () =>
      Effect.gen(function* () {
        const { kestrel, orbit } = yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const file = fileOf(csvText);
        const decisions = {
          clients: { r2: kestrel, r3: orbit, r5: "new" as const },
          stages: { negotiation: "deciding" },
        };
        const checked = yield* ImportFile.check([rhea], {
          orgId,
          file,
          mapping: mapping(ready),
          decisions,
        });
        const applied = yield* ImportFile.apply([rhea], {
          orgId,
          file,
          mapping: mapping(ready),
          decisions,
          ...reviewed(checked),
        });
        assert.deepStrictEqual(applied.added, { prospects: 3, clients: 1, contacts: 4, deals: 2 });
        assert.strictEqual(applied.matched, 3);
        assert.strictEqual(applied.filled, 1);
        assert.deepStrictEqual(applied.noticed, { noNextStep: 2, datesPassed: 2 });

        const harbour = yield* sql<{ recordId: string; category: string; owner: string }>`SELECT
          record_id AS "recordId", category, owner_id AS owner FROM avalon_records
        WHERE org_id = ${orgId} AND register_id = 'clients' AND title = 'Invented Harbour Tiles'`;
        assert.deepStrictEqual(
          harbour.map((one) => [one.category, one.owner]),
          [["prospect", "zoya"]],
        );
        const people = yield* sql<{ client: string; name: string; fields: string }>`SELECT
          p.title AS client, c.title AS name, c.fields_json AS fields FROM avalon_records c
          JOIN avalon_records p ON p.org_id = c.org_id AND p.record_id = c.party_id
        WHERE c.org_id = ${orgId} AND c.register_id = 'contacts' AND p.title LIKE '%Harbour Tiles%'
        ORDER BY c.title`;
        assert.deepStrictEqual(
          people.map((one) => [one.client, one.name, JSON.parse(one.fields)]),
          [
            [
              "Invented Harbour Tiles",
              "Oda Dahl",
              {
                email: "oda@harbourtiles.example",
                phones: ["+47 900 00 001", "+47 900 00 002"],
                phone: "+47 900 00 001",
              },
            ],
            [
              "Harbour Tiles Holdings",
              "Per Dahl",
              {
                email: "per@harbourtiles.example",
                emails: [
                  "per@harbourtiles.example",
                  "sales@harbourtiles.example",
                  "per.dahl@harbourtiles.example",
                ],
                phone: "+47 900 00 003",
                phones: ["+47 900 00 003", "+47 900 00 004"],
              },
            ],
          ],
        );
        const deals = yield* sql<{
          title: string;
          fields: string;
          owner: string;
          dueAt: number;
        }>`SELECT
          title, fields_json AS fields, owner_id AS owner, due_at AS "dueAt" FROM avalon_records
        WHERE org_id = ${orgId} AND register_id = 'deals' ORDER BY title`;
        assert.deepStrictEqual(
          deals.map((one) => [
            one.title,
            JSON.parse(one.fields).stage,
            JSON.parse(one.fields).value,
            one.owner,
            dayIn(one.dueAt, ZONE),
          ]),
          [
            // Its owner is no one Avalon knows, so whoever imported it.
            ["Second site", "in-talks", { minor: 240000, currency: "EUR" }, "rhea", "2026-04-05"],
            [
              "Showroom refit",
              "deciding",
              { minor: 1800000, currency: "EUR" },
              "zoya",
              "2026-04-03",
            ],
          ],
        );
        // Kestrel had no address: it gains the file's, and keeps everything it had.
        const [kestrelRow] = yield* sql<{
          fields: string;
        }>`SELECT fields_json AS fields FROM avalon_records
        WHERE org_id = ${orgId} AND key = ${kestrel}`;
        assert.strictEqual(JSON.parse(kestrelRow!.fields).address, "Harbour Road 1");

        const count = sql<{ n: number; rev: number }>`SELECT COUNT(*) AS n, SUM(rev) AS rev
        FROM avalon_records WHERE org_id = ${orgId}`;
        const before = yield* count;
        const again = yield* ImportFile.apply([rhea], {
          orgId,
          file,
          mapping: mapping(ready),
          decisions,
          ...reviewed(checked),
        });
        assert.deepStrictEqual(
          [again.added, again.filled],
          [{ prospects: 0, clients: 0, contacts: 0, deals: 0 }, 0],
        );
        assert.deepStrictEqual(yield* count, before);
        const rechecked = yield* ImportFile.check([rhea], {
          orgId,
          file,
          mapping: mapping(ready),
          decisions,
        });
        assert.deepStrictEqual(rechecked.will, { prospects: 0, clients: 0, contacts: 0, deals: 0 });
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "undo takes away what the batch added and empties what it filled, refusing what changed since",
    () =>
      Effect.gen(function* () {
        const { kestrel, orbit } = yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const file = fileOf(
          "Company,Contact name,E-mail,Address,Notes\nInvented Kestrel Freight,,,Harbour Road 1,\nInvented Orbit Dental,,,Quay 2,\nInvented Fjord Labs,Eli Moen,eli@fjordlabs.example,,Met at stand B12\nInvented Vika Studio,Siv Ruud,siv@vika.example,,\n",
        );
        const columns = ImportFile.proposeColumns([
          "Company",
          "Contact name",
          "E-mail",
          "Address",
          "Notes",
        ]);
        const checked = yield* ImportFile.check([rhea], { orgId, file, mapping: { columns } });
        yield* ImportFile.apply([rhea], {
          orgId,
          file,
          mapping: { columns },
          ...reviewed(checked),
        });
        // Someone changes Orbit, which the import filled, and one contact the import made.
        const [orbitRow] = yield* sql<{ rev: number }>`SELECT rev FROM avalon_records
          WHERE org_id = ${orgId} AND key = ${orbit}`;
        yield* Clients.updateParty([rhea], {
          orgId,
          key: orbit,
          notes: "Rhea's own words",
          rev: orbitRow!.rev,
        });
        const [siv] = yield* sql<{ key: string; rev: number }>`SELECT key, rev FROM avalon_records
        WHERE org_id = ${orgId} AND title = 'Siv Ruud'`;
        yield* Clients.updateContact([rhea], {
          orgId,
          key: siv!.key,
          role: "Founder",
          rev: siv!.rev,
        });

        const runs = yield* ImportFile.runs([rhea], { orgId });
        assert.deepStrictEqual(
          runs.runs.map((one) => [one.batch, one.file, one.by, one.added, one.undone]),
          [
            [
              checked.batch,
              "old-crm.csv",
              ownerId,
              { clients: 2, contacts: 2, deals: 0, other: 0 },
              null,
            ],
          ],
        );
        const undone = yield* ImportFile.undo([rhea], { orgId, batch: checked.batch });
        assert.deepStrictEqual(undone.removed, { clients: 1, contacts: 1, deals: 0, other: 0 });
        assert.strictEqual(undone.restored, 1);
        const [vika] = yield* sql<{ key: string }>`SELECT key FROM avalon_records
        WHERE org_id = ${orgId} AND title = 'Invented Vika Studio'`;
        assert.deepStrictEqual(undone.kept, [
          { key: siv!.key, reason: "someone changed it since the import" },
          { key: vika!.key, reason: `${siv!.key} uses it` },
          { key: orbit, reason: "it changed since the import filled in its address, so they stay" },
        ]);
        const address = (key: string) =>
          sql<{ address: string | null }>`SELECT json_extract(fields_json, '$.address') AS address
          FROM avalon_records WHERE org_id = ${orgId} AND key = ${key}`;
        assert.deepStrictEqual(yield* address(kestrel), [{ address: null }]);
        assert.deepStrictEqual(yield* address(orbit), [{ address: "Quay 2" }]);
        const [fjord] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_records
        WHERE org_id = ${orgId} AND title IN ('Invented Fjord Labs', 'Eli Moen')`;
        assert.strictEqual(fjord?.n, 0);
        const after = yield* ImportFile.runs([rhea], { orgId });
        assert.strictEqual(after.runs[0]?.undone?.by, ownerId);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "undo keeps a client or prospect someone logged contact with, and its contacts, and takes the rest",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const file = fileOf(
          "Company,Status,Contact name,E-mail\nInvented Fenn Bakery,,Ida Lund,ida@fenn.example\nInvented Fenn Bakery,,Ola Lund,ola@fenn.example\nInvented Tarn Optics,Prospect,Per Vik,per@tarn.example\nInvented Moss Hall,,Eva Moss,eva@moss.example\nInvented Sund Yard,,Tor Sund,tor@sund.example\n",
        );
        const columns: ReadonlyArray<AvalonImportTarget> = [
          "client.name",
          "client.kind",
          "contact.name",
          "contact.email",
        ];
        const checked = yield* ImportFile.check([rhea], { orgId, file, mapping: { columns } });
        yield* ImportFile.apply([rhea], {
          orgId,
          file,
          mapping: { columns },
          ...reviewed(checked),
        });
        const keyOf = (title: string) =>
          sql<{ key: string }>`SELECT key FROM avalon_records
            WHERE org_id = ${orgId} AND title = ${title}`.pipe(Effect.map((rows) => rows[0]?.key));
        // Each way contact reaches a client: logged and kept, logged then taken back, none.
        const cases = [
          { client: "Invented Fenn Bakery", contacts: ["Ida Lund", "Ola Lund"], touch: "logged" },
          { client: "Invented Tarn Optics", contacts: ["Per Vik"], touch: "removed" },
          { client: "Invented Moss Hall", contacts: ["Eva Moss"], touch: "none" },
          { client: "Invented Sund Yard", contacts: ["Tor Sund"], touch: "none" },
        ] as const;
        for (const one of cases) {
          if (one.touch === "none") continue;
          const logged = yield* Clients.logTouch([rhea], {
            orgId,
            party: (yield* keyOf(one.client))!,
            kind: "email",
            clientRequestId: one.client,
          });
          if (one.touch === "removed")
            yield* Clients.removeTouch([rhea], { orgId, touchId: logged.id });
        }
        // The client is kept by the contact logged with it and by its own contacts, kept with it.
        const keptWhy = yield* Effect.forEach(
          cases.filter((one) => one.touch !== "none"),
          (one) =>
            Effect.gen(function* () {
              const contacts = yield* Effect.forEach(one.contacts, keyOf);
              return [
                { key: (yield* keyOf(one.client))!, by: [...contacts, "a logged contact"] },
                ...contacts.map((key) => ({ key: key!, by: ["a logged contact"] })),
              ];
            }),
        );

        const undone = yield* ImportFile.undo([rhea], { orgId, batch: checked.batch });
        assert.deepStrictEqual(undone.removed, { clients: 2, contacts: 2, deals: 0, other: 0 });
        assert.deepStrictEqual(
          undone.kept,
          keptWhy
            .flat()
            .map(({ key, by }) => ({
              key,
              reason: `${by.join(", ")} ${by.length === 1 ? "uses" : "use"} it`,
            }))
            .toSorted((a, b) => (a.key < b.key ? -1 : 1)),
        );
        for (const one of cases)
          assert.deepStrictEqual(
            yield* Effect.forEach([one.client, ...one.contacts], keyOf).pipe(
              Effect.map((keys) => keys.map((key) => key !== undefined)),
            ),
            [one.client, ...one.contacts].map(() => one.touch !== "none"),
            one.client,
          );
        const after = yield* ImportFile.runs([rhea], { orgId });
        assert.strictEqual(after.runs[0]?.undone?.by, ownerId);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "puts each contact under the company its own row names, however alike the names and emails",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const pad = (value: number, width: number) => String(value).padStart(width, "0");
        // Every email at one domain, as a test file or a shared mail host has them.
        const person = (n: number) =>
          [`Fenvale Contact ${pad(n, 4)}`, `fenvale${pad(n, 4)}@example.invalid`] as const;
        const bring = Effect.fn("test.bring")(function* (
          text: string,
          name: string,
          columns: ReadonlyArray<AvalonImportTarget>,
        ) {
          const file = fileOf(text, name);
          const checked = yield* ImportFile.check([rhea], { orgId, file, mapping: { columns } });
          assert.isTrue(checked.ready);
          const applied = yield* ImportFile.apply([rhea], {
            orgId,
            file,
            mapping: { columns },
            ...reviewed(checked),
          });
          return { checked, applied };
        });
        const underWhom = sql<{ contact: string; client: string }>`SELECT c.title AS contact,
            p.title AS client FROM avalon_records c JOIN avalon_records p
            ON p.org_id = c.org_id AND p.record_id = c.party_id
          WHERE c.org_id = ${orgId} AND c.register_id = 'contacts' AND p.title LIKE 'Fenmere%'
          ORDER BY c.title, p.title`;

        // 5 contacts at each of 200 companies whose names differ only in their last digits.
        const first = Array.from({ length: 1_000 }, (_, index) => {
          const [contact, email] = person(index + 1);
          return { contact, email, client: `Fenmere Works ${pad(Math.floor(index / 5) + 1, 3)}` };
        });
        const one = yield* bring(
          `Name,Client,Role,Main email\n${first
            .map((row) => `${row.contact},${row.client},Buyer,${row.email}`)
            .join("\n")}\n`,
          "fenmere.csv",
          ["contact.name", "client.name", "contact.role", "contact.email"],
        );
        const made = { prospects: 0, clients: 200, contacts: 1_000, deals: 0 };
        assert.deepStrictEqual([one.checked.will, one.applied.added], [made, made]);
        assert.deepStrictEqual(
          yield* underWhom,
          first.map((row) => ({ contact: row.contact, client: row.client })),
        );

        // A second file at the same domain: new names that differ from Avalon's only in digits are
        // new companies; one Avalon has, written in another case and spacing, is that one.
        const header = "Name,Client,Role,Main email,Phone,Status,Deal,Stage";
        const second = [
          ...[201, 202, 203, 204].flatMap((company) =>
            Array.from({ length: 5 }, (_, index) => {
              const [contact, email] = person(company * 10 + index);
              const lead = index === 0 && company <= 202;
              return {
                line: `${contact},Fenmere Works ${company},Buyer,${email},,${lead && company === 201 ? "Prospect" : ""},${lead ? `Pilot ${company}` : ""},${lead ? "In talks" : ""}`,
                contact,
                client: `Fenmere Works ${company}`,
              };
            }),
          ),
          ...(["FENMERE  works 001", "Fenmere Works - 001"] as const).map((client, index) => {
            const [contact, email] = person(5_000 + index);
            return {
              line: `${contact},${client},Buyer,${email},,,,`,
              contact,
              client: "Fenmere Works 001",
            };
          }),
          // Named in words, not digits, that Avalon has nothing like.
          {
            line: `Harrow Contact,Fenmere Harrow Mills,Buyer,harrow@example.invalid,,,,`,
            contact: "Harrow Contact",
            client: "Fenmere Harrow Mills",
          },
        ];
        const two = yield* bring(
          `${header}\n${[
            ...second.map((row) => row.line),
            // No company named: with the row whose email it shares, as today.
            `,,,${person(2_021)[1]},+47 900 00 021,,,`,
            // No company and no email: left out, saying why.
            "Nobody Known,,Buyer,,,,,",
          ].join("\n")}\n`,
          "fenmere-more.csv",
          [
            "contact.name",
            "client.name",
            "contact.role",
            "contact.email",
            "contact.phone",
            "client.kind",
            "deal.title",
            "deal.stage",
          ],
        );
        const more = { prospects: 1, clients: 4, contacts: 23, deals: 2 };
        assert.deepStrictEqual([two.checked.will, two.applied.added], [more, more]);
        assert.deepStrictEqual(
          [two.checked.matches.map((match) => [match.name, match.by]), two.checked.decide],
          [[["FENMERE  works 001", "name"]], []],
        );
        assert.strictEqual(two.applied.matched, 1);
        assert.deepStrictEqual(
          two.applied.leftOut.map((left) => left.reason),
          ["This row names no client and no email, so Avalon Flow can't tell whose it is."],
        );
        assert.deepStrictEqual(
          yield* underWhom,
          [...first, ...second]
            .map((row) => ({ contact: row.contact, client: row.client }))
            .toSorted((a, b) => (a.contact < b.contact ? -1 : a.contact > b.contact ? 1 : 0)),
        );
        const [phoned] = yield* sql<{ phone: string }>`SELECT
            json_extract(fields_json, '$.phone') AS phone FROM avalon_records
          WHERE org_id = ${orgId} AND title = ${person(2_021)[0]}`;
        assert.strictEqual(phoned?.phone, "+47 900 00 021");
        const deals = yield* sql<{ deal: string; client: string; category: string }>`SELECT
            d.title AS deal, p.title AS client, p.category FROM avalon_records d JOIN avalon_records p
            ON p.org_id = d.org_id AND p.record_id = d.party_id
          WHERE d.org_id = ${orgId} AND d.register_id = 'deals' ORDER BY d.title`;
        assert.deepStrictEqual(
          deals.map((deal) => [deal.deal, deal.client, deal.category]),
          [
            ["Pilot 201", "Fenmere Works 201", "prospect"],
            ["Pilot 202", "Fenmere Works 202", "client"],
          ],
        );

        // Undo takes away exactly what the second file made.
        const undone = yield* ImportFile.undo([rhea], { orgId, batch: two.checked.batch });
        assert.deepStrictEqual(undone.removed, { clients: 5, contacts: 23, deals: 2, other: 0 });
        assert.deepStrictEqual(
          yield* underWhom,
          first.map((row) => ({ contact: row.contact, client: row.client })),
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "is the owner level's: a co-owner brings a file in, a teammate is refused at every call",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const file = fileOf("Company\nInvented Fjord Labs\n");
        const columns = ["client.name" as const];
        const checked = yield* ImportFile.check([meera], { orgId, file, mapping: { columns } });
        const applied = yield* ImportFile.apply([meera], {
          orgId,
          file,
          mapping: { columns },
          ...reviewed(checked),
        });
        assert.strictEqual(applied.added.clients, 1);
        const refused = "not_allowed: Only an owner brings a file in.";
        assert.deepStrictEqual(
          [
            yield* refusal(ImportFile.check([zoya], { orgId, file })),
            yield* refusal(
              ImportFile.apply([zoya], { orgId, file, mapping: { columns }, batch: checked.batch }),
            ),
            yield* refusal(ImportFile.undo([zoya], { orgId, batch: checked.batch })),
            yield* refusal(ImportFile.runs([zoya], { orgId })),
          ],
          [refused, refused, refused, refused],
        );
        // A different file under the checked batch's name is refused before anything is written.
        assert.strictEqual(
          yield* refusal(
            ImportFile.apply([rhea], {
              orgId,
              file: fileOf("Company\nInvented Other\n"),
              mapping: { columns },
              ...reviewed(checked),
            }),
          ),
          "invalid_state: This isn't the file you checked. Check it again before importing.",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "holds the file after its first read, for its reader only, and lets it go once imported",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const file = fileOf("Company\nInvented Fjord Labs\n");
        const mapping = { columns: ["client.name" as const] };
        const first = yield* ImportFile.check([rhea], { orgId, file });
        const upload = first.upload!;
        assert.strictEqual(upload.hash.slice(0, 16), first.batch.slice(1));
        const held = { name: file.name, upload };
        const again = yield* ImportFile.check([rhea], { orgId, file: held, mapping });
        assert.deepStrictEqual(
          [again.batch, again.upload, again.will.clients],
          [first.batch, upload, 1],
        );
        // Sent whole again, the same file keeps its id.
        assert.deepStrictEqual((yield* ImportFile.check([rhea], { orgId, file })).upload, upload);

        const gone = "not_found: Avalon Flow no longer has this file. Choose it again.";
        const notChecked =
          "invalid_state: This isn't the file you checked. Check it again before importing.";
        const wrongHash = { ...held, upload: { ...upload, hash: "0".repeat(64) } };
        assert.deepStrictEqual(
          [
            // A co-owner may import, but not with the file Rhea sent.
            yield* refusal(ImportFile.check([meera], { orgId, file: held, mapping })),
            yield* refusal(
              ImportFile.apply([meera], { orgId, file: held, mapping, batch: first.batch }),
            ),
            yield* refusal(ImportFile.check([rhea], { orgId, file: wrongHash, mapping })),
          ],
          [gone, gone, notChecked],
        );

        const applied = yield* ImportFile.apply([rhea], {
          orgId,
          file: held,
          mapping,
          ...reviewed(again),
        });
        assert.strictEqual(applied.added.clients, 1);
        assert.strictEqual(yield* refusal(ImportFile.check([rhea], { orgId, file: held })), gone);

        // An hour unused, it is gone; the file sent whole still imports.
        const next = fileOf("Company\nInvented Harbour Tiles\n");
        const later = (yield* ImportFile.check([rhea], { orgId, file: next })).upload!;
        yield* TestClock.adjust("60 minutes");
        const latest = yield* ImportFile.check([rhea], { orgId, file: next, mapping });
        assert.strictEqual(
          yield* refusal(
            ImportFile.apply([rhea], {
              orgId,
              file: { name: next.name, upload: later },
              mapping,
              ...reviewed(latest),
            }),
          ),
          gone,
        );
        assert.strictEqual(
          (yield* ImportFile.apply([rhea], { orgId, file: next, mapping, ...reviewed(latest) }))
            .added.clients,
          1,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "shows the owner level a run going on, by whom and how far, and one that stopped where it stopped",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const imports = yield* AvalonImport.AvalonImport;
        const sql = yield* SqlClient.SqlClient;
        const linesFor = (batch: string) => [
          JSON.stringify({ format: "avalon-import", version: 1, batch, source: "Old CRM" }),
          ...Array.from({ length: 150 }, (_, index) =>
            JSON.stringify({
              client: { source: `c${index}`, name: `Invented Firm ${batch} ${index}` },
            }),
          ),
        ];
        const paused = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const progress = (done: number) =>
          done !== 99
            ? Effect.void
            : Deferred.succeed(paused, undefined).pipe(Effect.andThen(Deferred.await(resume)));
        const going = yield* imports
          .apply(orgId, ownerId, Stream.fromIterable(linesFor("going")), {
            progress,
            file: "old-crm.csv",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(paused);
        const checking = yield* Deferred.make<void>();
        const checked = yield* Deferred.make<void>();
        const check = yield* imports
          .plan(orgId, ownerId, Stream.fromIterable(linesFor("next")), {
            progress: (done) =>
              done !== 99
                ? Effect.void
                : Deferred.succeed(checking, undefined).pipe(
                    Effect.andThen(Deferred.await(checked)),
                  ),
            file: "next.csv",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(checking);
        // A co-owner opening Import sees Rhea's import and check and how far each is; neither is
        // listed as done.
        const mid = yield* ImportFile.runs([meera], { orgId });
        assert.deepStrictEqual(
          mid.running?.map((one) => [one.action, one.by, one.file, one.done, one.of]),
          [
            ["apply", ownerId, "old-crm.csv", 99, 150],
            ["check", ownerId, "next.csv", 99, 150],
          ],
        );
        assert.deepStrictEqual(mid.runs, []);
        yield* Deferred.succeed(resume, undefined);
        yield* Deferred.succeed(checked, undefined);
        yield* Fiber.join(going);
        yield* Fiber.join(check);
        const after = yield* ImportFile.runs([rhea], { orgId });
        assert.deepStrictEqual(after.running, []);
        assert.deepStrictEqual(
          after.runs.map((one) => [one.batch, one.added.clients, one.stopped]),
          [["going", 150, undefined]],
        );

        // Cut off part way, as a restart leaves it: what came in stays, the
        // run says where it stopped, and importing it again brings the rest.
        const whole = Stream.fromIterable(linesFor("cut"));
        let reads = 0;
        const breaking = Stream.unwrap(
          Effect.sync(() => {
            reads += 1;
            return reads === 1
              ? whole
              : Stream.concat(
                  whole.pipe(Stream.take(120)),
                  Stream.fail(new AvalonChatError({ reason: "unavailable", message: "stopped" })),
                );
          }),
        );
        yield* imports.apply(orgId, ownerId, breaking, { file: "cut.csv" }).pipe(Effect.flip);
        const cut = (yield* ImportFile.runs([rhea], { orgId })).runs.find(
          (one) => one.batch === "cut",
        );
        assert.deepStrictEqual(
          [cut?.file, cut?.added.clients, cut?.stopped, cut?.undone],
          ["cut.csv", 119, { done: 119, of: 150 }, null],
        );
        // A check's row its host isn't running, as a stop leaves one, is neither going nor done.
        yield* sql`INSERT INTO avalon_import_runs (org_id, batch, action, person_id, started_at,
            summary_json)
          VALUES (${orgId}, 'cut', 'check', ${ownerId}, ${NOW}, '{"done":40,"rows":150}')`;
        const left = yield* ImportFile.runs([rhea], { orgId });
        assert.deepStrictEqual(left.running, []);
        assert.deepStrictEqual(
          left.runs.find((one) => one.batch === "cut"),
          cut,
        );
        // One another process runs, as the command line does, beats on its row: it is going.
        yield* sql`INSERT INTO avalon_import_runs (org_id, batch, action, person_id, started_at,
            summary_json)
          VALUES (${orgId}, 'shell', 'apply', ${ownerId}, ${NOW},
            ${JSON.stringify({ done: 40, rows: 150, file: "shell.jsonl", beat: NOW })})`;
        assert.deepStrictEqual(
          (yield* ImportFile.runs([rhea], { orgId })).running?.map((one) => [
            one.batch,
            one.file,
            one.done,
          ]),
          [["shell", "shell.jsonl", 40]],
        );
      }).pipe(Effect.provide(layer)),
  );
});
