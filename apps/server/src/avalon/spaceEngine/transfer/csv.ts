import {
  avalonCurrency,
  avalonGroupDigits,
  type AvalonEngineCell,
  type AvalonEngineValueType,
  type AvalonImportDateFormat,
} from "@t3tools/contracts";

import { parseDayCell, parseMoneyCell } from "../../work/importFile.ts";

const BIGGEST = 10 ** 15;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;
// Spreadsheets execute leading =, +, -, @, tab, or CR (even after leading spaces/controls).
const FORMULA_LEAD = /^(?:[\t\r]|[\s\u0000-\u001f]*[=+\-@])/;
const DATE_PREFIX =
  /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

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

/** Exact integer minor units from a normalized decimal string ("1250.5"). */
export const decimalToMinor = (amountText: string, currency: string): number | undefined => {
  const trimmed = amountText.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (match === null) return undefined;
  const neg = match[1] === "-";
  const whole = match[2]!;
  const frac = (match[3] ?? "").replace(/(?<!0)0+$/, "");
  const decimals = avalonCurrency(currency).decimals;
  if (frac.length > decimals) return undefined;
  const scaled = Number(whole + frac.padEnd(decimals, "0"));
  if (!Number.isSafeInteger(scaled) || scaled > BIGGEST) return undefined;
  return neg ? -scaled : scaled;
};

const groupedOk = (whole: string, separator: "." | ","): boolean => {
  const digits = whole.replaceAll(separator, "");
  if (!digits || digits.length > 15) return false;
  if (whole === digits) return true;
  if (digits.startsWith("0")) return false;
  const asComma = whole.replaceAll(".", ",");
  return (
    asComma === avalonGroupDigits(digits, "western") ||
    asComma === avalonGroupDigits(digits, "indian")
  );
};

export const parseNumberCell = (
  raw: string,
  options: {
    readonly decimalMark?: "." | undefined | ",";
    readonly places?: number | undefined;
    readonly signed?: boolean | undefined;
  } = {},
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly say: string } => {
  const trimmed = raw.trim().replace(/^'\s*/, "").replace(/[\s']/g, "");
  if (trimmed === "") return { ok: false, say: "Fill this in." };
  const negative = trimmed.startsWith("-");
  if (negative && !options.signed) return { ok: false, say: "This can't be below zero." };
  const body = negative || trimmed.startsWith("+") ? trimmed.slice(1) : trimmed;
  if (!/^\d[\d.,]*$/.test(body)) return { ok: false, say: "This needs a number." };

  const decMark = options.decimalMark ?? ".";
  const groupMark = decMark === "." ? "," : ".";
  let normalized: string | undefined;

  const hasDec = body.includes(decMark);
  const hasGroup = body.includes(groupMark);

  if (!hasDec && !hasGroup) {
    normalized = body;
  } else if (hasDec && hasGroup) {
    const parts = body.split(decMark);
    if (parts.length === 2 && groupedOk(parts[0]!, groupMark) && /^\d+$/.test(parts[1]!)) {
      normalized = `${parts[0]!.replaceAll(groupMark, "")}.${parts[1]!}`;
    }
  } else if (hasDec) {
    const parts = body.split(decMark);
    if (parts.length === 2 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!)) {
      normalized = `${parts[0]!}.${parts[1]!}`;
    }
  } else if (groupedOk(body, groupMark)) {
    normalized = body.replaceAll(groupMark, "");
  } else if (options.decimalMark === undefined) {
    // Allow unambiguous comma decimal like "12,5" when no decimalMark was forced.
    const parts = body.split(",");
    if (parts.length === 2 && /^\d+$/.test(parts[0]!) && /^\d{1,2}$/.test(parts[1]!)) {
      normalized = `${parts[0]!}.${parts[1]!}`;
    }
  }

  if (normalized === undefined) return { ok: false, say: "This needs a number." };
  const places = options.places ?? 0;
  const fracPart = (normalized.split(".")[1] ?? "").replace(/(?<!0)0+$/, "");
  if (fracPart.length > places) {
    return {
      ok: false,
      say: places > 0 ? `This takes up to ${places} decimal places.` : "This needs a whole number.",
    };
  }
  const num = Number((negative ? "-" : "") + normalized);
  if (!Number.isFinite(num)) return { ok: false, say: "This needs a number." };
  if (Math.abs(num) > BIGGEST) return { ok: false, say: "This is too large." };
  return { ok: true, value: num };
};

export const parseMoneyValue = (
  raw: string,
  options: {
    readonly currency?: string | undefined;
    readonly rowCurrency?: string | undefined;
    readonly fallbackCurrency: string;
    readonly decimalMark?: "." | "," | undefined;
    readonly signed?: boolean | undefined;
  },
):
  | { readonly ok: true; readonly minor: number; readonly currency: string }
  | { readonly ok: false; readonly say: string; readonly needsCurrency?: true } => {
  const trimmed = raw.trim().replace(/^'\s*/, "");
  if (trimmed === "") return { ok: false, say: "Fill this in." };
  const negative = trimmed.startsWith("-");
  if (negative && !options.signed) return { ok: false, say: "This can't be below zero." };
  const unsigned = negative ? trimmed.slice(1).trim() : trimmed;
  const effectiveCurrency = options.rowCurrency ?? options.currency ?? options.fallbackCurrency;
  const parsed = parseMoneyCell(unsigned, {
    ...(effectiveCurrency ? { currency: effectiveCurrency } : {}),
    ...(options.decimalMark ? { decimalMark: options.decimalMark } : {}),
  });
  if (parsed === undefined) return { ok: false, say: "This doesn't read as an amount." };
  const currency = parsed.currency ?? effectiveCurrency;
  if (!currency)
    return { ok: false, say: "Choose a currency for this column.", needsCurrency: true };
  const minor = decimalToMinor((negative ? "-" : "") + parsed.amount, currency);
  if (minor === undefined) {
    const decimals = avalonCurrency(currency).decimals;
    return {
      ok: false,
      say:
        decimals === 0
          ? `${currency} amounts must be whole numbers.`
          : `This takes up to ${decimals} decimal places in ${currency}.`,
    };
  }
  return { ok: true, minor, currency };
};

export const parseDateTimeCell = (
  raw: string,
  format: AvalonImportDateFormat | undefined,
  allowTime: boolean,
): string | undefined => {
  const trimmed = raw.trim();
  const match = DATE_PREFIX.exec(trimmed);
  if (match === null) return undefined;
  const day = parseDayCell(trimmed, format);
  if (day === undefined) return undefined;
  const hourStr = match[4];
  const minStr = match[5];
  if (hourStr === undefined || minStr === undefined) return day;
  if (!allowTime) return day;
  const hour = Number(hourStr);
  const minute = Number(minStr);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined;
  return `${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

export const detectDateFormats = (
  values: ReadonlyArray<string>,
): {
  readonly formats: ReadonlyArray<AvalonImportDateFormat>;
  readonly examples: ReadonlyArray<string>;
} => {
  const written = values.map((v) => v.trim()).filter((v) => DATE_PREFIX.test(v));
  if (written.length === 0) return { formats: ["ymd"], examples: [] };
  if (written.every((v) => /^\d{4}/.test(v))) return { formats: ["ymd"], examples: [] };
  const nonIso = written.filter((v) => !/^\d{4}/.test(v));
  const formats = (["dmy", "mdy"] as const).filter((fmt) =>
    written.every((v) => parseDayCell(v, fmt) !== undefined),
  );
  return { formats, examples: nonIso.slice(0, 3) };
};

export const parseYesNoCell = (raw: string): boolean | undefined => {
  const folded = raw.trim().toLowerCase();
  if (["yes", "y", "true", "1"].includes(folded)) return true;
  if (["no", "n", "false", "0"].includes(folded)) return false;
  return undefined;
};

/** Formats a single cell for CSV export without ever exposing hidden link ids or titles. */
export const formatCellForCsv = (
  cell: AvalonEngineCell,
  type: AvalonEngineValueType,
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
