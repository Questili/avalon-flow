import { assert, describe, it } from "@effect/vitest";
import {
  KIN_CURRENCY_CODES,
  KIN_IMPORT_MAX_FILE_BYTES,
  KinChatError,
  formatKinMoney,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { parseAmount } from "../../work/money.ts";
import * as ImportFile from "./csvFile.ts";

const isChatError = Schema.is(KinChatError);
const utf16 = (text: string, big: boolean, mark: boolean) => {
  const le = Buffer.from(text, "utf16le");
  if (big)
    for (let index = 0; index < le.length; index += 2)
      le.writeUInt16BE(le.readUInt16LE(index), index);
  const bom = big ? [0xfe, 0xff] : [0xff, 0xfe];
  return new Uint8Array(mark ? [...bom, ...le] : [...le]);
};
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

  it("finds the column names under a title, and never takes a row of data for them", () => {
    const read = (text: string) => readOk(new TextEncoder().encode(text));
    const titled = read(
      "Our clients\n\nMade by:;Rhea\nCompany;Type;Owner;Notes\nAcme;Client;Zoya;\n",
    );
    assert.deepStrictEqual(titled, {
      headers: ["Company", "Type", "Owner", "Notes"],
      rows: [{ line: 5, cells: ["Acme", "Client", "Zoya", ""] }],
      above: ["Our clients", "Made by: Rhea"],
    });
    for (const plain of [
      "Company\nAcme\n",
      "Company,\nAcme,late\n",
      "Company,Type,,\nAcme,Client,,x\n",
    ])
      assert.include(read(plain).headers, "Company");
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
      [new Uint8Array(KIN_IMPORT_MAX_FILE_BYTES + 1).fill(65), ImportFile.TOO_BIG],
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

describe("reading a cell", () => {
  it("reads amounts with their currency and days in the chosen format", () => {
    const money: ReadonlyArray<readonly [string, ReturnType<typeof ImportFile.parseMoneyCell>]> = [
      ["Rs 1,250", { amount: "1250", currency: "INR" }],
      ["Rs. 300/-", { amount: "300", currency: "INR" }],
      ["300 rs", { amount: "300", currency: "INR" }],
      ["40/-", { amount: "40", currency: undefined }],
      ["Rs 40 USD", undefined],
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
    for (const currency of KIN_CURRENCY_CODES) {
      for (const minor of [1, 500, 12_500, 123_456_789_012]) {
        const formatted = formatKinMoney(minor, currency, { cents: "always" });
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
