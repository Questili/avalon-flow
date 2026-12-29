import * as Schema from "effect/Schema";
import {
  AVALON_CURRENCY_CODES,
  AVALON_IMPORT_MAX_COLUMNS,
  AVALON_IMPORT_MAX_FILE_BYTES,
  AVALON_IMPORT_MAX_ROWS,
  AVALON_SPOKEN_CURRENCIES,
  AVALON_TEXT_LOCALE,
  AvalonChatError,
  avalonCurrency,
  avalonMarkedCurrency,
  avalonGroupDigits,
  type AvalonImportDateFormat,
  type AvalonImportMapping,
} from "@t3tools/contracts";
import { isCurrency } from "../../work/money.ts";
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

/** RFC 4180 with any of three separators; a quoted field may hold separators and line breaks. */
export const readingCsv = function* (bytes: Uint8Array): Turns<Csv | AvalonChatError> {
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
      records.push({ line: startLine, cells });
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
  const width = table.headers.length;
  const splitAmount = (a: string, b?: string) =>
    /^[-\p{Sc}]?\s*\d{1,3}$/u.test(a.trim()) && /^\d{3}(\.\d+)?$/.test(b?.trim() ?? "");
  for (const { cells, line } of table.rows) {
    if (cells.length <= width) continue;
    if (separator === "," && cells.some((cell, i) => splitAmount(cell, cells[i + 1])))
      return invalid(`Put the amount on line ${line} in quotes, like "1,200".`);
    if (cells.slice(width).some((value) => value.trim() !== ""))
      return invalid(`Check line ${line}. It has more cells than headings.`);
  }
  return table;
};
export const readCsv = (bytes: Uint8Array) => atOnce(readingCsv(bytes));

/** Symbols that name one currency only: `€`, `£`, `S$`; never a bare `$` or `¥`, which many use. */
const SYMBOLS: ReadonlyArray<readonly [string, string]> = (() => {
  const named = new Map<string, Array<string>>();
  for (const code of AVALON_CURRENCY_CODES) {
    const { symbol } = avalonCurrency(code);
    if (symbol === code || symbol.includes(" ") || symbol === "$" || symbol === "¥") continue;
    named.set(symbol, [...(named.get(symbol) ?? []), code]);
  }
  return [...named.entries()]
    .flatMap(([symbol, codes]) => (codes.length === 1 ? [[symbol, codes[0]!] as const] : []))
    .toSorted(([a], [b]) => b.length - a.length);
})();

/** The import engine takes bare exact decimals. Only strip a separator if the
 * whole part really is grouped, including a nonzero first group. */
const amountReading = (text: string, mark: "." | ",") => {
  const [whole, fraction, extra] = text.split(mark, 3);
  if (!whole || extra !== undefined || (fraction !== undefined && !/^\d{1,6}$/.test(fraction)))
    return undefined;
  const digits = whole.replace(/[.,]/g, "");
  if (!digits || digits.length > 15) return undefined;
  if (whole !== digits) {
    const grouped = whole.replaceAll(".", ",");
    if (
      digits.startsWith("0") ||
      (grouped !== avalonGroupDigits(digits, "western") &&
        grouped !== avalonGroupDigits(digits, "indian"))
    )
      return undefined;
  }
  return fraction === undefined ? digits : digits + "." + fraction;
};

/** A bare $ or ¥ names no currency. The column or the person's choice supplies it. */
const moneyReadings = (raw: string) => {
  // A spreadsheet's text marker ('12,500) is not part of the amount.
  // Nor is the "/-" that says there are no paise.
  let text = raw.trim().replace(/^'\s*|\s*\/-$/g, "");
  let currency: string | undefined;
  let said: string | undefined;
  for (const [word, named] of AVALON_SPOKEN_CURRENCIES) {
    const without = text.replace(word, "").trim();
    if (without !== text) [currency, said] = [named, text.match(word)?.[0]];
    text = without;
  }
  if (text === "") return undefined;
  const code = /^([A-Za-z]{3})\s*|\s*([A-Za-z]{3})$/.exec(text);
  if (code !== null) {
    const found = (code[1] ?? code[2] ?? "").toUpperCase();
    if (!isCurrency(found) || (currency !== undefined && currency !== found)) return undefined;
    currency = found;
    text = text.replace(code[0], "");
  }
  for (const [symbol, named] of SYMBOLS)
    if (text.includes(symbol)) {
      if (currency !== undefined && currency !== named) return undefined;
      currency = named;
      text = text.replace(symbol, "");
    }
  // Real space or apostrophe grouping leaves four or more digits before the mark. Anything
  // shorter is a stray character, and the cell is as ambiguous as it is without it.
  text = text.replace(/[$¥\s']/g, "");
  const mark = /^[1-9]\d{0,2}([.,])\d{3}$/.exec(text)?.[1];
  if (mark === "." || mark === ",")
    return {
      currency,
      said,
      mark,
      decimal: text.replace(",", "."),
      grouped: text.replace(mark, ""),
    };

  if (!/^\d[\d.,]*$/.test(text)) return undefined;
  const dot = amountReading(text, ".");
  const comma = amountReading(text, ",");
  if (dot === undefined && comma === undefined) return undefined;
  if (dot === comma) return { currency, said, amount: dot };
  // A leading zero reads both ways; only the reading with a fraction is an amount.
  if (dot !== undefined && (comma === undefined || dot.includes(".")))
    return { currency, said, amount: dot };
  return { currency, said, amount: comma };
};

type MoneyOptions = Pick<AvalonImportMapping, "currency" | "decimalMark">;

const readMoney = (readings: ReturnType<typeof moneyReadings>, options: MoneyOptions) => {
  if (!readings) return undefined;
  // "Rs" is each of several countries' money: the one the column would be in anyway.
  const currency =
    readings.currency === undefined || readings.said === undefined
      ? (readings.currency ?? options.currency)
      : avalonMarkedCurrency(readings.currency, readings.said, options.currency ?? "");
  if (!readings.mark) return { amount: readings.amount, currency };
  const { mark, decimal, grouped } = readings;
  if (!currency) return { amount: grouped, currency };
  if (avalonCurrency(currency).decimals !== 3) {
    // Told that this mark starts the decimals, "246.915" is too fine for the currency, never 246,915.
    return { amount: options.decimalMark === mark ? decimal : grouped, currency };
  }
  const chosen = options.decimalMark;
  if (chosen) return { amount: chosen === mark ? decimal : grouped, currency };
  if (mark === ".") return { amount: decimal, currency };
  return { amount: undefined, currency };
};

export const parseMoneyCell = (raw: string, options: MoneyOptions = {}) => {
  const result = readMoney(moneyReadings(raw), options);
  return result?.amount === undefined
    ? undefined
    : { amount: result.amount, currency: result.currency };
};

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
