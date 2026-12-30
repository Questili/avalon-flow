import { assert, describe, it } from "@effect/vitest";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_CURRENCY_CODES, formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import { AVALON_IMPORT_MAX_FILE_BYTES } from "@t3tools/contracts/avalonImport";
import * as Schema from "effect/Schema";
import { parseAmount } from "../../work/money.ts";
import { detectDateFormats, parseDateTimeCell, parseMoneyValue, parseYesNoCell } from "./csv.ts";
import * as ImportFile from "./csvFile.ts";
import { tableOf } from "./table.ts";

const isChatError = Schema.is(AvalonChatError);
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

  it("looks at a cell a few times however many totals a sheet has, and stops on the way", () => {
    let looked = 0;
    const row = (cells: ReadonlyArray<string>, line: number) => ({
      line,
      cells: new Proxy(cells, {
        get: (of, at) => {
          if (typeof at === "string" && /^\d+$/.test(at)) looked += 1;
          return Reflect.get(of, at) as unknown;
        },
      }),
    });
    const width = 20;
    const wide = (first: string, rest: string) => [first, ...Array(width - 1).fill(rest)];
    const sheet = [
      Array.from({ length: width }, (_, at) => `Column ${"abcdefghijklmnopqrst"[at]}`),
      wide("One", "2"),
      ...Array.from({ length: 600 }, (_, at) =>
        at % 2 === 0 ? wide(`Row ${at}`, "0") : wide("Total", "2"),
      ),
    ];
    const read = tableOf(sheet.map(row));
    assert.strictEqual(read?.rows.length, 301);
    assert.strictEqual(read?.left?.length, 300);
    assert.isBelow(looked, sheet.length * width * 20);

    const bytes = new TextEncoder().encode(
      Array.from({ length: 50_000 }, (_, at) => `Client ${at},${at},Pune`).join("\n"),
    );
    const reading = ImportFile.readingCsv(bytes);
    let stops = 0;
    let step = reading.next();
    for (; !step.done; step = reading.next()) stops += 1;
    assert.isAbove(stops, 10);
    assert.deepStrictEqual(step.value, ImportFile.readCsv(bytes));
  });

  it("reads names over two rows, and leaves totals out of the records, saying so", () => {
    const read = (...lines: ReadonlyArray<string>) =>
      readOk(new TextEncoder().encode(lines.join("\n")));
    const merged = read(
      "Client list 2026,,,,",
      "",
      "Name,Contact,,,City",
      ",Person,Email,Phone,",
      "Acme,Ana,ana@acme.test,98765,Pune",
      "",
      "Orbit,Ben,ben@orbit.test,98766,Delhi",
      "Name,Contact,,,City",
      "Cobalt,Cy,,98767,Pune",
      "Total,3,,,",
      "Prepared by Rhea,,,,",
    );
    assert.deepStrictEqual(merged.headers, [
      "Name",
      "Contact Person",
      "Contact Email",
      "Contact Phone",
      "City",
    ]);
    assert.deepStrictEqual(
      merged.rows.map((one) => one.cells[0]),
      ["Acme", "Orbit", "Cobalt"],
    );
    assert.deepStrictEqual(merged.above, ["Client list 2026"]);
    assert.deepStrictEqual(
      merged.left?.map((one) => one.line),
      [8, 10, 11],
    );
    // Two of a name are told apart by what stands over them; otherwise that row is only a title.
    assert.deepStrictEqual(
      read("Billing,,Shipping,", "City,State,City,State", "Pune,MH,Delhi,DL").headers,
      ["Billing City", "Billing State", "Shipping City", "Shipping State"],
    );
    // An unnamed sum at the end is a total too; a client may still be called Total.
    assert.strictEqual(read("Name,Due", "Acme,500", "Orbit,700", ",1200").rows.length, 2);
    assert.strictEqual(read("Name,Due", "Acme,500", "Orbit,700", "Total,1200").rows.length, 2);
    assert.strictEqual(read("Name,Due", "Acme,500", "Total,700", "Orbit,300").rows.length, 3);
    assert.strictEqual(read("Name,Due", "Acme,500", "Total Energies,900").rows.length, 2);
    assert.strictEqual(read("Name,Type,City", "Acme,,", "Orbit,x,y").rows.length, 2);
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

describe("reading a cell", () => {
  it("reads amounts with their currency and days in the chosen format", () => {
    const money: ReadonlyArray<
      readonly [
        string,
        string,
        { readonly minor: number; readonly currency: string } | "refuse" | "ask",
      ]
    > = [
      ["Rs 1,250", "INR", { minor: 125_000, currency: "INR" }],
      ["Rs. 300/-", "INR", { minor: 30_000, currency: "INR" }],
      ["300 rs", "INR", { minor: 30_000, currency: "INR" }],
      ["40/-", "INR", { minor: 4_000, currency: "INR" }],
      ["Rs 40 USD", "INR", "refuse"],
      ["18000", "INR", { minor: 1_800_000, currency: "INR" }],
      ["€18.000,50", "INR", { minor: 1_800_050, currency: "EUR" }],
      ["18 000 NOK", "INR", { minor: 1_800_000, currency: "NOK" }],
      ["USD 1,200.5", "INR", { minor: 120_050, currency: "USD" }],
      ["1,234", "INR", { minor: 123_400, currency: "INR" }],
      ["12,5", "INR", { minor: 1_250, currency: "INR" }],
      ["£50", "INR", { minor: 5000, currency: "GBP" }],
      ["500元", "INR", { minor: 50000, currency: "CNY" }],
      ["Rs. 150", "USD", { minor: 15000, currency: "INR" }],
      ["$900", "INR", "ask"],
      ["$900", "USD", { minor: 90_000, currency: "USD" }],
      ["¥1500", "INR", "ask"],
      ["¥1500", "JPY", { minor: 1_500, currency: "JPY" }],
      ["USD 1,000", "INR", { minor: 100_000, currency: "USD" }],
      ["USD 12,500", "INR", { minor: 1_250_000, currency: "USD" }],
      ["INR 50,000", "INR", { minor: 5_000_000, currency: "INR" }],
      ["JPY 1,000", "INR", { minor: 1_000, currency: "JPY" }],
      ["KWD 12.500", "INR", { minor: 12_500, currency: "KWD" }],
      ["about ten", "INR", "refuse"],
    ];
    for (const [cell, fallbackCurrency, want] of money) {
      const read = parseMoneyValue(cell, { fallbackCurrency });
      if (want === "refuse") assert.isFalse(read.ok && true, cell);
      else if (want === "ask") {
        assert.isFalse(read.ok, cell);
        if (!read.ok) assert.isDefined(read.ask, cell);
      } else {
        assert.isTrue(read.ok, cell);
        if (read.ok)
          assert.deepStrictEqual({ minor: read.minor, currency: read.currency }, want, cell);
      }
    }
    assert.deepInclude(parseMoneyValue("1.5", { fallbackCurrency: "INR", decimalMark: "," }), {
      ok: true,
      minor: 150,
    });
    // Told which mark starts the decimals, a third one is too many for the currency, never thousands.
    assert.isFalse(parseMoneyValue("246.915", { fallbackCurrency: "INR", decimalMark: "." }).ok);
    assert.deepInclude(parseMoneyValue("246.915", { fallbackCurrency: "INR", decimalMark: "," }), {
      ok: true,
      minor: 24_691_500,
      currency: "INR",
    });
    for (const currency of AVALON_CURRENCY_CODES) {
      for (const minor of [1, 500, 12_500, 123_456_789_012]) {
        const formatted = formatAvalonMoney(minor, currency, { cents: "always" });
        for (const decimalMark of [".", ","] as const) {
          const cell =
            decimalMark === "."
              ? formatted
              : formatted.replace(/[.,]/g, (mark) => (mark === "." ? "," : "."));
          const read = parseMoneyValue(cell, { fallbackCurrency: currency, decimalMark });
          assert.isTrue(read.ok, cell);
          if (read.ok) {
            assert.deepStrictEqual(
              { minor: read.minor, currency: read.currency },
              { minor, currency },
              cell,
            );
            assert.deepStrictEqual(
              parseAmount(
                formatAvalonMoney(read.minor, read.currency, { bare: true, cents: "always" }),
                read.currency,
                false,
                { decimalMark: "." },
              ),
              { money: { minor, currency } },
              cell,
            );
          }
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

  it("reads amounts, days and ticks the ways people write them, and guesses none", () => {
    const money = (raw: string, signed = false) => {
      const read = parseMoneyValue(raw, { fallbackCurrency: "INR", signed });
      return read.ok ? read.minor : read.say;
    };
    assert.deepStrictEqual(
      ["₹ 1,20,000.50", "1.5L", "₹2 lakh", "10k", "1.2 crore", "₹1.5L/-"].map((raw) => money(raw)),
      [12_000_050, 15_000_000, 20_000_000, 1_000_000, 1_200_000_000, 15_000_000],
    );
    assert.deepStrictEqual(
      ["(500)", "₹ -500", "500-", "(₹ 1,200.50)", "\u2212500"].map((raw) => money(raw, true)),
      [-50_000, -50_000, -50_000, -120_050, -50_000],
    );
    assert.strictEqual(money("(500)"), "This can't be below zero.");
    // A ledger writes "Cr" for credit, and people write it for crore.
    assert.include(money("12,500.00 Cr"), "crore or credit");
    assert.strictEqual(money("50 SEK"), 5_000);
    assert.deepStrictEqual(
      ["$ 40", "500", "1.5L", "Rs 500", "US$ 40", "40 USD"].map((raw) => {
        const read = parseMoneyValue(raw, { fallbackCurrency: "INR" });
        return read.ok ? read.inferredCurrency : read.ask === "currency";
      }),
      [true, true, true, false, false, false],
    );

    const day = (raw: string) =>
      parseDateTimeCell(raw, undefined, false, { year: "2026", serial: true });
    for (const raw of ["12 Dec", "12-Dec-26", "Dec 12, 2026", "Sat, 12th December 2026", "46368"])
      assert.strictEqual(day(raw), "2026-12-12", raw);
    for (const raw of ["Dec-26", "31 Feb 2026", "May 2026", "110001"])
      assert.isUndefined(day(raw), raw);
    assert.isUndefined(parseDateTimeCell("46368", undefined, false));
    // One day whichever comes first, so there is nothing to ask.
    assert.deepStrictEqual(detectDateFormats(["12/12/26", "2026-12-01"]).formats, ["dmy"]);
    assert.deepStrictEqual(detectDateFormats(["12/12/26", "03/04/26"]).examples, ["03/04/26"]);
    assert.deepStrictEqual(detectDateFormats(["31/13/26", "20/11/26"]).formats, ["dmy"]);
    assert.deepStrictEqual(["Yes", "Y", "✓", "✔️", "✗", "maybe"].map(parseYesNoCell), [
      true,
      true,
      true,
      true,
      false,
      undefined,
    ]);
  });
});

it("resolves three-digit fractions and timestamp offsets with the chosen settings", () => {
  for (const currency of ["KWD", "BHD"]) {
    for (const decimalMark of [".", ","] as const) {
      const options = { fallbackCurrency: currency, decimalMark };
      for (const mark of [".", ","])
        assert.deepStrictEqual(parseMoneyValue("1" + mark + "234", options), {
          ok: true,
          currency,
          minor: mark === decimalMark ? 1234 : 1234000,
          inferredCurrency: true,
        });
    }
  }
  const local = (time: string, clock = true) =>
    parseDateTimeCell("2026-12-22T" + time, undefined, clock, { zone: "America/New_York" });
  assert.strictEqual(local("00:00:00Z", false), "2026-12-22");
  assert.strictEqual(local("00:00:00.000Z", false), "2026-12-22");
  assert.strictEqual(local("00:00:00Z"), "2026-12-21T19:00");
  assert.strictEqual(local("00:00:01Z", false), "2026-12-21");
  assert.strictEqual(local("09:00Z"), "2026-12-22T04:00");
  assert.strictEqual(local("09:00+05:30"), "2026-12-21T22:30");
  assert.strictEqual(local("09:00-05:00"), "2026-12-22T09:00");
  assert.strictEqual(local("09:00+05:30", false), "2026-12-21");
});
