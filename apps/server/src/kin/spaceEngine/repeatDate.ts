import * as DateTime from "effect/DateTime";

/**
 * Advances a repeating date or moment while keeping the original day of the month (e.g. 31st stays
 * at month end across February and returns to the 31st in March).
 */
export type RepeatEvery = "week" | "2 weeks" | "month" | "quarter" | "year";

const MONTHS: Readonly<Record<Exclude<RepeatEvery, "week" | "2 weeks">, number>> = {
  month: 1,
  quarter: 3,
  year: 12,
};

const pad2 = (n: number) => String(n).padStart(2, "0");

const daysInMonth = (year: number, month: number) =>
  DateTime.toPartsUtc(DateTime.endOf(DateTime.makeUnsafe({ year, month, day: 1 }), "month")).day;

/** Day of the month (1..31) of an ISO date or moment. */
export const dayOfMonth = (date: string): number => Number.parseInt(date.slice(8, 10), 10);

/** What there is instead of a next date past the last year a date can hold. */
export const TOO_FAR = "too far";
const LAST = Date.UTC(9999, 11, 31);

/** Next ISO date or moment for a repeating value, preserving any `THH:MM` suffix and `anchorDay`. */
export const nextRepeatDate = (
  date: string,
  every: string | number,
  anchorDay?: number,
): string | null => {
  if (typeof date !== "string" || date.length < 10) return null;
  const year = Number.parseInt(date.slice(0, 4), 10);
  const month = Number.parseInt(date.slice(5, 7), 10);
  const day = Number.parseInt(date.slice(8, 10), 10);
  const time = date.length > 10 ? date.slice(10) : "";
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (typeof every === "number") {
    if (!Number.isInteger(every) || every <= 0) return null;
    if (Date.UTC(year, month - 1, day) + every * 864e5 > LAST) return TOO_FAR;
    const next = DateTime.add(DateTime.makeUnsafe({ year, month, day }), { days: every });
    return `${DateTime.formatIsoDateUtc(next)}${time}`;
  }
  if (every === "week" || every === "2 weeks") {
    const days = every === "week" ? 7 : 14;
    if (Date.UTC(year, month - 1, day) + days * 864e5 > LAST) return TOO_FAR;
    const next = DateTime.add(DateTime.makeUnsafe({ year, month, day }), { days });
    return `${DateTime.formatIsoDateUtc(next)}${time}`;
  }
  const addMonths = MONTHS[every as keyof typeof MONTHS];
  if (addMonths === undefined) return null;
  const idx = year * 12 + (month - 1) + addMonths;
  const nextYear = Math.floor(idx / 12);
  if (nextYear > 9999) return TOO_FAR;
  const nextMonth = (idx % 12) + 1;
  const keepDay = anchorDay ?? day;
  const clamped = Math.min(keepDay, daysInMonth(nextYear, nextMonth));
  return `${String(nextYear).padStart(4, "0")}-${pad2(nextMonth)}-${pad2(clamped)}${time}`;
};
