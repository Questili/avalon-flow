import * as Schema from "effect/Schema";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import {
  AVALON_IMPORT_MAX_COLUMNS,
  AVALON_IMPORT_MAX_FILE_BYTES,
  AVALON_IMPORT_MAX_ROWS,
  type AvalonImportDateFormat,
} from "@t3tools/contracts/avalonImport";
import { AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import { cutText } from "../../text.ts";
import { atOnce, type Turns } from "../turns.ts";
import { readTable, type Csv, type CsvRow } from "./table.ts";

/** A spreadsheet saved as CSV: its text, its rows, and the amounts and days in its cells. */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const isAvalonError = Schema.is(AvalonChatError);

const MB = 1024 * 1024;

export const TOO_BIG = `The file is over ${AVALON_IMPORT_MAX_FILE_BYTES / MB} MB; Avalon Flow takes up to ${AVALON_IMPORT_MAX_FILE_BYTES / MB} MB at a time. Split it into smaller files and import each.`;

const tooManyRows = (rows: string) =>
  `The file has ${rows} rows; Avalon Flow takes up to ${AVALON_IMPORT_MAX_ROWS.toLocaleString(AVALON_TEXT_LOCALE)} at a time. Split it into smaller files and import each.`;

const tooWide = invalid(`The file has more than ${AVALON_IMPORT_MAX_COLUMNS} columns.`);

const NOT_TEXT =
  "Avalon Flow reads files saved as CSV in UTF-8 or UTF-16, and this one is neither. Save it again as CSV UTF-8 and choose it again.";

const decodeText = (bytes: Uint8Array): string | AvalonChatError => {
  const decode = (label: string, from: number) => {
    try {
      return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(from));
    } catch {
      return invalid(NOT_TEXT);
    }
  };
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return decode("utf-8", 3);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode("utf-16le", 2);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode("utf-16be", 2);
  // Without a mark, UTF-16 shows as a zero byte beside each letter of plain text.
  let even = 0;
  let odd = 0;
  const probe = Math.min(bytes.length, 2_000);
  for (let index = 0; index < probe; index += 1)
    if (bytes[index] === 0) {
      if (index % 2 === 0) even += 1;
      else odd += 1;
    }
  if (odd > probe / 4 && even === 0) return decode("utf-16le", 0);
  if (even > probe / 4 && odd === 0) return decode("utf-16be", 0);
  return decode("utf-8", 0);
};

/** Letters read in one stretch, and the cells of a row no sheet has. */
const STRETCH = 100_000;
const FAR_TOO_WIDE = 10_000;

/** The separator the first line with any uses most, outside quotes: comma, semicolon or tab. */
const separatorOf = function* (text: string): Turns<"," | ";" | "\t"> {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    if (index % STRETCH === STRETCH - 1) yield;
    const char = text[index]!;
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) {
      if (Object.values(counts).some((count) => count > 0)) break;
    } else if (!quoted && char in counts) counts[char as keyof typeof counts] += 1;
  }
  return counts[";"] > counts[","] && counts[";"] >= counts["\t"]
    ? ";"
    : counts["\t"] > counts[","]
      ? "\t"
      : ",";
};

const AMOUNT_START = /^[-−(]?\s*(?:\p{L}{0,3}\p{Sc}|rs\.?|[a-z]{3})?\s*[-−]?\d{1,3}$/iu;
const THOUSANDS = /^\d{3}(?:\.\d+)?\s*(?:\/-|\)|\p{Sc}|[a-z]{3})?$/iu;
const DECIMALS = /^\d{2}$/u;
const NUMBERS_HEAD =
  /\b(?:amount|price|rate|cost|total|fee|value|tax|qty|quantity|paid|due|balance|debit|credit)\b/i;
/** Other columns a bare number belongs in, so the comma before it parts two cells. */
const COUNTS_HEAD =
  /\b(?:no|nos|number|num|id|ref|reference|code|room|count|units?|stock|score|points?|age|year|days?|hours?|percent|gst|vat|discount|size|weight)\b|[#%№]/iu;
const NAMED = 5;
const isStart = (cell = "") => cell.length < 40 && AMOUNT_START.test(cell.trim());

/**
 * "Lamp,1,200" under three headings is three cells or two. Where neither the second one's heading nor
 * another row says it holds numbers, the row says so, for whoever knows which column is money.
 */
const markParted = (table: Csv): Csv => {
  const starts = table.rows.map(
    ({ cells }) =>
      new Set(
        cells.flatMap((cell, i) => {
          const next = cells[i + 1]?.trim() ?? "";
          return isStart(cell) && (THOUSANDS.test(next) || DECIMALS.test(next)) ? [i] : [];
        }),
      ),
  );
  const told = new Map<number, boolean>();
  const isTold = (i: number) => {
    const head = table.headers[i + 1] ?? "";
    const had =
      told.get(i) ??
      (NUMBERS_HEAD.test(head) ||
        COUNTS_HEAD.test(head) ||
        table.rows.some(
          ({ cells }, at) =>
            !starts[at]!.has(i) && /^\D{0,4}\d[\d.,]*$/u.test(cells[i + 1]?.trim() ?? ""),
        ));
    told.set(i, had);
    return had;
  };
  const rows = table.rows.map((row, at) => {
    const parted = [...starts[at]!].flatMap((from) => {
      if (isTold(from)) return [];
      let to = from + 1;
      while (THOUSANDS.test(row.cells[to + 1]?.trim() ?? "")) to += 1;
      const whole = row.cells.slice(from, to + 1).map((cell) => cell.trim());
      return [{ from, to, whole: whole.join(",") }];
    });
    return parted.length === 0 ? row : { ...row, parted };
  });
  return { ...table, rows };
};

/**
 * Rows with more cells than headings. "1,200" outside quotes is put back together where nothing else
 * fits; a row that could be read two ways is left out. A column with no heading is left out alone.
 */
const settleWide = (table: Csv, separator: string): Csv => {
  const width = table.headers.length;
  const wide = table.rows.filter(({ cells }) => cells.length > width);
  if (wide.length === 0) return table;
  const splitAt = (cells: ReadonlyArray<string>, next: RegExp) =>
    separator === ","
      ? cells.flatMap((cell, i) =>
          isStart(cell) && next.test(cells[i + 1]?.trim() ?? "") ? [i] : [],
        )
      : [];
  const isSpare = ({ cells }: CsvRow) => cells.slice(width).some((cell) => cell.trim() !== "");
  // Where some rows run over without a split amount, a longer row proves nothing.
  const runsOver = wide.some(({ cells }) => splitAt(cells, THOUSANDS).length === 0);
  const numbers = new Map<number, boolean>();
  const holdsNumbers = (i: number) => {
    const had =
      numbers.get(i) ??
      (NUMBERS_HEAD.test(table.headers[i] ?? "") ||
        table.rows.some(
          ({ cells }) => cells.length <= width && /^\D{0,4}\d[\d.,]*$/u.test(cells[i] ?? ""),
        ));
    numbers.set(i, had);
    return had;
  };
  const joined: Array<string> = [];
  const spare: Array<string> = [];
  const unclear: Array<string> = [];
  const leaveOut = ({ cells, line }: CsvRow, why: string) => {
    unclear.push(`Left out line ${line}, ${why}: ${cutText(cells.join(", "), 80)}`);
    return [];
  };
  const MAY_BE_SPLIT = 'where an amount may be split. Put it in quotes, like "1,200"';
  // "Rent, 2026": only a comma in words leaves a space after some commas of a line and not others.
  const hasWordComma = ({ cells }: CsvRow) => {
    const rest = cells.slice(1).filter((cell) => cell.trim() !== "");
    return rest.some((cell) => /^\s/u.test(cell)) && !rest.every((cell) => /^\s/u.test(cell));
  };
  // A column with no heading stands on every row. On some rows alone, a comma moved the rest along.
  const isColumn =
    table.rows.length > 1 &&
    table.rows.every(
      (row) => row.cells.length === table.rows[0]!.cells.length && !hasWordComma(row),
    );
  // Once a longer row looks split, a row of normal width that looks the same is no safer.
  const splitLike = [THOUSANDS, DECIMALS].filter((next) =>
    wide.some((row) => (next === THOUSANDS || isSpare(row)) && splitAt(row.cells, next).length > 0),
  );
  const rows = table.rows.flatMap((row) => {
    const { cells, line } = row;
    if (cells.length <= width)
      return splitLike.some((next) => splitAt(cells, next).length > 0)
        ? leaveOut(row, MAY_BE_SPLIT)
        : [row];
    const [i, ...others] = splitAt(cells, THOUSANDS);
    // "12,50" is only told from two figures by the cell it pushes out.
    if (i === undefined && !(isSpare(row) && splitAt(cells, DECIMALS).length > 0)) {
      if (isSpare(row) && !isColumn) return leaveOut(row, "which has more cells than headings");
      if (isSpare(row))
        spare.push(
          `Left out on line ${line}, with no heading: ${cutText(cells.slice(width).join(" ").trim(), 80)}`,
        );
      return [{ ...row, cells: cells.slice(0, width) }];
    }
    const isClear =
      i !== undefined &&
      others.length === 0 &&
      !runsOver &&
      cells.slice(width + 1).every((cell) => cell.trim() === "") &&
      // "1,20,000" is one amount too.
      !(/\d{2}$/u.test(cells[i]!.trim()) && isStart(cells[i - 1])) &&
      (isSpare(row) || !holdsNumbers(i + 1));
    if (!isClear) return leaveOut(row, MAY_BE_SPLIT);
    const amount = `${cells[i]!.trim()},${cells[i + 1]!.trim()}`;
    joined.push(`Line ${line} has a comma inside an amount. It is read as ${amount}.`);
    return [{ ...row, cells: cells.toSpliced(i, 2, amount).slice(0, width) }];
  });
  const notes = [unclear, joined, spare].flatMap((some) => [
    ...some.slice(0, NAMED),
    ...(some.length > NAMED ? [`${some.length - NAMED} more lines like these.`] : []),
  ]);
  return { ...table, rows, notes };
};

/** RFC 4180 with any of three separators; a quoted field may hold separators and line breaks. */
export const readingCsv = function* (
  bytes: Uint8Array,
  numberColumns?: ReadonlyArray<ReadonlyArray<number>>,
): Turns<Csv | AvalonChatError> {
  if (bytes.length > AVALON_IMPORT_MAX_FILE_BYTES) return invalid(TOO_BIG);
  const text = decodeText(bytes);
  if (isAvalonError(text)) return text;
  const separator = yield* separatorOf(text);
  const records: Array<CsvRow> = [];
  let cells: Array<string> = [];
  let cell = "";
  let quoted = false;
  let quoteLine = 0;
  let line = 1;
  let startLine = 1;
  let dataRows = 0;
  let stretch = STRETCH;
  const endRecord = () => {
    cells.push(cell);
    cell = "";
    if (cells.some((one) => one.trim() !== "")) {
      records.push({
        line: startLine,
        cells,
        ...(numberColumns ? { numeric: numberColumns[records.length] } : {}),
      });
      if (records.length > 1) dataRows += 1;
    }
    cells = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    if (index >= stretch) {
      stretch = index + STRETCH;
      yield;
    }
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else {
        if (char === "\n" || (char === "\r" && text[index + 1] !== "\n")) line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      quoteLine = line;
      quoted = true;
      cell = "";
    } else if (char === separator) {
      cells.push(cell);
      cell = "";
      if (cells.length > FAR_TOO_WIDE) return tooWide;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRecord();
      line += 1;
      startLine = line;
      if (dataRows > AVALON_IMPORT_MAX_ROWS)
        return invalid(
          tooManyRows(`more than ${AVALON_IMPORT_MAX_ROWS.toLocaleString(AVALON_TEXT_LOCALE)}`),
        );
    } else cell += char;
  }
  if (quoted) return invalid(`Close the quote opened on line ${quoteLine}.`);
  if (cell !== "" || cells.length > 0) endRecord();
  if (dataRows > AVALON_IMPORT_MAX_ROWS)
    return invalid(
      tooManyRows(`more than ${AVALON_IMPORT_MAX_ROWS.toLocaleString(AVALON_TEXT_LOCALE)}`),
    );
  const table = yield* readTable(records);
  if (table === undefined) return invalid("The file is empty.");
  if (table.headers.length > AVALON_IMPORT_MAX_COLUMNS) return tooWide;
  if (table.rows.length === 0) return invalid("The file has a header row and nothing under it.");
  const settled = settleWide(table, separator);
  return settled.rows.length > 0
    ? separator === "," && numberColumns === undefined
      ? markParted(settled)
      : settled
    : invalid(
        `Line ${table.rows[0]!.line} has more cells than headings. Put an amount or words with a comma in quotes, like "1,200", or name every column.`,
      );
};
export const readCsv = (bytes: Uint8Array) => atOnce(readingCsv(bytes));

const DATE = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T].*)?$/;

const validDay = (year: number, month: number, day: number) => {
  if (month < 1 || month > 12 || day < 1) return undefined;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const last = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  if (day > last) return undefined;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** A day as the file writes it, read in `format`; ISO days read the same in every format. */
export const parseDayCell = (raw: string, format: AvalonImportDateFormat | undefined) => {
  const parts = DATE.exec(raw.trim());
  if (parts === null) return undefined;
  const [a, b, c] = [parts[1]!, parts[2]!, parts[3]!];
  if (a.length === 4) return validDay(Number(a), Number(b), Number(c));
  if (format === undefined || format === "ymd") return undefined;
  const year = c.length === 2 ? 2000 + Number(c) : Number(c);
  return format === "dmy"
    ? validDay(year, Number(b), Number(a))
    : validDay(year, Number(a), Number(b));
};
