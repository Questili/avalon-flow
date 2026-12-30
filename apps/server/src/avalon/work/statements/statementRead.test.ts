// oxlint-disable effecttsgo/node-builtin-import -- fixtures are committed files and ZIPs built byte by byte.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeZlib from "node:zlib";

import { assert, describe, it } from "@effect/vitest";
import { AgentScope } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import { vi } from "vite-plus/test";

import {
  type OwnSaid,
  readPdfPages,
  readSheetFile,
  readStatementFile,
  TOO_LARGE,
} from "./statementFiles.ts";
import { shownNumber } from "./sheetCells.ts";
import { pdf, threePageStatement } from "./statementPdf.testkit.ts";
import {
  READER_LIMITS,
  readerEnv,
  readIsolated,
  readPdfText,
  runReader,
} from "./statementReader.ts";
import { checkBalances, currencyIn, parseAmount, parseDay, readTable } from "./statementTable.ts";

vi.mock("node:child_process", { spy: true });

// Every statement here is invented: Lakeview Studio, its clients and its accounts are made up.
const fixture = (name: string) =>
  new Uint8Array(NodeFS.readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const read = async (bytes: Uint8Array, password?: string) => {
  const outcome = await readStatementFile(bytes, password);
  if (outcome._tag !== "read") assert.fail(`expected a statement, got ${JSON.stringify(outcome)}`);
  return outcome;
};
const text = (value: string) => new TextEncoder().encode(value);

/** A stored (uncompressed) ZIP of these parts, as a minimal XLSX is. */
const zip = (parts: Record<string, string>) => {
  const locals: Array<Buffer> = [];
  const centrals: Array<Buffer> = [];
  let offset = 0;
  for (const [name, body] of Object.entries(parts)) {
    const data = Buffer.from(body, "utf8");
    const nameBytes = Buffer.from(name, "utf8");
    const crc = NodeZlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
};
const SHEET = "application/vnd.openxmlformats-officedocument.spreadsheetml";
type SheetRows = ReadonlyArray<ReadonlyArray<string | number>>;
const xlsx = (rows: SheetRows) => xlsxSheets([rows]);
/** An XLSX with these sheets in order. */
const xlsxSheets = (sheets: ReadonlyArray<SheetRows>) => {
  const strings: Array<string> = [];
  const markup = (rows: SheetRows) =>
    rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${row
            .map((value, c) => {
              const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
              if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
              strings.push(value);
              return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
            })
            .join("")}</row>`,
      )
      .join("");
  return workbook(sheets.map(markup), strings);
};
/** An XLSX whose sheets hold this `sheetData` markup as it is. */
const workbook = (
  cells: string | ReadonlyArray<string>,
  strings: ReadonlyArray<string> = [],
  more: Readonly<Record<string, string>> = {},
) => {
  const ns = "http://schemas.openxmlformats.org";
  const sheets = typeof cells === "string" ? [cells] : cells;
  const each = (part: (sheet: string, n: number) => string) =>
    sheets.map((sheet, at) => part(sheet, at + 1)).join("");
  return zip({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${SHEET}.sheet.main+xml"/>${each((_, n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${SHEET}.worksheet+xml"/>`)}<Override PartName="/xl/sharedStrings.xml" ContentType="${SHEET}.sharedStrings+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${each((_, n) => `<sheet name="${sheets.length === 1 ? "Statement" : `Sheet${n}`}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${ns}/package/2006/relationships">${each((_, n) => `<Relationship Id="rId${n}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="${ns}/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    ...Object.fromEntries(
      sheets.map((sheet, at) => [
        `xl/worksheets/sheet${at + 1}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>`,
      ]),
    ),
    "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${ns}/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((one) => `<si><t>${one.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</t></si>`).join("")}</sst>`,
    ...more,
  });
};

/** A zlib stream of `megabytes` MiB of zeros, built from one flushed block repeated. */
export const zeros = (megabytes: number) => {
  const block = NodeZlib.deflateRawSync(Buffer.alloc(1024 * 1024), {
    finishFlush: NodeZlib.constants.Z_FULL_FLUSH,
  });
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(((((megabytes * 1024 * 1024) % 65521) << 16) | 1) >>> 0, 0);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x78, 0x9c]),
      ...Array.from({ length: megabytes }, () => block),
      NodeZlib.deflateRawSync(Buffer.alloc(0)),
      adler,
    ]),
  );
};

/** A compound file with one "Workbook" stream, as an old binary XLS is. */
export const cfb = (workbook: Uint8Array) => {
  const size = 512;
  const body = Buffer.alloc(Math.max(4096, Math.ceil(workbook.byteLength / size) * size));
  Buffer.from(workbook).copy(body);
  const streamSectors = body.byteLength / size;
  let fatSectors = 1;
  while (streamSectors + 1 + fatSectors > fatSectors * 128) fatSectors += 1;
  const dirSector = streamSectors;
  const fat = Buffer.alloc(fatSectors * size, 0xff);
  for (let id = 0; id < streamSectors; id += 1)
    fat.writeUInt32LE(id === streamSectors - 1 ? 0xfffffffe : id + 1, id * 4);
  fat.writeUInt32LE(0xfffffffe, dirSector * 4);
  for (let id = 0; id < fatSectors; id += 1)
    fat.writeUInt32LE(0xfffffffd, (dirSector + 1 + id) * 4);
  const header = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header);
  header.writeUInt16LE(0x3e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(fatSectors, 44);
  header.writeUInt32LE(dirSector, 48);
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(0xfffffffe, 60);
  header.writeUInt32LE(0xfffffffe, 68);
  header.fill(0xff, 76);
  for (let id = 0; id < fatSectors; id += 1) header.writeUInt32LE(dirSector + 1 + id, 76 + id * 4);
  const dir = Buffer.alloc(size);
  const entry = (at: number, name: string, type: number, start: number, length: number) => {
    Buffer.from(`${name}\0`, "utf16le").copy(dir, at);
    dir.writeUInt16LE((name.length + 1) * 2, at + 64);
    dir[at + 66] = type;
    dir.writeUInt32LE(start, at + 116);
    dir.writeUInt32LE(length, at + 120);
  };
  entry(0, "Root Entry", 5, 0xfffffffe, 0);
  entry(128, "Workbook", 2, 0, body.byteLength);
  return new Uint8Array(Buffer.concat([header, body, dir, fat]));
};

/** BIFF8 records: a worksheet's BOF, then the given records. */
export const biff = (records: ReadonlyArray<readonly [number, Buffer]>) =>
  Buffer.concat(
    [[0x0809, Buffer.from([0, 6, 0x10, 0])] as const, ...records].map(([type, data]) => {
      const head = Buffer.alloc(4);
      head.writeUInt16LE(type, 0);
      head.writeUInt16LE(data.byteLength, 2);
      return Buffer.concat([head, data]);
    }),
  );
export const numberRecord = (row: number, column: number, value: number) => {
  const data = Buffer.alloc(14);
  data.writeUInt16LE(row, 0);
  data.writeUInt16LE(column, 2);
  data.writeDoubleLE(value, 6);
  return [0x0203, data] as const;
};

/** An invented account's rows, money in every third, its running balance never below zero. */
const ledger = (count: number) => {
  let balance = 50_000_000;
  return Array.from({ length: count }, (_, index) => {
    const credit = index % 3 === 0;
    const minor = 10_000 + ((index * 7_919) % 90_000);
    balance += credit ? minor : -minor;
    // Fifteen rows a day, 28 days a month, from April 2025.
    const day = Math.floor(index / 15);
    const month = 3 + Math.floor(day / 28);
    return {
      date: `${String(1 + (day % 28)).padStart(2, "0")}/${String(1 + (month % 12)).padStart(2, "0")}/${2025 + Math.floor(month / 12)}`,
      text: `UPI-INVENTED VENDOR ${index % 97}-ref${index}@invbank`,
      credit,
      amount: (minor / 100).toFixed(2),
      balance: (balance / 100).toFixed(2),
    };
  });
};
const ledgerCsv = (count: number) =>
  text(
    [
      "Date,Narration,Chq/Ref Number,Debit Amount,Credit Amount,Closing Balance",
      ...ledger(count).map((row, index) =>
        [
          row.date,
          `"${row.text}"`,
          100_000 + index,
          row.credit ? "" : row.amount,
          row.credit ? row.amount : "",
          row.balance,
        ].join(","),
      ),
    ].join("\n"),
  );
const grouped = (amount: string) =>
  Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2 });
const ledgerPdf = (pages: number, perPage: number) => {
  const rows = ledger(pages * perPage);
  return pdf(
    Array.from({ length: pages }, (_, page) => [
      [{ x: 40, text: "Invented Bank statement of account 50100000009034" }],
      [
        { x: 40, text: "Date" },
        { x: 100, text: "Narration" },
        { x: 330, text: "Withdrawal Amt." },
        { x: 420, text: "Deposit Amt." },
        { x: 500, text: "Closing Balance" },
      ],
      ...rows.slice(page * perPage, (page + 1) * perPage).map((row) => [
        { x: 40, text: row.date },
        { x: 100, text: row.text },
        { x: row.credit ? 420 : 330, text: grouped(row.amount) },
        { x: 500, text: grouped(row.balance) },
      ]),
    ]),
  );
};

describe("statement values", () => {
  it.each([
    ["02/10/26", "2026-10-02"],
    ["2/10/2026", "2026-10-02"],
    ["02-Oct-26", "2026-10-02"],
    ["02 Oct 2026", "2026-10-02"],
    ["2026-10-02", "2026-10-02"],
    ["2026/10/02", "2026-10-02"],
    ["02/10/2026 14:31", "2026-10-02"],
    ["31/02/26", undefined],
    ["N275260001234567", undefined],
  ])("reads the day %s", (said, day) => {
    assert.strictEqual(parseDay(said, "dmy"), day);
  });
  it("takes an unlabelled statement's currency from the bank it names, else the company's home", () => {
    assert.deepStrictEqual(currencyIn("HDFC Bank\nIFSC HDFC0000001", "USD"), {
      currency: "INR",
      isByName: true,
    });
    assert.deepStrictEqual(currencyIn("Chase\nRouting number 000000000", "INR"), {
      currency: "USD",
      isByName: true,
    });
    const unlabelled = currencyIn("Lakeview Bank\nDate Narration Amount", "USD");
    assert.strictEqual("currency" in unlabelled && unlabelled.currency, "USD");
  });
  it("reads a spreadsheet's day serial", () => {
    assert.strictEqual(parseDay("46297", "dmy", 46297), "2026-10-02");
  });

  it.each([
    ["1,23,456.78", 12_345_678, false, null],
    ["(500.00)", 50_000, true, null],
    ["1,200.00 Cr", 120_000, false, "credit"],
    ["99.5 Dr", 9_950, false, "debit"],
    ["₹ 4,130.00", 413_000, false, null],
    ["-45", 4_500, true, null],
    ["+ 1,312.50", 131_250, false, "credit"],
  ] as const)("reads the amount %s", (said, minor, negative, marker) => {
    assert.deepStrictEqual(parseAmount(said), { minor, negative, marker });
  });
});

it("bounds the native PDF runtime without inheriting server settings or secrets", () => {
  const env = readerEnv(
    {
      PATH: "/test-bin",
      TOKIO_WORKER_THREADS: "128",
      NODE_OPTIONS: "--inspect",
      FIXTURE_SERVER_SECRET: "never sent to the reader",
    },
    "/statement-scratch",
    512,
  );
  assert.propertyVal(env, "TOKIO_WORKER_THREADS", "2");
  assert.strictEqual(env.NODE_OPTIONS, "--max-old-space-size=512");
  assert.notProperty(env, "FIXTURE_SERVER_SECRET");
});

it.live("interrupts and reaps the reader before stopping its scope and removing scratch", () =>
  Effect.gen(function* () {
    if ((yield* HostProcess.Platform) === "win32") return;
    const scope = yield* AgentScope;
    const order: Array<string> = [];
    const reader = yield* Effect.forkChild(
      runReader(new Uint8Array(8 * 1024 * 1024), "INR").pipe(
        Effect.provideService(AgentScope, {
          ...scope,
          wrap: () =>
            Effect.succeed({
              command: "/bin/sh",
              args: ["-c", "kill -STOP $$"],
              unit: "test-reader.scope",
            }),
          stop: () => Effect.sync(() => void order.push("scope stopped")),
        }),
      ),
      { startImmediately: true },
    );
    const spawn = vi.mocked(NodeChildProcess.spawn);
    const child: NodeChildProcess.ChildProcess = spawn.mock.results.at(-1)!.value;
    const scratch = spawn.mock.lastCall?.[2]?.cwd;
    if (typeof scratch !== "string") return assert.fail("missing reader scratch directory");
    const exited = new Promise((resolve) =>
      child.once("exit", (_code, signal) => {
        order.push("child exited");
        resolve({ signal, scratchExisted: NodeFS.existsSync(scratch) });
      }),
    );
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          child.once("spawn", resolve).once("error", reject);
        }),
    );
    yield* Fiber.interrupt(reader);
    assert.deepStrictEqual(order, ["child exited", "scope stopped"]);
    assert.deepStrictEqual(yield* Effect.promise(() => exited), {
      signal: "SIGKILL",
      scratchExisted: true,
    });
    assert.isFalse(NodeFS.existsSync(scratch));
  }),
);

describe("hostile statement files", () => {
  const xls = (records: ReadonlyArray<readonly [number, Buffer]>) => cfb(biff(records));
  // Each was shown to take the server down: out of memory, or the event loop held for seconds.
  const hostile: ReadonlyArray<readonly [string, () => Uint8Array, RegExp]> = [
    [
      "an XLSX cell said to be in column ZZZZZZZZ",
      () =>
        workbook(
          '<row r="1"><c r="A1" t="inlineStr"><is><t>Date</t></is></c></row><row r="2"><c r="ZZZZZZZZ2"><v>1</v></c></row>',
        ),
      /no table/,
    ],
    [
      "an XLSX of rows padded out to their last column",
      () =>
        workbook(
          Array.from(
            { length: 10_000 },
            (_, row) => `<row><c r="IV${row + 1}"><v>1</v></c></row>`,
          ).join(""),
        ),
      /far more cells/,
    ],
    [
      "an HTML table of rows that never close",
      () => text(`<table>${"<tr><td>x".repeat(300_000)}`),
      /far more cells/,
    ],
    [
      "a 1 MB PDF whose stream inflates to 1 GiB",
      () =>
        pdf([[[{ x: 40, text: "Invented Bank" }]]], {
          stream: zeros(1_024),
          filter: "/FlateDecode",
        }),
      /far more data/,
    ],
    ["24 MB of commas", () => text(`${",".repeat(299)}\n`.repeat(80_000)), /far more cells/],
    [
      "an XLS claiming a million FAT sectors in a chain that points at itself",
      () => {
        const file = Buffer.from(xls([numberRecord(0, 0, 1)]));
        const self = 1;
        file.writeUInt32LE(1_000_000, 44);
        file.writeUInt32LE(self, 68);
        for (let at = 76; at < 512; at += 4) file.writeUInt32LE(self, at);
        for (let at = 0; at < 512; at += 4) file.writeUInt32LE(self, 512 + self * 512 + at);
        return new Uint8Array(file);
      },
      /couldn't be read/,
    ],
    [
      "an XLS of ten thousand rows each with a cell at column 65,535",
      () => xls(Array.from({ length: 10_000 }, (_, row) => numberRecord(row + 55_535, 65_535, 1))),
      /no table/,
    ],
    [
      "an XLS of ten thousand rows at its last column",
      () => xls(Array.from({ length: 10_000 }, (_, row) => numberRecord(row, 255, 1))),
      /far more cells/,
    ],
  ];

  it.each(hostile)(
    "reads %s as unreadable, in Avalon's own bounds",
    async (_name, file, reason) => {
      const outcome = await readStatementFile(file());
      assert.strictEqual(outcome._tag, "unreadable");
      if (outcome._tag === "unreadable") assert.match(outcome.reason, reason);
    },
  );

  it.live("reads any PDF's text without letting a crafted one hold the server", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* readPdfText(pdf([[[{ x: 0, text: "Retainer: 40 hours a month" }]]])),
        {
          _tag: "text",
          pages: ["Retainer: 40 hours a month"],
        },
      );
      assert.deepStrictEqual(yield* readPdfText(fixture("scanned.pdf")), {
        _tag: "scanned",
        pages: 1,
      });
      // Matching the object numbers in this once took four times longer for every two more bytes.
      const numbers = text(`%PDF-1.7\n1${"%".repeat(5_000)}`);
      assert.strictEqual((yield* readPdfText(numbers))._tag, "unreadable");
      // A million drawing steps from a few kilobytes: stopped by the clock, not by the server.
      const steps = NodeZlib.deflateSync(Buffer.from("BT /F1 8 Tf (a) Tj ET\n".repeat(1_000_000)));
      const dense = pdf([[]], undefined, { dict: "/Filter /FlateDecode", data: steps });
      assert.deepStrictEqual(yield* readPdfText(dense, { ...READER_LIMITS, timeoutMs: 1_000 }), {
        _tag: "unreadable",
        reason: "The PDF takes too long to read safely.",
      });
      // Many pages sharing one compressed text stream: capped in the child so the server never
      // runs mail/chat checks over megabytes of text.
      const denseLine = `(${"Revenue summary 123456. ".repeat(8)}) Tj T*\n`;
      const densePage = NodeZlib.deflateSync(
        Buffer.from(`BT /F1 8 Tf 10 780 Td 2 TL\n${denseLine.repeat(250)}ET\n`),
      );
      const sharedPages = (count: number) => {
        const objs: Array<string | { readonly dict: string; readonly data: Uint8Array }> = [
          "<< /Type /Catalog /Pages 2 0 R >>",
          `<< /Type /Pages /Kids [${Array.from({ length: count }, (_, i) => `${5 + i} 0 R`).join(" ")}] /Count ${count} >>`,
          "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
          { dict: "/Filter /FlateDecode", data: densePage },
          ...Array.from(
            { length: count },
            () =>
              "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>",
          ),
        ];
        const parts: Array<Buffer> = [Buffer.from("%PDF-1.4\n")];
        const offsets = [0];
        let at = parts[0]!.length;
        for (const [i, obj] of objs.entries()) {
          offsets.push(at);
          if (typeof obj === "string") {
            const chunk = Buffer.from(`${i + 1} 0 obj\n${obj}\nendobj\n`);
            parts.push(chunk);
            at += chunk.length;
          } else {
            const head = Buffer.from(
              `${i + 1} 0 obj\n<< ${obj.dict} /Length ${obj.data.length} >>\nstream\n`,
            );
            const tail = Buffer.from("\nendstream\nendobj\n");
            parts.push(head, Buffer.from(obj.data), tail);
            at += head.length + obj.data.length + tail.length;
          }
        }
        const xref = [
          `xref\n0 ${objs.length + 1}\n0000000000 65535 f `,
          ...offsets.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n `),
          `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`,
        ].join("\n");
        parts.push(Buffer.from(xref));
        return new Uint8Array(Buffer.concat(parts));
      };
      const capped = yield* readPdfText(sharedPages(40));
      if (capped._tag !== "text") return assert.fail(capped._tag);
      assert.isBelow(capped.pages.length, 40);
      assert.isAtMost(
        capped.pages.reduce((sum, p) => sum + p.length, 0),
        650_500,
      );
      assert.match(capped.pages.at(-1)!, /more pages were left out/);
    }),
  );

  it.live("reads each of them as unreadable in its reader process, and reads on after", () =>
    Effect.gen(function* () {
      for (const [name, file] of hostile)
        assert.strictEqual((yield* readIsolated(file(), "INR"))._tag, "unreadable", name);
      assert.strictEqual(
        (yield* readIsolated(fixture("statement-layout-a.pdf"), "INR"))._tag,
        "read",
      );
    }),
  );

  it.live("stops a reader past its time or memory with a reason the owner can act on", () =>
    Effect.gen(function* () {
      const slow = yield* readIsolated(fixture("statement-layout-a.pdf"), "INR", undefined, {
        ...READER_LIMITS,
        timeoutMs: 1,
      });
      if (slow._tag !== "unreadable") return assert.fail(slow._tag);
      assert.include(slow.reason, "too complex to read safely");
      const damaged = new Uint8Array(Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog"));
      assert.deepStrictEqual(yield* readIsolated(damaged, "INR"), {
        _tag: "unreadable",
        reason: "The PDF couldn't be opened; it may be damaged.",
      });
    }),
  );

  it.live("stops a reader past its memory with the too-large reason", () =>
    Effect.gen(function* () {
      // The file decodes to one 24 MB string, larger than the whole 16 MB heap, so no amount of
      // collecting garbage can fit it. A heap that grows past its limit row by row instead can
      // collect garbage until the clock stops it on a busy CI runner.
      const narration = "x".repeat(24 * 1024 * 1024);
      const big = yield* readIsolated(
        text(`Date,Narration,Debit,Credit,Balance\n01/04/2025,"${narration}",10.00,,100.00\n`),
        "INR",
        undefined,
        { ...READER_LIMITS, heapMb: 16 },
      );
      if (big._tag !== "unreadable") return assert.fail(big._tag);
      assert.strictEqual(big.reason, TOO_LARGE);
    }),
  );

  // Each decodes to gigabytes in the first page's own content stream, which pdf.js reads.
  const page = [[[{ x: 40, text: "Invented Bank" }]]];
  const deflated = (data: Uint8Array) => new Uint8Array(NodeZlib.deflateSync(data));
  const bombs: ReadonlyArray<readonly [string, () => Uint8Array, boolean]> = [
    [
      "a page whose content inflates to 1 GiB",
      () => pdf(page, undefined, { dict: "/Filter /FlateDecode", data: zeros(1_024) }),
      true,
    ],
    [
      "a page compressed twice over, 2 GiB from a few kilobytes",
      () =>
        pdf(page, undefined, {
          dict: "/Filter [/FlateDecode /FlateDecode]",
          data: deflated(zeros(2_048)),
        }),
      true,
    ],
    [
      "a page naming its filter by the short name /Fl",
      () => pdf(page, undefined, { dict: "/Filter /Fl", data: zeros(1_024) }),
      true,
    ],
    [
      "a page naming its filter with a hex escape, /Flate#44ecode",
      () => pdf(page, undefined, { dict: "/Filter /Flate#44ecode", data: zeros(1_024) }),
      true,
    ],
    [
      "a page whose dictionary is padded past a kilobyte after its filter",
      () =>
        pdf(page, undefined, {
          dict: `/Filter /FlateDecode /Pad (${"x".repeat(4_000)})`,
          data: zeros(1_024),
        }),
      true,
    ],
    [
      "a page run-length encoded under deflate, a filter the check doesn't decode",
      () =>
        pdf(page, undefined, {
          dict: "/Filter [/FlateDecode /RunLengthDecode]",
          // Each pair writes 128 zero bytes: 30 MB of pairs is 1.9 GB.
          data: deflated(Buffer.alloc(30 * 1024 * 1024, Buffer.from([0x81, 0x00]))),
        }),
      false,
    ],
  ];

  it.live.each(bombs)(
    "kills the reader of %s at its memory limit, check or no check",
    ([, file, checked]) =>
      Effect.gen(function* () {
        const bytes = file();
        const limit = READER_LIMITS.residentMb * 1024;
        if (checked) {
          const refused = yield* runReader(bytes, "INR");
          assert.deepStrictEqual(refused.outcome, {
            _tag: "unreadable",
            reason: "The PDF holds far more data than a statement.",
          });
          assert.isBelow(refused.peakKib, limit);
        }
        const run = yield* runReader(bytes, "INR", undefined, {
          ...READER_LIMITS,
          precheck: false,
        });
        assert.deepStrictEqual(run.outcome, { _tag: "unreadable", reason: TOO_LARGE });
        // Killed at the first sample past the limit, or, with no systemd scope on Linux, stopped
        // sooner by the address-space cap: never the gigabytes the file decodes to.
        if (run.stopped === undefined) assert.isBelow(run.peakKib, limit);
        else assert.strictEqual(run.stopped, "memory");
        assert.isBelow(run.peakKib, limit * 2);
      }),
  );

  it.live(
    "reads honest statements whole in its reader, well under its memory limit: CSV and XLSX, 300 PDF pages",
    () =>
      Effect.gen(function* () {
        const rows = ledger(5_000);
        const sheet = xlsx([
          ["Date", "Narration", "Debit", "Credit", "Balance"],
          ...rows.map((row) => [
            row.date,
            row.text,
            row.credit ? "" : Number(row.amount),
            row.credit ? Number(row.amount) : "",
            Number(row.balance),
          ]),
        ]);
        for (const [file, count] of [
          [ledgerCsv(5_000), 5_000],
          [ledgerCsv(20_000), 20_000],
          [sheet, 5_000],
          [ledgerPdf(300, 30), 9_000],
        ] as const) {
          const { outcome, stopped, peakKib } = yield* runReader(file, "INR");
          if (outcome._tag !== "read") return assert.fail(JSON.stringify(outcome));
          assert.strictEqual(outcome.statement.rows.length, count);
          assert.strictEqual(outcome.statement.check.status, "adds_up");
          assert.isUndefined(stopped);
          assert.isBelow(peakKib, READER_LIMITS.residentMb * 1024);
        }
      }),
  );

  it.live("opens a locked PDF in its reader process with the owner's password", () =>
    Effect.gen(function* () {
      const locked = fixture("statement-layout-a-locked.pdf");
      assert.deepStrictEqual(yield* readIsolated(locked, "INR"), { _tag: "needs_password" });
      const opened = yield* readIsolated(locked, "INR", Redacted.make("lake4821"));
      assert.strictEqual(opened._tag, "read");
    }),
  );
});

describe("statement files", () => {
  it("reads an HDFC account layout: columns from the header and wrapped narrations", async () => {
    const { statement } = await read(fixture("statement-layout-a.pdf"));
    assert.strictEqual(statement.kind, "account");
    assert.strictEqual(statement.bank, "HDFC Bank");
    assert.strictEqual(statement.account, "4821");
    assert.deepStrictEqual(
      [statement.openingMinor, statement.closingMinor],
      [25_000_000, 33_500_499],
    );
    assert.strictEqual(statement.rows.length, 20);
    assert.strictEqual(statement.check.status, "adds_up");
    const first = statement.rows[0]!;
    assert.deepStrictEqual(
      [first.date, first.description, first.reference, first.direction, first.amountMinor],
      [
        "2026-10-02",
        "NEFT CR-LKVB0000001-BRIGHTLINE MEDIA LLP- INV 26-27 004",
        "N275260001234567",
        "credit",
        11_800_000,
      ],
    );
    assert.strictEqual(first.balanceMinor, 36_800_000);
    // Two identical tea payments on one day stay two rows.
    assert.lengthOf(
      statement.rows.filter((row) => row.description === "UPI-MOSS TEA BAR-tea@invbank"),
      2,
    );
    assert.strictEqual(
      statement.rows.find((row) => row.description.startsWith("SMS CHGS"))?.amountMinor,
      1_770,
    );
  });

  it("reads through page footers without losing the next page’s rows or wrapped narration", async () => {
    const { bytes, pages } = threePageStatement();
    const { statement } = await read(bytes);
    assert.deepStrictEqual(
      statement.rows.map(({ description }) => description),
      pages.flatMap((page) => page.rows.map((row) => row.description)),
    );
    assert.strictEqual(statement.check.status, "adds_up");
    const text = await readPdfPages(bytes);
    if (text._tag !== "text") return assert.fail(text._tag);
    assert.deepStrictEqual(
      text.pages.map(
        (page) => page.split("\n").filter((line) => /^\s*\d\d\/\d\d\/\d\d/.test(line)).length,
      ),
      [12, 12, 2],
    );
    // Columns stay apart in the text, and the narration carried over the page break leads page 2.
    const second = text.pages[1]!.split("\n");
    const first = second.findIndex((line) => line.trimStart().startsWith("03/05/26"));
    assert.include(second[first - 3], "ATERERS-LAKESIDECATERERS1999");
    assert.match(second[first]!, /03\/05\/26 +41771200000043.+ {20,}36,000\.00 +298,198\.15$/);
  });

  it("reads what was typed into a PDF form beside its labels", async () => {
    const page = "BT /F1 9 Tf 40 700 Td (Vendor name:) Tj 0 -40 Td (Bank account number:) Tj ET";
    const field = (value: string, y: number, more = "/FT /Tx") =>
      `<< /Type /Annot /Subtype /Widget ${more} /T (f${y}) /V ${value} /F 4 /Rect [200 ${y} 400 ${y + 20}] /P 3 0 R >>`;
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 7 0 R 8 0 R] >> >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R /Annots [6 0 R 7 0 R 8 0 R] >>",
      `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      field("(Kestrel Logistics)", 695),
      field("(1234 5678)", 655),
      field("()", 600),
    ];
    const outcome = await readPdfPages(
      text(
        `%PDF-1.7\n${objects.map((body, i) => `${i + 1} 0 obj\n${body}\nendobj\n`).join("")}trailer << /Root 1 0 R /Size 9 >>\n%%EOF`,
      ),
    );
    if (outcome._tag !== "text") return assert.fail(JSON.stringify(outcome));
    assert.deepStrictEqual(
      outcome.pages[0]!.split("\n").map((line) => line.trim().replaceAll(/ +/g, " ")),
      ["Vendor name: Kestrel Logistics", "Bank account number: 1234 5678"],
    );
  });

  it("imports no sheet whose formulas came without their results", async () => {
    const cell = (ref: string, value: string) => `<c r="${ref}" t="str"><v>${value}</v></c>`;
    const sheet = (total: string) =>
      workbook(
        `<row r="1">${cell("A1", "Team")}${cell("B1", "Total")}</row>` +
          `<row r="2">${cell("A2", "Sales")}${total}</row>`,
      );
    for (const unsaved of ["", "<v></v>"]) {
      const blank = await readSheetFile(sheet(`<c r="B2"><f>8000+9500</f>${unsaved}</c>`));
      if (blank._tag !== "unreadable") return assert.fail(JSON.stringify(blank));
      assert.include(blank.reason, "without their results");
    }
    for (const saved of [
      '<c r="B2"><f>8000+9500</f><v>17500</v></c>',
      '<c r="B2" t="str"><f>IF(C2="","",C2)</f><v></v></c>',
    ])
      assert.strictEqual((await readSheetFile(sheet(saved)))._tag, "sheet");
  });

  it("asks for a statement PDF's password, refuses a wrong one and opens with the right one", async () => {
    const locked = fixture("statement-layout-a-locked.pdf");
    assert.deepStrictEqual(await readStatementFile(locked), { _tag: "needs_password" });
    assert.deepStrictEqual(await readStatementFile(locked, "lake0000"), {
      _tag: "wrong_password",
    });
    const { statement } = await read(locked, "lake4821");
    assert.strictEqual(statement.account, "4821");
    assert.strictEqual(statement.rows.length, 20);
  });

  it("reads an HDFC card PDF: Cr marks payments, foreign spends keep their currency", async () => {
    const { statement } = await read(fixture("statement-layout-b.pdf"));
    assert.strictEqual(statement.kind, "card");
    assert.strictEqual(statement.account, "7710");
    assert.strictEqual(statement.rows.length, 6);
    assert.deepStrictEqual(
      statement.rows.map((row) => row.direction),
      ["debit", "credit", "debit", "debit", "debit", "debit"],
    );
    assert.deepStrictEqual(
      statement.rows.find((row) => row.description.startsWith("PIXELQUILL"))?.foreign,
      { currency: "USD", amountMinor: 1_500 },
    );
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("says a PDF with no text layer is a scan", async () => {
    assert.deepStrictEqual(await readStatementFile(fixture("scanned.pdf")), {
      _tag: "scanned",
      pages: 1,
    });
  });

  it("reads an old binary XLS download", async () => {
    const { statement } = await read(fixture("invented-account.xls"));
    assert.strictEqual(statement.account, "4821");
    assert.deepStrictEqual(
      statement.rows.map((row) => [row.date, row.direction, row.amountMinor, row.balanceMinor]),
      [
        ["2026-10-02", "credit", 11_800_000, 36_800_000],
        ["2026-10-03", "debit", 413_000, 36_387_000],
        ["2026-10-15", "debit", 1_770, 36_385_230],
      ],
    );
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("reads an XLSX with a signed amount column and dates as day serials", async () => {
    const { statement } = await read(
      xlsx([
        ["Invented Bank statement for account XXXX9034"],
        ["Txn Date", "Description", "Reference", "Amount", "Balance"],
        [46297, "Client payment Brightline", "UTR77", 5000, 15000],
        [46298, "Cloud hosting", "", -1200.5, 13799.5],
      ]),
    );
    assert.strictEqual(statement.account, "9034");
    assert.deepStrictEqual(
      statement.rows.map((row) => [row.date, row.direction, row.amountMinor, row.reference]),
      [
        ["2026-10-02", "credit", 500_000, "UTR77"],
        ["2026-10-03", "debit", 120_050, null],
      ],
    );
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("reads a CSV export and an HTML table saved as .xls", async () => {
    const csv = await read(
      text(
        [
          "Date ,Narration ,Value Dat ,Debit Amount ,Credit Amount ,Chq/Ref Number ,Closing Balance",
          '02/10/26 ,"NEFT CR-BRIGHTLINE MEDIA, INV 4" ,02/10/26 ,0.00 ,118000.00 ,N2752 ,368000.00',
          "03/10/26 ,UPI-AWS ,03/10/26 ,4130.00 ,0.00 ,0000627 ,363870.00",
        ].join("\r\n"),
      ),
    );
    assert.deepStrictEqual(
      csv.statement.rows.map((row) => [row.description, row.direction, row.reference]),
      [
        ["NEFT CR-BRIGHTLINE MEDIA, INV 4", "credit", "N2752"],
        ["UPI-AWS", "debit", "0000627"],
      ],
    );
    // It names no currency or account, so the owner picks the currency on the card.
    assert.isDefined(csv.statement.currencyChoice);
    assert.isNull(csv.statement.account);
    // A file's own Currency and Account columns are its currency and account, asked nothing.
    const columns = await read(
      text(
        [
          "Date,Description,Credit,Debit,Balance,Currency,Account",
          "2026-11-01,Invented stationery,,100.00,48800.00,INR,501000981234",
          "2026-11-30,Invented bank fee,,40.00,48760.00,INR,501000981234",
        ].join("\n"),
      ),
    );
    assert.deepInclude(columns.statement, {
      currency: "INR",
      account: "1234",
    });
    assert.notProperty(columns.statement, "accountNumber");
    assert.isUndefined(columns.statement.currencyChoice);
    const mixed = text(
      "HSBC\nDate,Description,Debit,Currency\n2026-12-14,Oak,10,USD\n2026-12-15,Elm,20,EUR",
    );
    assert.strictEqual((await readSheetFile(mixed))._tag, "sheet");
    const html = await read(
      text(
        "<html><body><table><tr><th>Date</th><th>Particulars</th><th>Withdrawals</th><th>Deposits</th><th>Balance</th></tr>" +
          "<tr><td>02-Oct-2026</td><td>Rent &amp; maintenance</td><td>25,000.00</td><td></td><td>75,000.00</td></tr></table></body></html>",
      ),
    );
    assert.deepStrictEqual(
      html.statement.rows.map((row) => [row.date, row.description, row.direction, row.amountMinor]),
      [["2026-10-02", "Rent & maintenance", "debit", 2_500_000]],
    );
  });

  /** Each a person's own: what they said so far, and the rows, the question or the refusal. */
  const DEBIT_CREDIT = "Date,Description,Debit,Credit\n";
  const YEN =
    "93fa95742c93e097652c8f6f8be08be08a7a28897e292c93fc8be08be08a7a28897e290a323032362f31322f30382c834e83822c313236382c0a";
  const MIXED = /more than one currency/;
  const euros = { currency: "EUR" };
  it.each<
    readonly [name: string, file: string | Uint8Array, said: OwnSaid, expected: string | RegExp]
  >([
    // As banks abroad head, part, date and encode them.
    [
      "German, by points and commas",
      "Datum;Beschreibung;Betrag;Saldo\n8. Dez. 2026;WOLKE;-1.045,00;955,00\n9. Dez. 2026;LERCHE;-5,00;950,00",
      euros,
      "2026-12-08 WOLKE -104500, 2026-12-09 LERCHE -500",
    ],
    [
      "Latin-1",
      Buffer.from("Datum;Empf\u00e4nger;Soll\n08.12.26;M\u00fchle;1045,00", "latin1"),
      euros,
      "2026-12-08 M\u00fchle -104500",
    ],
    [
      "French",
      "Date op\u00e9ration;Libell\u00e9;D\u00e9bit(EUROS)\n18/12/2026;NUAGE;1 045,00",
      euros,
      "2026-12-18 NUAGE -104500",
    ],
    [
      "Dutch",
      '"Datum","Naam / Omschrijving","Af Bij","Bedrag (EUR)"\n"20261208","Wolk","Af","1045,00"',
      {},
      "2026-12-08 Wolk -104500",
    ],
    [
      "Japanese, in Shift_JIS",
      Buffer.from(YEN, "hex"),
      { currency: "JPY" },
      "2026-12-08 \u30af\u30e2 -1268",
    ],
    // A name in the file settles neither its days nor its currency.
    [
      "a holder named like a bank",
      `Currency: GBP\nAccount holder: Chase Miller\n${DEBIT_CREDIT}03/04/2026,NOTELY,15.00,`,
      {},
      "asks dates",
    ],
    [
      "a street named like a bank",
      `12 Chase Road\n${DEBIT_CREDIT}2026-04-03,NOTELY,15.00,`,
      {},
      "asks currency",
    ],
    ["years of two digits", `${DEBIT_CREDIT}26-12-01,NOTELY,15.00,`, euros, "asks dates"],
    [
      "years of two digits, moving days",
      `${DEBIT_CREDIT}26-12-01,NOTELY,15.00,\n26-12-05,ORBIT,9.00,`,
      euros,
      "2026-12-01 NOTELY -1500, 2026-12-05 ORBIT -900",
    ],
    // Which way it went: asked unless marks or balances prove it.
    [
      "mostly refunds",
      "Date,Description,Amount\n2026-12-01,NOTELY,50.00\n2026-12-03,PAYMENT,-60.00\n2026-12-04,REFUND,-5.00",
      euros,
      "asks NOTELY, 50.00",
    ],
    [
      "a card with minuses",
      "Credit Card Statement\nDate,Description,Amount\n2026-12-01,NOTELY,-20.00",
      euros,
      "asks NOTELY, -20.00",
    ],
    [
      "that card, said to be paid",
      "Credit Card Statement\nDate,Description,Amount\n2026-12-01,NOTELY,-20.00\n2026-12-02,REFUND,5.00",
      { ...euros, way: "debit" },
      "2026-12-01 NOTELY -2000, 2026-12-02 REFUND 500",
    ],
    ["pluses", "Date,Description,Amount\n2026-12-01,NOTELY,+20.00", euros, "asks NOTELY, +20.00"],
    [
      "a card without totals",
      "Credit Card Statement\nDate,Description,Amount\n2026-12-01,NOTELY,20.00",
      euros,
      "asks NOTELY, 20.00",
    ],
    [
      "minuses that come to what is owed",
      "Previous Balance: 100.00\nTotal Amount Due: 120.00\nDate,Description,Amount\n2026-12-01,NOTELY,-20.00",
      euros,
      "2026-12-01 NOTELY -2000",
    ],
    [
      "marks on the others",
      "Date,Description,Amount\n2026-12-01,NOTELY,20.00\n2026-12-02,ORBIT,5.00 Cr",
      euros,
      "2026-12-01 NOTELY -2000, 2026-12-02 ORBIT 500",
    ],
    // Each table goes by its own headings, and each amount by the one that was charged.
    [
      "columns swapped lower down",
      `${DEBIT_CREDIT}2026-12-01,NOTELY,15.00,\nDate,Description,Credit,Fee,Debit\n2026-12-02,ORBIT,,1.00,9.00`,
      euros,
      "2026-12-01 NOTELY -1500, 2026-12-02 ORBIT -900",
    ],
    [
      "original and billed",
      "Date,Description,Original Amount,Billed Amount,Balance\n2026-12-01,NOTELY,-30.00,-35.10,64.90\n2026-12-02,ORBIT,-1.00,-4.90,60.00",
      euros,
      "2026-12-01 NOTELY -3510, 2026-12-02 ORBIT -490",
    ],
    [
      "two amounts with nothing to tell them",
      "Date,Description,Amount A,Amount B\n2026-12-01,NOTELY,30.00,35.10",
      euros,
      /more than one column of amounts/,
    ],
    [
      "currencies in a column",
      "Date,Description,Debit,Credit,Currency\n2026-12-01,NOTELY,15.00,,USD\n2026-12-02,ORBIT,9.00,,EUR",
      {},
      MIXED,
    ],
    [
      "currencies beside amounts",
      `${DEBIT_CREDIT}2026-12-01,NOTELY,USD 15.00,\n2026-12-02,ORBIT,\u20ac9.00,`,
      {},
      MIXED,
    ],
    [
      "currencies in a column, months first",
      "Date,Description,Debit,Currency\n12/05/2026,NOTELY,10.00,USD\n12/17/2026,ORBIT,3200,JPY",
      {},
      MIXED,
    ],
    // A type says it where the amounts carry no sign.
    [
      "refunds in a column of types",
      "Date,Description,Type,Amount\n2026-12-01,NOTELY,Sale,50.00\n2026-12-02,ORBIT,Refund,20.00",
      { ...euros, way: "debit" },
      "2026-12-01 NOTELY -5000, 2026-12-02 ORBIT 2000",
    ],
    [
      "types beside signs",
      "Date,Description,Type,Amount\n2026-12-01,NOTELY,Sale,50.00\n2026-12-02,ORBIT,Refund,-20.00",
      { ...euros, way: "debit" },
      "2026-12-01 NOTELY -5000, 2026-12-02 ORBIT 2000",
    ],
    [
      "a shop called Total, on a day printed once",
      `${DEBIT_CREDIT}2026-12-01,NOTELY,5.00,\n,TotalEnergies,45.00,\n,TOTAL ACCESS LYON,30.00,\n,Total,80.00,`,
      euros,
      "2026-12-01 NOTELY -500, 2026-12-01 TotalEnergies -4500, 2026-12-01 TOTAL ACCESS LYON -3000",
    ],
    // A point and three digits.
    [
      "thousands, by the others",
      "Datum;Beschreibung;Soll\n01.12.2026;WOLKE;1.200\n02.12.2026;LERCHE;45,50",
      euros,
      "2026-12-01 WOLKE -120000, 2026-12-02 LERCHE -4550",
    ],
    [
      "thousands or not",
      "Datum;Beschreibung;Soll\n01.12.2026;WOLKE;1.200",
      euros,
      /can be read two ways/,
    ],
    [
      "a final balance alone cannot turn a purchase into a refund",
      "Date,Description,Amount,Balance\n2026-12-01,NOTELY,50.00,950.00",
      euros,
      "asks NOTELY, 50.00",
    ],
    // No line goes missing without a word.
    [
      "a day printed once, and lines with none",
      `${DEBIT_CREDIT}2026-12-01,NOTELY,15.00,\n,ORBIT,9.00,\n,Subtotal,24.00,\nPending,KUMO,1.00,\n2026-02-31,LARK,2.00,`,
      euros,
      "2026-12-01 NOTELY -1500, 2026-12-01 ORBIT -900, left 2",
    ],
  ])("a person's own: %s", async (_name, file, own, expected) => {
    const outcome = await readStatementFile(
      typeof file === "string" ? text(file) : file,
      undefined,
      {
        home: "INR",
        own,
      },
    );
    const said =
      outcome._tag === "read"
        ? [
            ...outcome.statement.rows.map(
              ({ amountMinor, date, description, direction }) =>
                `${date} ${description} ${direction === "debit" ? "-" : ""}${amountMinor}`,
            ),
            ...(outcome.statement.left === undefined ? [] : [`left ${outcome.statement.left}`]),
          ].join(", ")
        : outcome._tag === "asks"
          ? `asks ${outcome.ask.about === "way" ? outcome.ask.text : outcome.ask.about}`
          : "reason" in outcome
            ? outcome.reason
            : outcome._tag;
    if (typeof expected === "string") assert.strictEqual(said, expected);
    else assert.match(said, expected);
  });
  it("a person's own workbook: one sheet of lines, a Mac's days, and a formula never worked out", async () => {
    const rows = [
      ["Date", "Description", "Debit"],
      [46_357, "NOTELY", 15],
    ];
    const own = { currency: "EUR" };
    const twice = await readStatementFile(xlsxSheets([rows, rows]), undefined, { own });
    assert.include(JSON.stringify(twice), "more than one sheet");
    const cell = (ref: string, value: string) => `<c r="${ref}" t="str"><v>${value}</v></c>`;
    const mac = workbook(
      `<row r="1">${cell("A1", "Date")}${cell("B1", "Description")}${cell("C1", "Debit")}</row>` +
        `<row r="2"><c r="A2"><v>44895</v></c>${cell("B2", "NOTELY")}<c r="C2"><v>15</v></c></row>` +
        `<row r="3"><c r="A3"><f>A2+1</f></c>${cell("B3", "ORBIT")}<c r="C3"><v>9</v></c></row>`,
      [],
      {
        "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      },
    );
    const { statement } = await read(mac);
    assert.strictEqual(statement.rows[0]!.date, "2026-12-01");
    const theirs = await readStatementFile(mac, undefined, { own });
    if (theirs._tag !== "read") return assert.fail(JSON.stringify(theirs));
    assert.lengthOf(theirs.statement.rows, 1);
    assert.strictEqual(theirs.statement.left, 1);
  });
  it("reads on past a subtotal but never vouches for a partial import", async () => {
    const { statement } = await read(
      text(
        DEBIT_CREDIT +
          "2026-12-14,Oak,15.00,\nTotal for card 1234\n2026-12-15,Elm,,20.00\n,Missing date,10.00,\n2026-12-15,Unreadable,12x,",
      ),
    );
    assert.deepStrictEqual(
      statement.rows.map((row) => row.description),
      ["Oak", "Elm"],
    );
    assert.strictEqual(statement.left, 2);
    assert.strictEqual(statement.check.status, "unchecked");
  });

  it("shows which day it chose for an ambiguous dotted date, but trusts dates that prove the order", async () => {
    const company = (date: string) =>
      readStatementFile(text(`${DEBIT_CREDIT}${date},Lake,5.00,`), undefined, { home: "USD" });
    const guessed = await company("03.04.2026");
    if (guessed._tag !== "read") return assert.fail(guessed._tag);
    assert.strictEqual(guessed.statement.rows[0]!.date, "2026-04-03");
    assert.include(guessed.statement.check.line, "03.04.2026 as 2026-04-03");
    const known = await company("03.14.2026");
    if (known._tag !== "read") return assert.fail(known._tag);
    assert.strictEqual(known.statement.rows[0]!.date, "2026-03-14");
    assert.notInclude(known.statement.check.line, "03.14.2026");
  });

  it("a bank that was paid says nothing of the company statement's own country", async () => {
    const paid = await readStatementFile(
      text(`${DEBIT_CREDIT}03/04/2026,TRANSFER TO CHASE,20.00,`),
      undefined,
      { home: "GBP" },
    );
    if (paid._tag !== "read") return assert.fail(paid._tag);
    assert.include(paid.statement, { currency: "GBP" });
    assert.strictEqual(paid.statement.rows[0]!.date, "2026-04-03");
  });

  it("reads complete direction markers, not the first letter of a transaction type", async () => {
    const header = "Date,Description,Type,Amount";
    const { statement } = await read(
      text(
        [
          header,
          "2026-04-01,Income,Direct Deposit,5000.00",
          "2026-04-02,Check,Check,-1200.00",
          "2026-04-03,Shop,Card Purchase,-300.00",
          "2026-04-04,Cash,Cash Withdrawal,-200.00",
          "2026-04-05,Transfer,DR,20.00",
          "2026-04-06,Refund,C,25.00",
        ].join("\n"),
      ),
    );
    assert.deepStrictEqual(
      statement.rows.map((row) => row.direction),
      ["credit", "debit", "debit", "debit", "debit", "credit"],
    );
    assert.strictEqual(statement.check.status, "unchecked");

    for (const conflict of [
      "Credit,-25.00",
      "D,+25.00",
      "CR,25.00 DR",
      "DR,25.00 CR",
      ",-25.00 CR",
      ",+25.00 DR",
    ]) {
      const result = await readStatementFile(text(header + "\n2026-04-01,Transfer," + conflict));
      assert.strictEqual(result._tag, "unreadable", conflict);
    }
  });

  it("checks whole direction words inside a transaction type against its sign", async () => {
    const header = "Date,Description,Type,Amount\n";
    for (const entry of [
      "Direct Debit,+50.00",
      "Cash Deposit,-50.00",
      "Debit Credit,+50.00",
      "Card Purchase,50.00",
    ]) {
      const result = await readStatementFile(text(header + "2026-04-01,Utility," + entry));
      assert.strictEqual(result._tag, "unreadable", entry);
    }
    const { statement } = await read(
      text(
        header +
          [
            "2026-04-01,Utility,Direct Debit,50.00",
            "2026-04-02,Rent,Standing Order Debit,200.00",
            "2026-04-03,Cash,Cash Deposit,500.00",
            "2026-04-04,Refund,Direct Credit,100.00",
          ].join("\n"),
      ),
    );
    assert.deepStrictEqual(
      statement.rows.map((row) => row.direction),
      ["debit", "debit", "credit", "credit"],
    );
  });

  it.each([
    ["Balance Brought Forward", "Balance Carried Forward"],
    ["Opening Bal", "Closing Bal"],
    ["B/F", "C/F"],
  ])("uses %s to prove the first unsigned movement in a PDF", async (opening, closing) => {
    const { statement } = await read(
      pdf([
        [
          [opening + ": 1000.00"],
          ["Date", "Description", "Amount", "Balance"],
          ["2026-04-01", "Cafe", "100.00", "900.00"],
          ["2026-04-02", "Refund", "50.00", "950.00"],
          [closing + ": 950.00"],
        ].map((cells) => cells.map((text, i) => ({ text, x: [40, 140, 380, 485][i]! }))),
      ]),
    );
    assert.deepStrictEqual([statement.openingMinor, statement.closingMinor], [100_000, 95_000]);
    assert.deepStrictEqual(
      statement.rows.map((row) => row.direction),
      ["debit", "credit"],
    );
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("does not infer an unsigned debit from page-only labels", async () => {
    const result = await readStatementFile(
      pdf([
        [
          ["Last Statement Balance: 1000.00"],
          ["Date", "Description", "Amount", "Balance"],
          ["2026-04-01", "Cafe", "100.00", "900.00"],
          ["2026-04-02", "Refund", "50.00", "950.00"],
          ["Amount Due: 950.00"],
        ].map((cells) => cells.map((text, i) => ({ text, x: [40, 140, 380, 485][i]! }))),
      ]),
    );
    assert.strictEqual(result._tag, "unreadable");
  });

  it.each([
    "Opening Balance (INR),Closing Balance (INR)\n1000.00,850.00",
    "Opening Balance as on 01-04-2026,Closing Balance as on 30-04-2026\n1000.00,850.00",
    "Opening Balance,Closing Balance (₹)\n1000.00,850.00",
    "2026-03-31,Previous period,123.00\nOpening Balance: 1000.00\nClosing Balance: 850.00",
  ])("reads the balances above the header: %s", async (summary) => {
    const { statement } = await read(
      text(
        [
          summary,
          "Date,Description,Amount,Balance",
          "2026-04-01,Cafe,100.00,900.00",
          "2026-04-02,Gas,50.00,850.00",
        ].join("\n"),
      ),
    );
    assert.deepStrictEqual([statement.openingMinor, statement.closingMinor], [100_000, 85_000]);
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it.each([
    "Previous Balance (Rs.),Total Amount Due (Rs.)\n1000.00,1150.00",
    "Previous payments,Previous Balance,Total Amount Due*\n10.00,1000.00,1150.00",
    "Previous Balance: 1000.00\nMin. Amount Due: 250.00\nTotal Amount Due: 1150.00",
    "Previous Balance: 1000.00\nMinimum Amount Due: 250.00\nTotal Amount Due: 1150.00",
    "Previous Balance: 1000.00\nMin Amt Due: 250.00,Total Amount Due: 1150.00",
  ])("uses the card's total due: %s", async (summary) => {
    const { statement } = await read(
      text(
        [
          "Credit Card Statement",
          summary,
          "Date,Description,Amount,Balance",
          "2026-04-01,Cafe,100.00,1100.00",
          "2026-04-02,Gas,50.00,1150.00",
        ].join("\n"),
      ),
    );
    assert.deepStrictEqual([statement.openingMinor, statement.closingMinor], [100_000, 115_000]);
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("ignores interest amount due before the account's closing balance", async () => {
    const { statement } = await read(
      text(
        [
          "Opening Balance: 1000.00",
          "Date,Description,Amount,Balance",
          "2026-04-01,Cafe,100.00,900.00",
          "2026-04-02,Gas,50.00,850.00",
          "Interest amount due: 12.00",
          "Closing Balance: 850.00",
        ].join("\n"),
      ),
    );
    assert.strictEqual(statement.closingMinor, 85_000);
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("keeps transactions whose descriptions start with balance labels", async () => {
    const { statement } = await read(
      text(
        [
          "Date,Description,Amount,Balance",
          "2026-04-01,Opening Bal transfer,-100.00,900.00",
          "2026-04-02,B/F adjustment,-50.00,850.00",
        ].join("\n"),
      ),
    );
    assert.isNull(statement.openingMinor);
    assert.deepStrictEqual(
      statement.rows.map((row) => row.description),
      ["Opening Bal transfer", "B/F adjustment"],
    );
  });

  it("uses only the statement's ends, not the balances carried between pages", async () => {
    const { statement } = await read(
      text(
        [
          "Date,Description,Amount,Balance",
          "2026-04-01,B/F,,1000.00",
          "2026-04-01,Cafe,100.00,900.00",
          "C/F: 900.00",
          "B/F: 900.00",
          "2026-04-02,Refund,50.00,950.00",
          "C/F: 950.00",
        ].join("\n"),
      ),
    );
    assert.deepStrictEqual([statement.openingMinor, statement.closingMinor], [100_000, 95_000]);
    assert.strictEqual(statement.check.status, "adds_up");
  });

  it("does not take a transaction's words for a missing opening balance", async () => {
    const result = await readStatementFile(
      pdf([
        [
          ["Date", "Description", "Amount", "Balance"],
          ["2026-04-01", "Brought forward", "100.00", "200.00"],
        ].map((cells) => cells.map((text, i) => ({ text, x: [40, 140, 380, 485][i]! }))),
      ]),
    );
    if (result._tag !== "unreadable") return assert.fail(result._tag);
    assert.include(result.reason, "previous balance");
  });

  it("checks repeated balances against each day's net in either file order", async () => {
    const entries = [
      "2026-04-01,Cafe,-100.00,850.00",
      "2026-04-01,Gas,-50.00,850.00",
      "2026-04-02,Refund,200.00,975.00",
      "2026-04-02,Train,-75.00,975.00",
    ];
    const header = "Opening Balance: 1000.00\nDate,Description,Amount,Balance";
    for (const order of [entries, entries.toReversed()]) {
      const { statement } = await read(text([header, ...order].join("\n")));
      assert.strictEqual(statement.check.status, "adds_up");
      assert.deepStrictEqual(
        statement.rows.map((row) => row.direction),
        order.map((line) => (line.includes("Refund") ? "credit" : "debit")),
      );
    }
    // The final total still fits, but the first day doesn't. A partial repeat isn't a daily column.
    const csv = [header, ...entries].join("\n");
    for (const broken of [
      csv.replaceAll("850.00", "840.00"),
      csv.replace("975.00", "1050.00"),
      csv.replace("Amount,Balance", "Amount,Running Balance"),
    ]) {
      assert.strictEqual((await readStatementFile(text(broken)))._tag, "unreadable");
    }
  });

  it.each([
    ["Debit,Credit", "200.00,", ",50.00", "credit"],
    ["Amount", "100.00", "50.00", "debit"],
  ])("checks %s against the day's balance", async (columns, first, second, direction) => {
    const { statement } = await read(
      text(
        [
          "Opening Balance: 1000.00",
          "Date,Description," + columns + ",Balance",
          "2026-04-01,Cafe," + first + ",850.00",
          "2026-04-01,Train," + second + ",850.00",
        ].join("\n"),
      ),
    );
    assert.strictEqual(statement.check.status, "adds_up");
    assert.deepStrictEqual(
      statement.rows.map((row) => row.direction),
      ["debit", direction],
    );
  });

  it("follows running balances across value dates, even when the dates suggest the wrong order", async () => {
    const header = "Opening Balance: 1000.00\nDate,Description,Amount,Balance";
    const rows = [
      "2026-04-03,Cafe,100.00,900.00",
      "2026-04-02,Utility,50.00,850.00",
      "2026-04-04,Refund,500.00,1350.00",
    ];
    for (const last of [rows[2]!, rows[2]!.replace("04-04", "04-01")]) {
      const entries = [...rows.slice(0, 2), last];
      for (const order of [entries, entries.toReversed()]) {
        const { statement } = await read(text([header, ...order].join("\n")));
        assert.strictEqual(statement.check.status, "adds_up");
        assert.deepStrictEqual(
          statement.rows.map((row) => [row.description, row.direction]),
          order.map((line) => [line.split(",")[1], line.includes("Refund") ? "credit" : "debit"]),
        );
      }
    }
  });

  it("names the first broken movement when neither balance chain fits", async () => {
    for (const first of ["2026-04-03", "2026-04-01"]) {
      const result = await readStatementFile(
        text(
          [
            "Opening Balance: 1000.00",
            "Date,Description,Amount,Balance",
            `${first},Cafe,-100.00,900.00`,
            "2026-04-02,Utility,-50.00,840.00",
            "2026-04-04,Refund,+500.00,1350.00",
          ].join("\n"),
        ),
      );
      if (result._tag !== "unreadable") return assert.fail(result._tag);
      assert.match(result.reason, /running balance.*2026-04-02.*row 2/i);
    }
  });

  it("names the column that disagrees with a running balance", async () => {
    const header =
      "Opening Balance: 1000.00\nDate,Description,Debit,Credit,Balance\n2026-04-01,Transfer,";
    for (const [entry, column] of [
      [",200.00,800.00", "credit"],
      ["200.00,,1200.00", "debit"],
    ] as const) {
      const result = await readStatementFile(text(header + entry));
      if (result._tag !== "unreadable") return assert.fail(result._tag);
      assert.include(result.reason, column + " column");
      assert.include(result.reason, "running balance");
      assert.include(result.reason, "2026-04-01");
    }
    assert.strictEqual(
      (await read(text(header + ",200.00,1200.00"))).statement.check.status,
      "adds_up",
    );
  });

  it("names the Dr/Cr column when its mark contradicts the balance", async () => {
    const result = await readStatementFile(
      text(
        "Opening Balance: 1000.00\nDate,Description,Dr/Cr,Amount,Balance\n2026-04-01,Cafe,CR,50.00,950.00",
      ),
    );
    if (result._tag !== "unreadable") return assert.fail(result._tag);
    assert.include(result.reason, "Dr/Cr column");
  });

  it("asks only for the missing closing balance when both orders fit the opening", async () => {
    const result = await readStatementFile(
      text(
        [
          "Opening Balance: 100.00",
          "Date,Description,Amount,Balance",
          "2026-04-01,Cafe,10.00,110.00",
          "2026-04-01,Train,10.00,100.00",
          "2026-04-01,Refund,10.00,90.00",
        ].join("\n"),
      ),
    );
    if (result._tag !== "unreadable") return assert.fail(result._tag);
    assert.include(result.reason, "closing balance");
    assert.notInclude(result.reason, "opening");
  });

  it("refuses contradictory running balances and redundant amount columns", async () => {
    const signed =
      "Date,Description,Amount,Balance\n2026-04-01,Cafe,-50.00,900.00\n2026-04-02,Payment,-100.00,";
    const split = "Date,Description,Debit,Credit,Amount\n2026-04-01,Cafe,";
    for (const data of [
      signed + "+800.00 Dr",
      signed + "-800.00 Cr",
      split + "50.00,,+50.00",
      split + ",100.00,-100.00",
      split + "50.00,,50.00 CR",
      split + "50.00,,-150.00",
    ]) {
      const result = await readStatementFile(text(data));
      assert.strictEqual(result._tag, "unreadable", data);
    }
    const paired = await read(text(split + "50.00,,-50.00\n2026-04-02,Deposit,,100.00,+100.00"));
    assert.deepStrictEqual(
      paired.statement.rows.map((row) => row.direction),
      ["debit", "credit"],
    );
    const coherent = await read(text(signed + "+800.00 Cr"));
    assert.strictEqual(coherent.statement.check.status, "adds_up");
  });

  it("checks the sign of a paid-off card across all balances and holds a mixed convention for review", async () => {
    const file = text(
      [
        "Chase Card Statement",
        "Currency: USD",
        "Opening Balance: 0.00",
        "Date,Description,Amount,Balance",
        "03/08/2026,Payment,250.00,0.00",
        "03/04/2026,Oak,-250.00,-250.00",
        ",Minimum Amount Due,25.00,",
      ].join("\n"),
    );
    const { statement } = await read(file);
    assert.strictEqual(statement.kind, "card");
    assert.strictEqual(statement.check.status, "adds_up");
    assert.notInclude(statement.check.line, "Check the dates");
    assert.deepStrictEqual(
      statement.rows.map((row) => [row.date, row.direction]),
      [
        ["2026-03-08", "credit"],
        ["2026-03-04", "debit"],
      ],
    );
    const mixed = text(
      "Currency: USD\nCredit Card Statement\nOpening Balance: 50.00\nDate,Description,Amount,Balance\n2026-12-14,Oak,-250.00,-200.00",
    );
    assert.strictEqual((await read(mixed)).statement.check.status, "unchecked");
    const own = await readStatementFile(mixed, undefined, { own: {} });
    if (own._tag !== "asks") return assert.fail(own._tag);
    assert.strictEqual(own.ask.about, "way");
  });

  it("uses the card's debt convention for both signs, not the account convention", async () => {
    const header = "Credit Card Statement\nCard No: XXXX XXXX XXXX 7777\nDate,Description,Amount\n";
    const data = "2026-04-01,Cafe,+200.00\n2026-04-02,Payment,-100.00";
    for (const entries of [
      data,
      data.replace("+", ""),
      data.replace("+200.00", "+200.00 DR").replace("-100.00", "-100.00 CR"),
    ]) {
      const { statement } = await read(text(header + entries));
      assert.strictEqual(statement.kind, "card");
      assert.deepStrictEqual(
        statement.rows.map((row) => row.direction),
        ["debit", "credit"],
      );
    }
    const conflict = await readStatementFile(text(header + data.replace("+200.00", "+200.00 CR")));
    assert.strictEqual(conflict._tag, "unreadable");
  });

  it("holds an unsigned card payment until a previous balance proves it", async () => {
    const rows = ["2026-04-01,AutoPay Payment,500.00,1000.00", "2026-04-02,Cafe,200.00,1200.00"];
    for (const number of ["Card No: XXXX XXXX XXXX 7777", ""]) {
      const header = ["Credit Card Statement", number, "Date,Description,Amount,Balance"];
      for (const order of [rows, rows.toReversed()]) {
        const data = [...header, ...order].join("\n");
        const result = await readStatementFile(text(data));
        if (result._tag !== "unreadable") return assert.fail(result._tag);
        assert.include(result.reason, "2026-04-01");
        assert.include(result.reason, "previous balance");
        assert.include(result.reason, "row " + (order.indexOf(rows[0]!) + 1));
        const { statement } = await read(text("Previous Balance: 1500.00\n" + data));
        assert.strictEqual(statement.kind, "card");
        assert.strictEqual(statement.check.status, "adds_up");
        assert.strictEqual(statement.rows[order.indexOf(rows[0]!)]!.direction, "credit");
      }
    }
    // No running balances: a starting balance alone can't prove unmarked spends either.
    const noEnd = await readStatementFile(
      text(
        [
          "Credit Card Statement",
          "Previous Balance: 1500.00",
          "Date,Description,Amount",
          "2026-04-01,AutoPay Payment,500.00",
          "2026-04-02,Cafe,200.00",
        ].join("\n"),
      ),
    );
    assert.strictEqual(noEnd._tag, "unreadable");
  });

  it("checks card balance signs against dues, including the previous and closing balances", async () => {
    const data = [
      "Credit Card Statement",
      "Card No: XXXX XXXX XXXX 7777",
      "Previous Balance: +100.00 Dr",
      "Closing Balance: -500.00 Cr",
      "Date,Description,Amount,Balance",
      "2026-04-01,Payment,-600.00,-500.00 Cr",
    ].join("\n");
    const { statement } = await read(text(data));
    assert.deepStrictEqual(
      [statement.openingMinor, statement.closingMinor, statement.rows[0]!.balanceMinor],
      [10000, -50000, -50000],
    );
    assert.strictEqual(statement.check.status, "adds_up");
    assert.strictEqual(
      (await readStatementFile(text(data.replaceAll("Cr", "Dr"))))._tag,
      "unreadable",
    );
    const doubted = await read(text(data.replace("Dr", "Cr")));
    assert.isNull(doubted.statement.openingMinor);
    assert.strictEqual(doubted.statement.rows[0]!.direction, "credit");
    assert.isTrue(doubted.statement.balancesDiffer);
  });

  it.each([
    [
      "an opening's sign against its mark",
      "Opening Balance: +950.00 Dr\nDate,Description,Amount,Balance\n2026-04-01,Cafe,-50.00,900.00\n2026-04-02,Refund,100.00,1000.00",
      [null, null],
    ],
    [
      "a closing's sign against its mark",
      "Opening Balance: 950.00\nClosing Balance: -1000.00 Cr\nDate,Description,Debit,Credit\n2026-04-01,Cafe,50.00,\n2026-04-02,Refund,,100.00",
      [95_000, null],
    ],
    [
      "the summary against the table's opening line",
      "Opening Balance: 100.00\nDate,Description,Amount,Balance\n2026-04-01,Opening Balance,950.00,950.00\n2026-04-01,Cafe,50.00,900.00\n2026-04-02,Refund,100.00,1000.00",
      [null, null],
    ],
    [
      "the summary against the table's closing line",
      "Closing Balance: 100.00\nDate,Description,Debit,Credit,Balance\n2026-04-01,Cafe,50.00,,900.00\n2026-04-02,Refund,,100.00,1000.00\n2026-04-02,Closing Balance,,1000.00,1000.00",
      [null, null],
    ],
    [
      "an opening line against its own column",
      "Date,Description,Debit,Credit,Balance\n2026-04-01,Opening Balance,950.00,,950.00\n2026-04-01,Cafe,50.00,,900.00\n2026-04-02,Refund,,100.00,1000.00",
      [null, null],
    ],
  ])("keeps the payments and no doubtful balance: %s", async (_name, file, balances) => {
    for (const own of [undefined, {}]) {
      const outcome = await readStatementFile(text(file), undefined, own && { own });
      // A person's own file may need its currency first; a company's is read in the home one.
      const result =
        outcome._tag === "asks"
          ? await readStatementFile(text(file), undefined, { own: { currency: "INR" } })
          : outcome;
      if (result._tag !== "read") return assert.fail(JSON.stringify(result));
      const { statement } = result;
      assert.deepStrictEqual(
        statement.rows.map((row) => [row.description, row.amountMinor, row.direction]),
        [
          ["Cafe", 5_000, "debit"],
          ["Refund", 10_000, "credit"],
        ],
      );
      assert.deepStrictEqual([statement.openingMinor, statement.closingMinor], balances);
      assert.isTrue(statement.balancesDiffer);
      assert.strictEqual(statement.check.status, "unchecked");
      assert.include(statement.check.line, "balances in this statement don't agree");
    }
  });

  it("leaves out and counts a line with two figures in one column, and still checks the rest", async () => {
    const at = (cells: ReadonlyArray<readonly [number, string]>) =>
      cells.map(([x, text]) => ({ x, text }));
    const page = (...rows: ReadonlyArray<ReadonlyArray<readonly [number, string]>>) =>
      pdf([[at([[35, "Currency: INR"]]), at([[35, "Opening Balance: 1000.00"]]), ...rows.map(at)]]);
    const head = [
      [35, "Date"],
      [100, "Description"],
      [300, "Debit"],
      [400, "Credit"],
      [500, "Balance"],
    ] as const;
    const row = (day: string, name: string, x: number, amount: string, balance: string) =>
      [
        [35, day],
        [100, name],
        [x, amount],
        [500, balance],
      ] as const;
    const cafe = row("2026-04-01", "Cafe", 300, "100.00", "900.00");
    const twice = [
      [35, "2026-04-02"],
      [100, "Gas"],
      [285, "15.00"],
      [318, "50.00"],
      [500, "850.00"],
    ] as const;
    const refund = row("2026-04-03", "Refund", 400, "25.00", "875.00");
    for (const rows of [
      [cafe, twice, [[100, "pump 4"]] as const, refund],
      [refund, twice, cafe],
      [cafe, twice.slice(0, -1), refund],
    ])
      for (const own of [undefined, {}]) {
        const result = await readStatementFile(page(head, ...rows), undefined, own && { own });
        if (result._tag !== "read") return assert.fail(JSON.stringify(result));
        const { statement } = result;
        assert.deepStrictEqual(
          statement.rows
            .map((one) => [one.date, one.description, one.amountMinor, one.direction])
            .toSorted(),
          [
            ["2026-04-01", "Cafe", 10_000, "debit"],
            ["2026-04-03", "Refund", 2_500, "credit"],
          ],
        );
        assert.strictEqual(statement.left, 1);
        assert.strictEqual(statement.check.status, "unchecked");
        assert.include(statement.check.line, "Possible payments left unread: 1.");
      }
    // The gap excuses no other line.
    const wrong = await readStatementFile(
      page(head, cafe, twice, row("2026-04-03", "Refund", 400, "25.00", "999.00")),
    );
    assert.strictEqual(wrong._tag, "unreadable");
    // Without a balance on the line left out, nothing says which way the next unsigned amount went.
    const amounts = [
      [35, "Date"],
      [100, "Description"],
      [300, "Amount"],
      [500, "Balance"],
    ] as const;
    const next = row("2026-04-03", "Refund", 300, "25.00", "875.00");
    const known = await read(page(amounts, cafe, twice, next));
    assert.deepStrictEqual(
      known.statement.rows.map((one) => one.direction),
      ["debit", "credit"],
    );
    for (const options of [{}, { own: {} }]) {
      const unknown = await readStatementFile(
        page(amounts, cafe, twice.slice(0, -1), next),
        undefined,
        options,
      );
      if (unknown._tag !== "unreadable") return assert.fail(unknown._tag);
      assert.include(unknown.reason, "couldn't tell whether the amount on 2026-04-03");
    }
  });

  it("never guesses which way money went when the balances disagree", async () => {
    // No other balance vouches for the columns, so their person says.
    const crossed = text(
      "Currency: INR\nDate,Description,Debit,Credit,Balance\n2026-04-01,Opening Balance,950.00,,950.00\n2026-04-01,Cafe,50.00,,\n2026-04-02,Refund,,100.00,",
    );
    assert.deepStrictEqual(await readStatementFile(crossed, undefined, { own: {} }), {
      _tag: "asks",
      ask: { about: "way", text: "Cafe, 50.00" },
    });
    for (const [way, first, second] of [
      ["debit", "debit", "credit"],
      ["credit", "credit", "debit"],
    ] as const) {
      const said = await readStatementFile(crossed, undefined, { own: { way } });
      if (said._tag !== "read") return assert.fail(JSON.stringify(said));
      assert.deepStrictEqual(
        said.statement.rows.map((row) => row.direction),
        [first, second],
      );
    }
    // Neither opening leads to 900, and one answer can't settle amounts that went both ways.
    const unsigned = text(
      "Currency: INR\nOpening Balance: 100.00\nDate,Description,Amount,Balance\n2026-04-01,Opening Balance,2000.00,2000.00\n2026-04-01,Cafe,50.00,900.00\n2026-04-02,Refund,100.00,1000.00",
    );
    for (const options of [{}, { own: {} }]) {
      const result = await readStatementFile(unsigned, undefined, options);
      if (result._tag !== "unreadable") return assert.fail(result._tag);
      assert.include(result.reason, "couldn't tell whether the amount on 2026-04-01");
    }
  });

  it("checks a single day's signed movements in the order proved by the balances", async () => {
    const rows = ["2026-04-01,Cafe,-10.00,90.00", "2026-04-01,Cash,-20.00,70.00"];
    for (const order of [rows, rows.toReversed()]) {
      const { statement } = await read(
        text(["Date,Description,Amount,Balance", ...order].join("\n")),
      );
      assert.strictEqual(statement.check.status, "adds_up");
      assert.deepStrictEqual(
        statement.rows.map((row) => row.description),
        order.map((row) => row.split(",")[1]),
      );
      assert.deepStrictEqual(
        statement.rows.map((row) => row.index),
        [0, 1],
      );
    }
  });

  it("holds a same-day statement when both orders balance but give different closings", async () => {
    const header = "Date,Description,Amount,Balance";
    const rows = ["2026-12-05,Salary,+10.00,110.00", "2026-12-05,Groceries,-10.00,100.00"];
    // A missing final balance can also leave two different last printed balances.
    const partial = [...rows, "2026-12-05,Refund,+10.00,"];
    for (const order of [partial, partial.toReversed()]) {
      const result = await readStatementFile(text([header, ...order].join("\n")));
      assert.strictEqual(result._tag, "unreadable");
    }
    for (const order of [rows, rows.toReversed()]) {
      const data = [header, ...order].join("\n");
      const result = await readStatementFile(text(data));
      assert.strictEqual(result._tag, "unreadable", data);
      for (const boundary of ["Opening Balance: 100.00", "Closing Balance: 100.00"]) {
        const { statement } = await read(text(boundary + "\n" + data));
        assert.strictEqual(statement.check.status, "adds_up");
        assert.match(statement.check.line, /= .*100\.00\.$/);
      }
    }
  });

  it("uses the whole day when the first two balances fit either order", async () => {
    const rows = [
      "2026-12-05,Salary,+10.00,110.00",
      "2026-12-05,Groceries,-10.00,100.00",
      "2026-12-05,Cafe,-20.00,80.00",
      "2026-12-05,Refund,+20.00,100.00",
    ];
    for (const order of [rows, rows.toReversed()]) {
      const { statement } = await read(
        text(["Date,Description,Amount,Balance", ...order].join("\n")),
      );
      assert.strictEqual(statement.check.status, "adds_up");
      assert.match(statement.check.line, /= .*100\.00\.$/);
    }
  });

  it("settles unsigned rows chronologically and refuses to guess the first movement", async () => {
    const header = "Date,Description,Amount,Balance";
    const rows = [
      "2026-04-01,C,200.00,1000.00",
      "2026-04-03,B,200.00,800.00",
      "2026-04-05,A,200.00,600.00",
    ];
    for (const order of [rows, rows.toReversed()]) {
      const data = [header, ...order].join("\n");
      const unknown = await readStatementFile(text(data));
      assert.strictEqual(unknown._tag, "unreadable");
      const { statement } = await read(text("Opening Balance: 1200.00\n" + data));
      assert.strictEqual(statement.check.status, "adds_up");
      assert.deepStrictEqual(
        statement.rows.map((row) => row.description),
        order.map((line) => line.split(",")[1]),
      );
      assert.deepStrictEqual(
        statement.rows.map((row) => row.direction),
        ["debit", "debit", "debit"],
      );
      const marked = await read(text(data.replace("C,200.00", "C,200.00 CR")));
      assert.deepStrictEqual(
        marked.statement.rows.map((row) => row.direction),
        order.map((line) => (line.includes(",C,") ? "credit" : "debit")),
      );
      assert.strictEqual(marked.statement.check.status, "adds_up");
    }
  });

  it("says plainly when the balances don't add up, instead of guessing", async () => {
    const { statement } = await read(
      text(
        [
          '"Opening Balance: 1,000.00"',
          '"Closing Balance: 1,600.00"',
          "Date,Narration,Withdrawal,Deposit,Balance",
          "01/10/2026,Deposit,,500.00,",
          "02/10/2026,Coffee,20.00,,",
        ].join("\n"),
      ),
    );
    assert.strictEqual(statement.check.status, "off");
    assert.include(statement.check.line, "₹1,480.00");
    assert.include(statement.check.line, "₹120.00 apart");
    const jumped = checkBalances(
      "account",
      [
        { ...statement.rows[0]!, balanceMinor: 150_000 },
        { ...statement.rows[1]!, balanceMinor: 140_000 },
      ],
      100_000,
      null,
      "INR",
    );
    assert.strictEqual(jumped.status, "off");
    assert.include(jumped.line, "row 2");
  });

  // A US statement dated 03/04/2026 was read as 3 April: dates were always read day first.
  describe("a statement's date order", () => {
    const ledger = (dates: ReadonlyArray<string>) =>
      text(
        [
          "Date,Description,Withdrawal,Deposit,Balance",
          `${dates[0]},Opening deposit,,500.00,500.00`,
          `${dates[1]},Coffee,20.00,,480.00`,
          `${dates[2]},Rent,400.00,,80.00`,
        ].join("\n"),
      );
    const days = async (dates: ReadonlyArray<string>, home?: string) => {
      const outcome = await readStatementFile(
        ledger(dates),
        undefined,
        home === undefined ? {} : { home },
      );
      if (outcome._tag !== "read") return assert.fail(JSON.stringify(outcome));
      return {
        days: outcome.statement.rows.map((row) => row.date),
        check: outcome.statement.check.status,
        currency: outcome.statement.currency,
      };
    };

    it("reads month first for a company at home in the US, day first for one in India", async () => {
      const ambiguous = ["03/04/2026", "03/05/2026", "03/06/2026"];
      assert.deepStrictEqual(await days(ambiguous, "USD"), {
        days: ["2026-03-04", "2026-03-05", "2026-03-06"],
        check: "adds_up",
        currency: "USD",
      });
      assert.deepStrictEqual((await days(ambiguous, "INR")).days, [
        "2026-04-03",
        "2026-05-03",
        "2026-06-03",
      ]);
    });

    it("lets the statement's own dates decide over the company's region", async () => {
      // A day above 12 anywhere in the column shows the order, whoever reads it.
      assert.deepStrictEqual((await days(["03/04/2026", "03/14/2026", "03/20/2026"], "INR")).days, [
        "2026-03-04",
        "2026-03-14",
        "2026-03-20",
      ]);
      assert.deepStrictEqual((await days(["03/04/2026", "14/04/2026", "20/04/2026"], "USD")).days, [
        "2026-04-03",
        "2026-04-14",
        "2026-04-20",
      ]);
    });

    it("checks out on balances whichever way the days are read: the balance check can't catch a swap", async () => {
      // Settles the open question: balances follow the rows' order and amounts, never their dates,
      // so only the region and the statement's own dates can get the order right.
      const swapped = await readStatementFile(
        ledger(["03/04/2026", "03/05/2026", "03/06/2026"]),
        undefined,
        { home: "INR" },
      );
      if (swapped._tag !== "read") return assert.fail(swapped._tag);
      assert.strictEqual(swapped.statement.check.status, "adds_up");
    });
  });

  // A €12,00 debit was read as €1,200 with balances scaled alike, so "It adds up" and a match
  // started ticked. Each amount now reads by its own marks alone; a lone "1,200" or "1.200" as before.
  describe("a statement's decimal mark", () => {
    it("honors three decimal places and the selected grouping for dinar statements", () => {
      for (const mark of [".", ","] as const) {
        assert.strictEqual(
          parseAmount("1,234", 3, "account", mark)?.minor,
          mark === "," ? 1234 : 1234000,
        );
        assert.strictEqual(
          parseAmount("1.234", 3, "account", mark)?.minor,
          mark === "." ? 1234 : 1234000,
        );
      }
    });
    it("never checks a three-place statement at a thousand times its value", async () => {
      const file = (start: string, end: string) =>
        text(
          `Currency: TND\nOpening Balance;${start}\nDate;Description;Credit;Balance\n2026-12-14;Elm;20,125;${end}`,
        );
      const unclear = await readStatementFile(file("100,000", "120,125"));
      assert.strictEqual(unclear._tag, "unreadable");
      for (const [start, end] of [
        ["0,500", "20,625"],
        ["1.200,000", "1.220,125"],
      ] as const) {
        const { statement } = await read(file(start, end));
        assert.strictEqual(statement.rows[0]?.amountMinor, 20125);
        assert.strictEqual(statement.check.status, "adds_up");
      }
    });
    it("names the selected statement and every other populated sheet, not empty tabs", async () => {
      const file = xlsxSheets([
        [["Cover"]],
        [],
        [
          ["Currency: KWD"],
          ["B/F", "C/F"],
          [2, 0.766],
          ["Date", "Description", "Debit", "Credit"],
          ["2026-11-20", "Harbor", "1,234", ""],
        ],
        [["Other"], ["Payment"]],
      ]);
      const read = await readSheetFile(file, undefined, { decimalMark: "," });
      if (read._tag !== "read") return assert.fail(JSON.stringify(read));
      assert.strictEqual(read.statement.rows[0]?.amountMinor, 1234);
      assert.strictEqual(read.sheet, "Sheet3");
      assert.deepStrictEqual(read.sheets, ["Sheet1", "Sheet3", "Sheet4"]);
    });
    const eur = (...lines: ReadonlyArray<string>) => text(["Currency: EUR", ...lines].join("\n"));
    const forward = (balances: string, debit: string) =>
      eur("B/F;C/F", balances, "Date;Description;Debit;Credit", `2026-11-20;Harbor;${debit};`);
    const outcome = async (bytes: Uint8Array) => {
      const read = await readStatementFile(bytes);
      if (read._tag !== "read") return assert.fail(JSON.stringify(read));
      const { statement } = read;
      return {
        amounts: statement.rows.map((row) => row.amountMinor),
        opening: statement.openingMinor,
        closing: statement.closingMinor,
        check: statement.check.status,
      };
    };

    it("keeps trailing signs on balances and all groups of a foreign price", async () => {
      const { statement } = await read(
        eur(
          "Opening Balance: (1 000,00)",
          "Date;Description;Amount;Balance",
          "2026-12-14;Oak USD 1.234,56 14/12/2026;200,00-;1 200,00-",
          "Closing Balance: 1 200,00-",
        ),
      );
      assert.deepStrictEqual([statement.openingMinor, statement.closingMinor], [-100000, -120000]);
      assert.deepStrictEqual(statement.rows[0]?.foreign, { currency: "USD", amountMinor: 123456 });
      assert.strictEqual(statement.check.status, "adds_up");
    });
    it("reads a decimal comma as cents, balances included", async () => {
      assert.deepStrictEqual(await outcome(forward("100,00;88,00", "12,00")), {
        amounts: [1_200],
        opening: 10_000,
        closing: 8_800,
        check: "adds_up",
      });
      assert.deepInclude(
        await outcome(
          text(
            [
              "Currency: EUR",
              '"Opening Balance: 10.000,00, brought forward"',
              '"Closing Balance: 8.765,44"',
              "Date,Description,Debit,Credit,Balance",
              '2026-11-20,Harbor,"1.234,56",,"8.765,44"',
            ].join("\n"),
          ),
        ),
        { amounts: [123_456], opening: 1_000_000, closing: 876_544, check: "adds_up" },
      );
    });

    it("reads each amount by its own marks: main's reading, then this one", () => {
      // [printed, the currency's minor digits, minor units on main, minor units now].
      const cells: ReadonlyArray<
        readonly [string, number, number | undefined, number | undefined]
      > = [
        // One comma and one or two digits: a decimal comma.
        ["12,00", 2, 120_000, 1_200],
        ["12,50", 2, 125_000, 1_250],
        ["1,23", 2, 12_300, 123],
        ["11,20", 2, 112_000, 1_120],
        ["0,20", 2, 2_000, 20],
        ["0,5", 2, undefined, 50],
        ["1234,56", 2, undefined, 123_456],
        ["(12,00)", 2, 120_000, 1_200],
        ["12,00", 3, 1_200_000, 12_000],
        ["12,50", 3, 1_250_000, 12_500],
        ["1,23", 3, 123_000, 1_230],
        // Three-digit point groups before one comma: a decimal comma.
        ["1.234,56", 2, undefined, 123_456],
        ["10.000,00", 2, undefined, 1_000_000],
        ["1.234.567,89", 2, undefined, 123_456_789],
        ["€ 1.234,56 Cr", 2, undefined, 123_456],
        // Everything else as main: three digits after one comma, whatever comes before it.
        ["0,880", 2, 88_000, 88_000],
        ["0,001", 2, 100, 100],
        ["0,250", 2, 25_000, 25_000],
        ["0,880", 3, 880_000, 880_000],
        ["0,001", 3, 1_000, 1_000],
        ["0,250", 3, 250_000, 250_000],
        ["1,200", 2, 120_000, 120_000],
        ["0,00", 2, 0, 0],
        ["1,25,000", 2, 12_500_000, 12_500_000],
        ["1,234,56", 2, 12_345_600, 12_345_600],
        ["1,234.56", 2, 123_456, 123_456],
        ["0,12345", 2, undefined, undefined],
        ["12,0000", 2, undefined, undefined],
        ["1 234,56", 2, undefined, 123_456],
        ["1'234.56", 2, undefined, 123_456],
        ["1.234,56 €", 2, undefined, 123_456],
        ["12 MAY", 2, undefined, undefined],
        // Points without a comma, as main.
        ["1.200", 2, 120, 120],
        ["1.234.567", 2, undefined, undefined],
        ["123.456.789", 2, undefined, undefined],
        ["100.200.300", 2, undefined, undefined],
        ["12.345.678.901", 2, undefined, undefined],
        ["20.11.2026", 2, undefined, undefined],
        // Yen and won, as main.
        ["12,00", 0, 1_200, 1_200],
        ["12,50", 0, 1_250, 1_250],
        ["0,880", 0, 880, 880],
        ["1,200", 0, 1_200, 1_200],
      ];
      for (const [printed, digits, , now] of cells)
        assert.strictEqual(parseAmount(printed, digits)?.minor, now, `${printed} (${digits})`);
      assert.deepInclude(parseAmount("(12,00)", 2), { minor: 1_200, negative: true });
    });

    it("reads a lone 1,200 or 1.200, and a dated row that is no transaction, as before", async () => {
      assert.deepInclude(await outcome(forward("100.00;98.80", "1.200")), {
        amounts: [120],
        check: "adds_up",
      });
      assert.deepInclude(await outcome(forward("10,000.00;8,800.00", "1,200")), {
        amounts: [120_000],
        check: "adds_up",
      });
      // Three digits after a comma read as main, a lone 0 before them too.
      assert.deepStrictEqual(await outcome(forward("1,000;0,880", "0,120")), {
        amounts: [12_000],
        opening: 100_000,
        closing: 88_000,
        check: "adds_up",
      });
      // A memo's comma says nothing of another row's amount.
      for (const [rent, minor] of [
        ["1,234", 123_400],
        ["1,200", 120_000],
      ] as const)
        assert.deepInclude(
          await outcome(
            eur(
              "Date;Description;Debit;Credit;Balance",
              `2026-11-20;Rent;${rent};;`,
              "2026-11-21;Memo;;;0,20",
            ),
          ),
          { amounts: [minor] },
        );
    });

    it.live(
      "checks a comma PDF's rows against its pages, in its reader process as in this one",
      () =>
        Effect.gen(function* () {
          const bytes = pdf([
            [
              [{ x: 40, text: "Currency: EUR" }],
              [{ x: 40, text: "Opening Balance : 100,00" }],
              [
                { x: 40, text: "Date" },
                { x: 100, text: "Narration" },
                { x: 330, text: "Withdrawal Amt." },
                { x: 420, text: "Deposit Amt." },
                { x: 500, text: "Closing Balance" },
              ],
              [
                { x: 40, text: "20/11/2026" },
                { x: 100, text: "Harbor" },
                { x: 330, text: "12,00" },
                { x: 500, text: "88,00" },
              ],
              [
                { x: 40, text: "21/11/2026" },
                { x: 100, text: "Quay" },
                { x: 420, text: "1.234,56" },
                { x: 500, text: "1.322,56" },
              ],
              [{ x: 40, text: "Closing Balance : 1.322,56" }],
            ],
          ]);
          for (const read of [
            yield* Effect.promise(() => readStatementFile(bytes)),
            yield* readIsolated(bytes, "EUR"),
          ]) {
            if (read._tag !== "read") return assert.fail(JSON.stringify(read));
            assert.deepStrictEqual(
              read.statement.rows.map((row) => row.amountMinor),
              [1_200, 123_456],
            );
          }
        }),
    );

    it("keeps the foreign figure in the narration and the sign on the balance", async () => {
      const { statement } = await read(
        pdf([
          [
            ["Currency: INR"],
            ["Date", "Narration", "", "Withdrawal", "Deposit", "Balance"],
            ["2026-12-14", "Oak", "USD 15.00", "1,250.00", "", "8,750.00", "Cr"],
            ["2026-12-15", "Elm", "", "", "50,000.00", "58,750.00", "Cr"],
            ["", "", "", "Try online banking"],
          ].map((row) =>
            row.map((text, i) => ({ text, x: [35, 100, 220, 330, 420, 500, 560][i]! })),
          ),
        ]),
      );
      assert.strictEqual(statement.currency, "INR");
      assert.deepInclude(statement.rows[0]!, {
        description: "Oak USD 15.00",
        amountMinor: 125000,
        direction: "debit",
      });
      assert.strictEqual(statement.check.status, "adds_up");
    });

    it("keeps a PDF's number-shaped reference a reference, its amount in Debit or Credit", async () => {
      for (const [reference, placement, x, balance] of [
        ["123.456.789", "debit", 330, "88.00"],
        ["123.456.789", "credit", 420, "112.00"],
        ["2026,11", "debit", 330, "88.00"],
        ["2026,11", "credit", 420, "112.00"],
      ] as const) {
        const read = await readStatementFile(
          pdf([
            [
              [{ x: 40, text: "Currency: EUR" }],
              [{ x: 40, text: "Opening Balance : 100.00" }],
              [
                { x: 40, text: "Date" },
                { x: 100, text: "Description" },
                { x: 220, text: "Reference" },
                { x: 330, text: "Debit" },
                { x: 420, text: "Credit" },
                { x: 500, text: "Balance" },
              ],
              [
                { x: 40, text: "20/11/2026" },
                { x: 100, text: "Harbor" },
                { x: 220, text: reference },
                { x, text: "12.00" },
                { x: 500, text: balance },
              ],
            ],
          ]),
        );
        if (read._tag !== "read") return assert.fail(JSON.stringify(read));
        assert.deepInclude(read.statement.rows[0], {
          reference,
          amountMinor: 1_200,
          direction: placement,
        });
        assert.strictEqual(read.statement.check.status, "adds_up");
      }
    });

    it("finds a yen workbook's statement sheet behind its cover, as before", async () => {
      const read = await readStatementFile(
        xlsxSheets([
          [["Statement of account"], ["Prepared for Invented Ambermill"]],
          [
            ["Currency: JPY"],
            ["Opening balance", "3,080"],
            ["Date", "Description", "Debit", "Credit", "Balance"],
            ["20/11/2026", "Harbor", "1,000", "", "2,080"],
            ["21/11/2026", "Kiln", "12,00", "", "0,880"],
          ],
        ]),
      );
      if (read._tag !== "read") return assert.fail(JSON.stringify(read));
      assert.strictEqual(read.statement.currency, "JPY");
      assert.deepStrictEqual(
        read.statement.rows.map((row) => [row.amountMinor, row.direction]),
        [
          [1_000, "debit"],
          [1_200, "debit"],
        ],
      );
    });
  });

  it("refuses what isn't a statement", async () => {
    assert.strictEqual(
      (await readStatementFile(text("just some words\nno table here")))._tag,
      "unreadable",
    );
    assert.strictEqual(
      readTable([[{ text: "Hello" }]], { currency: "INR", dateOrder: "dmy" })._tag,
      "no_table",
    );
  });

  it("keeps the currency and the leading zeros a sheet shows with a number", () => {
    for (const [value, code, shown] of [
      [50.25, "[$€-407] #,##0.00", "50.25 €"],
      [-50, '"$"#,##0.00_);("$"#,##0.00)', "-50 $"],
      [15, "_-[$£-809]* #,##0.00_-", "15 £"],
      [15, "[$USD] #,##0.00", "15 USD"],
      [15, '#,##0" KGS"', "15"],
      [15, "[$-409]#,##0", "15"],
      [1234.5, "#,##0.00", "1234.5"],
      // A gap as wide as a euro sign, as a German Excel leaves beside a plain number.
      [8, "_-* #,##0.00\\ _€_-", "8"],
      [42, "00000", "00042"],
      [4.5, "00", "4.5"],
    ] as const)
      assert.strictEqual(shownNumber(value, code, false), shown, code);
  });

  it("reads any other workbook as its own rows, with days and percentages as they show", async () => {
    const styles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="[$-409]d&quot; of &quot;mmm\\-yy;@"/></numFmts><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="22"/></cellXfs></styleSheet>`;
    const text = (ref: string, value: string) =>
      `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
    const book = workbook(
      [
        `<row r="1">${text("A1", "Leave balances")}</row><row r="2"/><row r="3">${text("A3", "Who")}${text("B3", "From")}${text("D3", "Rate")}${text("E3", "Days")}${text("F3", "Paid")}${text("G3", "Seen")}</row><row r="4">${text("A4", "Zoya")}<c r="B4" s="1"><v>46023</v></c><c r="D4" s="2"><v>0.18</v></c><c r="E4"><v>1234.0999999999999</v></c><c r="F4" t="b"><v>1</v></c><c r="G4" s="3"><v>46023.5</v></c></row>`,
        `<row r="1">${text("A1", "Name")}</row><row r="2">${text("A2", "Tile Works")}</row>`,
      ],
      [],
      { "xl/styles.xml": styles },
    );
    const sheets = ["Sheet1", "Sheet2"];
    assert.deepStrictEqual(await readSheetFile(book), {
      _tag: "sheet",
      sheet: "Sheet1",
      sheets,
      numberColumns: [[], [], [3]],
      rows: [
        // The title stays, for the import to say it was left out.
        ["Leave balances", "", "", "", "", ""],
        ["Who", "From", "Rate", "Days", "Paid", "Seen"],
        ["Zoya", "2026-01-01", "18%", "1234.1", "Yes", "2026-01-01 12:00"],
      ],
      tabs: [
        {
          name: "Sheet1",
          rows: [
            ["Leave balances", "", "", "", "", ""],
            ["Who", "From", "Rate", "Days", "Paid", "Seen"],
            ["Zoya", "2026-01-01", "18%", "1234.1", "Yes", "2026-01-01 12:00"],
          ],
        },
        { name: "Sheet2", rows: [["Name"], ["Tile Works"]] },
      ],
    });
    assert.deepStrictEqual(await readSheetFile(book, undefined, { sheet: "Sheet2" }), {
      _tag: "sheet",
      sheet: "Sheet2",
      sheets,
      rows: [["Name"], ["Tile Works"]],
      tabs: [],
    });
    // A bank's own file still proves itself, and is read as a statement.
    assert.strictEqual((await readSheetFile(fixture("invented-account.xls")))._tag, "read");
  });
});
