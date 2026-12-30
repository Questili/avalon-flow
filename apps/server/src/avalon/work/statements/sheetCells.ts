import { AVALON_NO_CURRENCY, parseAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import * as DateTime from "effect/DateTime";

import { DAY_MS } from "../../durations.ts";

/** What a spreadsheet shows for a stored number: a day, a time, a percentage, or the number itself. */

// Formats every spreadsheet knows by number and never writes down (ECMA-376, 18.8.30).
const BUILT_IN: Readonly<Record<number, string>> = {
  9: "0%",
  10: "0.00%",
  18: "h:mm",
  19: "h:mm:ss",
  20: "h:mm",
  21: "h:mm:ss",
  22: "d/m/y h:mm",
  45: "mm:ss",
  46: "h:mm:ss",
  47: "mm:ss",
};
const isBuiltInDay = (id: number) =>
  (id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);

export const formatCode = (id: number, own: ReadonlyMap<number, string>) =>
  own.get(id) ?? (isBuiltInDay(id) ? "d/m/y" : (BUILT_IN[id] ?? ""));

/** How many days before a workbook of an old Mac begins to count than any other does. */
export const DAYS_1904 = 1_462;

// A sheet keeps fifteen digits: 1234.0999999999999 is 1234.1 typed.
export const sheetNumber = (number: number) => String(Number(number.toPrecision(15)));

/** The currency a format writes beside its number: `[$€-407]`, or a symbol typed into it. */
const currencyIn = (format: string) => {
  const mark =
    /\[\$([^\]-]+)/.exec(format)?.[1]!.trim() ??
    /\p{L}*\p{Sc}/u.exec(format.replace(/\[[^\]]*\]|_.|\*.|["\\]/g, ""))?.[0];
  if (!mark) return "";
  const read = parseAvalonMoney(`1 ${mark}`, AVALON_NO_CURRENCY);
  return "money" in read ? ` ${mark}` : "";
};

export const shownNumber = (value: number, code: string, from1904: boolean) => {
  // Only the first part is for a number above nothing; words, colours and escapes aren't codes.
  const format = code.split(";")[0]!;
  const bare = format.replace(/"[^"]*"|\[[^\]]*\]|\\.|_.|\*./g, "").toLowerCase();
  if (bare.includes("%")) return `${sheetNumber(value * 100)}%`;
  if (/^0{2,}$/.test(bare) && Number.isInteger(value) && value >= 0)
    return sheetNumber(value).padStart(bare.length, "0");
  if (/^general$/.test(bare) || !/[dyhs]/.test(bare))
    return sheetNumber(value) + currencyIn(format);
  const day = /[dy]/.test(bare);
  // 1900 counts a 29 February that never was, so its days are right from 1 March 1900.
  const serial = from1904 ? value + DAYS_1904 : value;
  if (value < 0 || (day && serial < 61) || serial > 2_958_465) return sheetNumber(value);
  const at = DateTime.formatIso(
    DateTime.makeUnsafe(Math.round(serial * 86_400) * 1_000 - 25_569 * DAY_MS),
  );
  const time = at.slice(11, 16);
  if (!day) return time;
  const date = at.slice(0, 10);
  return /[hs]/.test(bare) && time !== "00:00" ? `${date} ${time}` : date;
};

/**
 * A sheet's rows without its empty ones and its empty columns. Lines above the column names stay, so
 * whoever reads the table can say they were left out. In a narrow sheet a title fills one cell of two.
 */
export const sheetRows = <T>(lines: ReadonlyArray<ReadonlyArray<T>>) => {
  const rows = lines.filter((line) => line.some((cell) => cell !== ""));
  const filled = (row: ReadonlyArray<T>) => row.filter((cell) => cell !== "").length;
  const widest = rows.reduce((most, row) => Math.max(most, filled(row)), 0);
  const table = widest === 2 ? rows.slice(rows.findIndex((row) => filled(row) === 2)) : rows;
  const width = table.reduce((most, row) => Math.max(most, row.length), 0);
  const columns = Array.from({ length: width }, (_, at) => at).filter((at) =>
    table.some((row) => (row[at] ?? "") !== ""),
  );
  return table.map((row) => columns.map((at) => row[at] ?? ""));
};
