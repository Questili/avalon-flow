import { avalonCurrency, avalonFigure, parseAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineCell, AvalonEngineValueType } from "@t3tools/contracts/avalonEngine";
import type { AvalonImportDateFormat } from "@t3tools/contracts/avalonImport";

import { timeIn } from "../../work/money.ts";
import { shownNumber } from "../../work/statements/sheetCells.ts";
import { parseDayCell } from "./csvFile.ts";

const BIGGEST = 10 ** 15;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;
// Spreadsheets execute leading =, +, -, @, tab, or CR (even after leading spaces/controls).
const FORMULA_LEAD = /^(?:[\t\r]|[\s\u0000-\u001f]*[=+\-@])/;
const DATE_PREFIX =
  /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T](\d{1,2}):(\d{2})(?::([0-5]\d)(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export type CsvCellOut = { readonly text: string; readonly numeric?: boolean };

/** Escapes spreadsheet formulas and quotes a CSV cell per RFC 4180. */
export const escapeCsvCell = (value: string, options?: { readonly numeric?: boolean }): string => {
  const safeNumeric = options?.numeric === true && PLAIN_NUMBER.test(value);
  const neutralized = !safeNumeric && FORMULA_LEAD.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(neutralized)) return `"${neutralized.replaceAll('"', '""')}"`;
  return neutralized;
};

export const csvLines = (rows: ReadonlyArray<ReadonlyArray<CsvCellOut>>): string =>
  rows
    .map((row) =>
      row.map((cell) => escapeCsvCell(cell.text, { numeric: cell.numeric === true })).join(","),
    )
    .join("\r\n");

export const writeCsv = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<CsvCellOut>>,
): string => {
  const head = csvLines([headers.map((text) => ({ text }))]);
  return rows.length === 0 ? head : `${head}\r\n${csvLines(rows)}`;
};

/** Exact decimal string from integer minor units without floating-point drift. */
export const formatMinorExact = (minor: number, currency: string): string => {
  const decimals = avalonCurrency(currency).decimals;
  const sign = minor < 0 ? "-" : "";
  const whole = Math.abs(Math.trunc(minor));
  if (decimals === 0) return `${sign}${whole}`;
  const factor = 10 ** decimals;
  const major = Math.floor(whole / factor);
  const frac = String(whole % factor).padStart(decimals, "0");
  return `${sign}${major}.${frac}`;
};

/** An amount's size and whether it is below zero, as "-500", "500-" and "(500)" all say. */
const signOf = (raw: string) => {
  const text = raw.trim().replace(/^'\s*/, "").replaceAll("\u2212", "-");
  const inside = /^([^\d()-]*)\(([^()]*\d[^()]*)\)([^\d()]*)$/.exec(text);
  if (inside) return { negative: true, size: `${inside[1]}${inside[2]}${inside[3]}`.trim() };
  const lead = /^([^\d-]*)-(?!\s*$)([^-]*)$/.exec(text);
  if (lead) return { negative: true, size: `${lead[1]}${lead[2]}`.trim() };
  const trail = /^([^-/]*\d)\s*-$/.exec(text);
  return trail ? { negative: true, size: trail[1]!.trim() } : { negative: false, size: text };
};

/** No amount, number or day is written this long, and the patterns below slow down with the square of it. */
export const isTooLong = (raw: string): boolean => raw.length > 200;

export const parseNumberCell = (
  raw: string,
  options: {
    readonly decimalMark?: "." | undefined | ",";
    readonly places?: number | undefined;
    readonly signed?: boolean | undefined;
  } = {},
):
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly say: string; readonly ask?: "decimal" | undefined } => {
  if (isTooLong(raw)) return { ok: false, say: "This needs a number." };
  const { negative, size } = signOf(raw);
  const body = size.replace(/^\+\s*/, "").trim();
  if (body === "") return { ok: false, say: "Fill this in." };
  if (negative && !options.signed) return { ok: false, say: "This can't be below zero." };
  if (options.decimalMark === undefined && (options.places ?? 0) >= 3 && /^\d+,\d{3}$/.test(body)) {
    return {
      ok: false,
      say: "Choose which decimal mark this file uses.",
      ask: "decimal",
    };
  }

  const figure = avalonFigure(
    body,
    options.decimalMark === undefined ? {} : { decimalMark: options.decimalMark },
  );
  if (figure === undefined || figure.whole.length > 15)
    return { ok: false, say: "This needs a number." };
  const places = options.places ?? 0;
  const fracPart = figure.fraction.replace(/(?<!0)0+$/, "");
  if (fracPart.length > places) {
    return {
      ok: false,
      say: places > 0 ? `This takes up to ${places} decimal places.` : "This needs a whole number.",
    };
  }
  const num = Number(
    (negative ? "-" : "") + figure.whole + (figure.fraction ? `.${figure.fraction}` : ""),
  );
  if (!Number.isFinite(num)) return { ok: false, say: "This needs a number." };
  if (Math.abs(num) > BIGGEST) return { ok: false, say: "This is too large." };
  return { ok: true, value: num };
};

export const parseMoneyValue = (
  raw: string,
  options: {
    readonly currency?: string | undefined;
    readonly columnCurrency?: string | undefined;
    readonly bank?: boolean | undefined;
    readonly rowCurrency?: string | undefined;
    readonly fallbackCurrency: string;
    readonly decimalMark?: "." | "," | undefined;
    readonly signed?: boolean | undefined;
  },
):
  | {
      readonly ok: true;
      readonly minor: number;
      readonly currency: string;
      readonly inferredCurrency: boolean;
    }
  | {
      readonly ok: false;
      readonly say: string;
      readonly ask?: "currency" | "decimal" | undefined;
    } => {
  const { columnCurrency, rowCurrency, currency, fallbackCurrency, decimalMark } = options;
  if (columnCurrency && rowCurrency && columnCurrency !== rowCurrency)
    return { ok: false, say: "This is kept in " + rowCurrency + "." };
  const fixed = columnCurrency ?? rowCurrency;
  const read = parseAvalonMoney(raw, currency ?? fallbackCurrency, {
    fixed,
    decimalMark,
    source: options.bank ? "bank" : "file",
  });
  if ("error" in read)
    return {
      ok: false,
      say: read.error,
      ask: read.reason === "decimal" || read.reason === "currency" ? read.reason : undefined,
    };
  if (read.money.minor < 0 && !options.signed)
    return { ok: false, say: "This can't be below zero." };
  if (Math.abs(read.money.minor) > BIGGEST) return { ok: false, say: "This is too large." };
  return { ok: true, ...read.money, inferredCurrency: !fixed && read.reason === "inferred" };
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY_FIRST = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?[\\s.,/-]*${MONTH}[.,]?(?:[\\s.,/'-]*(\\d{4}|\\d{2}))?$`,
  "i",
);
const MONTH_FIRST = new RegExp(
  `^${MONTH}[\\s.,/-]*(\\d{1,2})(?:st|nd|rd|th)?[\\s.,/'-]+(\\d{4}|\\d{2})$`,
  "i",
);
/**
 * "12 Dec", "Dec 12, 2026" and "Sat 12-Dec-26" as numbers, with no year when none is written.
 * "Dec-26" is how a sheet shows a month and its year, so it is no day.
 */
const namedDay = (raw: string) => {
  if (isTooLong(raw)) return undefined;
  const text = raw.trim().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[\s,.]+/i, "");
  const [, day, month, year] = DAY_FIRST.exec(text) ?? [];
  const [, otherMonth, otherDay, otherYear] = MONTH_FIRST.exec(text) ?? [];
  const [d, m, y] = [day ?? otherDay, month ?? otherMonth, day ? year : otherYear];
  return d === undefined || m === undefined
    ? undefined
    : {
        day: d,
        month: MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1,
        year: y === undefined || y.length === 4 ? y : `20${y}`,
      };
};
/** Whether this is a day that leaves its year unsaid. */
export const lacksYear = (raw: string) => {
  const named = namedDay(raw);
  return named !== undefined && named.year === undefined;
};

/** A spreadsheet keeps a day as a count from the end of 1899. These run from 1982 to 2064. */
const SERIAL = /^[3-5]\d{4}(?:\.\d+)?$/;
export const parseDateTimeCell = (
  raw: string,
  format: AvalonImportDateFormat | undefined,
  allowTime: boolean,
  /** `year` is the one meant when none is written; `serial` takes a spreadsheet's bare day count. */
  how: {
    readonly year?: string | undefined;
    readonly serial?: boolean;
    readonly zone?: string;
  } = {},
): string | undefined => {
  if (isTooLong(raw)) return undefined;
  const trimmed = raw.trim();
  if (how.serial === true && SERIAL.test(trimmed)) {
    const at = shownNumber(Number(trimmed), "d/m/y h:mm", false).replace(" ", "T");
    return allowTime ? at : at.slice(0, 10);
  }
  const named = namedDay(trimmed);
  if (named !== undefined) {
    const year = named.year ?? how.year;
    return year === undefined
      ? undefined
      : parseDayCell(`${year}-${named.month}-${named.day}`, undefined);
  }
  const match = DATE_PREFIX.exec(trimmed);
  if (match === null) return undefined;
  const day = parseDayCell(trimmed, format);
  if (day === undefined) return undefined;
  const hourStr = match[4];
  const minStr = match[5];
  if (hourStr === undefined || minStr === undefined) return day;
  const hour = Number(hourStr);
  const minute = Number(minStr);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined;
  const local = `${day}T${String(hour).padStart(2, "0")}:${minStr}`;
  if (!match[7]) return allowTime ? local : day;
  // Spreadsheet exports often encode a plain calendar day as midnight UTC.
  if (!allowTime && /T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)$/.test(trimmed)) return day;
  if (!how.zone) return undefined;
  const at = Date.parse(`${local}:${match[6] ?? "00"}${match[7]}`);
  return Number.isFinite(at) ? timeIn(at, how.zone).slice(0, allowTime ? 16 : 10) : undefined;
};

export const detectDateFormats = (
  values: ReadonlyArray<string>,
): {
  readonly formats: ReadonlyArray<AvalonImportDateFormat>;
  readonly examples: ReadonlyArray<string>;
} => {
  const ways = ["dmy", "mdy"] as const;
  // One that is no day either way, such as 31/13/26, is its own mistake and says nothing of the rest.
  const written = values
    .map((v) => v.trim())
    .filter((v) => DATE_PREFIX.test(v) && ways.some((way) => parseDayCell(v, way) !== undefined));
  const nonIso = written.filter((v) => !/^\d{4}/.test(v));
  if (nonIso.length === 0) return { formats: ["ymd"], examples: [] };
  const formats = ways.filter((fmt) => written.every((v) => parseDayCell(v, fmt) !== undefined));
  // 12/12/26 is one day whichever comes first, so there is nothing to ask.
  const twoWays = nonIso.filter((v) => parseDayCell(v, "dmy") !== parseDayCell(v, "mdy"));
  if (twoWays.length === 0) return { formats: ["dmy"], examples: [] };
  return { formats, examples: twoWays.slice(0, 3) };
};

const YES = ["yes", "y", "true", "1", "✓", "✔", "☑", "✅"];
const NO = ["no", "n", "false", "0", "✗", "✘", "☐", "❌"];
export const parseYesNoCell = (raw: string): boolean | undefined => {
  const said = raw
    .trim()
    .replace(/\uFE0F$/u, "")
    .toLowerCase();
  return YES.includes(said) ? true : NO.includes(said) ? false : undefined;
};

/** Formats a single cell for CSV export without ever exposing hidden link ids or titles. */
/** `said`: the currency its heading or row already names, so an amount in it is only a number. */
export const formatCellForCsv = (
  cell: AvalonEngineCell,
  type: AvalonEngineValueType,
  said: string | null = null,
): CsvCellOut => {
  if (cell === null) return { text: "" };
  if (typeof cell === "boolean") return { text: cell ? "Yes" : "No" };
  if (typeof cell === "number") {
    const places = type._tag === "number" ? (type.places ?? 0) : 0;
    return {
      text: places > 0 ? cell.toFixed(places) : String(cell),
      numeric: true,
    };
  }
  if (typeof cell === "string") {
    if (type._tag === "choice") {
      const label = type.of.find((one) => one.id === cell)?.label;
      return { text: label ?? cell };
    }
    return { text: cell };
  }
  switch (cell._tag) {
    case "money":
      if (cell.amounts.length === 1 && cell.amounts[0]!.currency === said)
        return { text: formatMinorExact(cell.amounts[0]!.minor, said), numeric: true };
      return {
        text: cell.amounts
          .map(({ minor, currency }) => `${formatMinorExact(minor, currency)} ${currency}`)
          .join("; "),
      };
    case "texts":
      return { text: cell.texts.join("; ") };
    case "links":
      return {
        text: cell.to
          .filter((one) => one.id !== null)
          .map((one) => one.title)
          .join("; "),
      };
    case "people":
      return { text: cell.who.map((one) => one.name).join("; ") };
    case "files":
      return { text: cell.files.map((one) => one.name).join("; ") };
  }
};
