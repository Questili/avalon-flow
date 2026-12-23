import * as Schema from "effect/Schema";
import {
  KIN_CURRENCY_CODES,
  KIN_IMPORT_MAX_COLUMNS,
  KIN_IMPORT_MAX_FILE_BYTES,
  KIN_IMPORT_MAX_ROWS,
  KIN_SPOKEN_CURRENCIES,
  KIN_TEXT_LOCALE,
  KinChatError,
  kinCurrency,
  kinGroupDigits,
  type KinImportDateFormat,
  type KinImportMapping,
} from "@t3tools/contracts";
import { isCurrency } from "../../work/money.ts";

/** A spreadsheet saved as CSV: its text, its rows, and the amounts and days in its cells. */

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const isKinError = Schema.is(KinChatError);

const MB = 1024 * 1024;

export const TOO_BIG = `The file is over ${KIN_IMPORT_MAX_FILE_BYTES / MB} MB; Avalon Flow takes up to ${KIN_IMPORT_MAX_FILE_BYTES / MB} MB at a time. Split it into smaller files and import each.`;

const tooManyRows = (rows: string) =>
  `The file has ${rows} rows; Avalon Flow takes up to ${KIN_IMPORT_MAX_ROWS.toLocaleString(KIN_TEXT_LOCALE)} at a time. Split it into smaller files and import each.`;

const NOT_TEXT =
  "Avalon Flow reads files saved as CSV in UTF-8 or UTF-16, and this one is neither. Save it again as CSV UTF-8 and choose it again.";

export type CsvRow = { readonly line: number; readonly cells: ReadonlyArray<string> };

export type Csv = {
  readonly headers: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<CsvRow>;
  /** Lines above the column names: a title, a day, who made it. */
  readonly above?: ReadonlyArray<string>;
};

const LOOKED_AT = 15;
const filled = (row: CsvRow) => row.cells.filter((one) => one.trim() !== "").length;
/**
 * Which row names the columns: the first that fills at least half of what the fullest near the top
 * does. Sheets often begin with a title. With two columns, one filled cell may well be a name.
 */
const headAt = (records: ReadonlyArray<CsvRow>) => {
  const top = records.slice(0, LOOKED_AT);
  const widest = Math.max(0, ...top.map(filled));
  return widest < 3 ? 0 : top.findIndex((row) => filled(row) * 2 > widest);
};

const decodeText = (bytes: Uint8Array): string | KinChatError => {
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

/** The separator the first line with any uses most, outside quotes: comma, semicolon or tab. */
const separatorOf = (text: string) => {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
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
export const readCsv = (bytes: Uint8Array): Csv | KinChatError => {
  if (bytes.length > KIN_IMPORT_MAX_FILE_BYTES) return invalid(TOO_BIG);
  const text = decodeText(bytes);
  if (isKinError(text)) return text;
  const separator = separatorOf(text);
  const records: Array<CsvRow> = [];
  let cells: Array<string> = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let dataRows = 0;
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
      quoted = true;
      cell = "";
    } else if (char === separator) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRecord();
      line += 1;
      startLine = line;
      if (dataRows > KIN_IMPORT_MAX_ROWS)
        return invalid(
          tooManyRows(`more than ${KIN_IMPORT_MAX_ROWS.toLocaleString(KIN_TEXT_LOCALE)}`),
        );
    } else cell += char;
  }
  if (cell !== "" || cells.length > 0) endRecord();
  if (dataRows > KIN_IMPORT_MAX_ROWS)
    return invalid(tooManyRows(`more than ${KIN_IMPORT_MAX_ROWS.toLocaleString(KIN_TEXT_LOCALE)}`));
  const at = headAt(records);
  const head = records[at];
  const rows = records.slice(at + 1);
  if (head === undefined) return invalid("The file is empty.");
  if (head.cells.length > KIN_IMPORT_MAX_COLUMNS)
    return invalid(`The file has more than ${KIN_IMPORT_MAX_COLUMNS} columns.`);
  if (rows.length === 0) return invalid("The file has a header row and nothing under it.");
  const above = records.slice(0, at).map((row) =>
    row.cells
      .map((one) => one.trim())
      .filter((one) => one !== "")
      .join(" "),
  );
  return {
    headers: head.cells.map((one) => one.trim()),
    rows,
    ...(above.length > 0 ? { above } : {}),
  };
};

/** Symbols that name one currency only: `€`, `£`, `S$`; never a bare `$` or `¥`, which many use. */
const SYMBOLS: ReadonlyArray<readonly [string, string]> = (() => {
  const named = new Map<string, Array<string>>();
  for (const code of KIN_CURRENCY_CODES) {
    const { symbol } = kinCurrency(code);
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
      (grouped !== kinGroupDigits(digits, "western") &&
        grouped !== kinGroupDigits(digits, "indian"))
    )
      return undefined;
  }
  return fraction === undefined ? digits : digits + "." + fraction;
};

type DecimalMark = NonNullable<KinImportMapping["decimalMark"]>;

type ColumnMark = DecimalMark | "mixed";

/** A bare $ or ¥ names no currency. The column or the person's choice supplies it. */
const moneyReadings = (raw: string) => {
  // A spreadsheet's text marker ('12,500) is not part of the amount.
  // Nor is the "/-" that says there are no paise.
  let text = raw.trim().replace(/^'\s*|\s*\/-$/g, "");
  let currency: string | undefined;
  for (const [word, named] of KIN_SPOKEN_CURRENCIES) {
    const without = text.replace(word, "").trim();
    if (without !== text) currency = named;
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
    return { currency, mark, decimal: text.replace(",", "."), grouped: text.replace(mark, "") };

  if (!/^\d[\d.,]*$/.test(text)) return undefined;
  const dot = amountReading(text, ".");
  const comma = amountReading(text, ",");
  if (dot === undefined && comma === undefined) return undefined;
  if (dot === comma) return { currency, amount: dot };
  // A leading zero reads both ways; only the reading with a fraction is an amount.
  if (dot !== undefined && (comma === undefined || dot.includes(".")))
    return { currency, amount: dot, evidence: "." as const };
  return { currency, amount: comma, evidence: "," as const };
};

type MoneyOptions = Pick<KinImportMapping, "currency" | "decimalMark">;

const readMoney = (
  readings: ReturnType<typeof moneyReadings>,
  column: ColumnMark | undefined,
  options: MoneyOptions,
) => {
  if (!readings) return undefined;
  const currency = readings.currency ?? options.currency;
  if (!readings.mark) return { amount: readings.amount, currency };
  const { mark, decimal, grouped } = readings;
  if (column === "mixed") return "conflict" as const;
  if (!currency) return { amount: grouped, currency };
  if (kinCurrency(currency).decimals !== 3) {
    if (column === mark) return "conflict" as const;
    return { amount: grouped, currency };
  }
  if (column) return { amount: column === mark ? decimal : grouped, currency };
  if (mark === ".") return { amount: decimal, currency };
  const amount =
    options.decimalMark === "." ? grouped : options.decimalMark === "," ? decimal : undefined;
  return { amount, currency, choice: { dot: grouped, comma: decimal, currency } };
};

export const parseMoneyCell = (raw: string, options: MoneyOptions = {}) => {
  const result = readMoney(moneyReadings(raw), undefined, options);
  return result === "conflict" || result?.amount === undefined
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
export const parseDayCell = (raw: string, format: KinImportDateFormat | undefined) => {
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
