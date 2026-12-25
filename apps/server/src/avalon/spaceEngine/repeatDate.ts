import * as DateTime from "effect/DateTime";

/**
 * Advances a repeating date or moment while keeping the original day of the month (e.g. 31st stays
 * at month end across February and returns to the 31st in March).
 */
export type RepeatEvery = "week" | "2 weeks" | "month" | "quarter" | "6 months" | "year";

const INTERVALS: Readonly<Record<string, RepeatEvery>> = {
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  "every 6 months": "6 months",
  yearly: "year",
};

const MONTHS: Readonly<Record<Exclude<RepeatEvery, "week" | "2 weeks">, number>> = {
  month: 1,
  quarter: 3,
  "6 months": 6,
  year: 12,
};

export const isInterval = (value: string) =>
  value === "week" ||
  value === "2 weeks" ||
  Object.hasOwn(MONTHS, value) ||
  Object.hasOwn(INTERVALS, value);

const pad2 = (n: number) => String(n).padStart(2, "0");

const daysInMonth = (year: number, month: number) =>
  DateTime.toPartsUtc(DateTime.endOf(DateTime.makeUnsafe({ year, month, day: 1 }), "month")).day;

/** The next one would come after the last day the app can write. */
export const TOO_FAR = "too far";
const LAST_YEAR = 9999;

/** How many days lie between two ISO dates or moments, whichever comes first. */
export const daysBetween = (a: string, b: string): number => {
  const [from, to] = [a, b].map((at) => DateTime.makeUnsafe(at.slice(0, 10)).epochMilliseconds);
  return Math.abs(from! - to!) / 86_400_000;
};

/** Day of the month (1..31) of an ISO date or moment. */
export const dayOfMonth = (date: string): number => Number.parseInt(date.slice(8, 10), 10);

/** Next ISO date or moment for a repeating value, or `TOO_FAR`, preserving any `THH:MM` suffix and `anchorDay`. */
export const nextRepeatDate = (
  date: string,
  every: string | number,
  anchorDay?: number,
  notBefore?: string,
): string | null => {
  const inDays = (days: number) => {
    if (notBefore && notBefore > date) days *= Math.ceil(daysBetween(date, notBefore) / days);
    const from = DateTime.makeUnsafe({ year, month, day });
    const last = DateTime.makeUnsafe({ year: LAST_YEAR, month: 12, day: 31 });
    if (days > (last.epochMilliseconds - from.epochMilliseconds) / 86_400_000) return TOO_FAR;
    return `${DateTime.formatIsoDateUtc(DateTime.add(from, { days }))}${time}`;
  };
  if (typeof date !== "string" || date.length < 10) return null;
  const year = Number.parseInt(date.slice(0, 4), 10);
  const month = Number.parseInt(date.slice(5, 7), 10);
  const day = Number.parseInt(date.slice(8, 10), 10);
  const time = date.length > 10 ? date.slice(10) : "";
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (typeof every === "number") {
    if (!Number.isInteger(every) || every <= 0) return null;
    return inDays(every);
  }
  if (Object.hasOwn(INTERVALS, every)) every = INTERVALS[every]!;
  if (every === "week") return inDays(7);
  if (every === "2 weeks") return inDays(14);
  const addMonths = MONTHS[every as keyof typeof MONTHS];
  if (addMonths === undefined) return null;
  const start = year * 12 + (month - 1);
  const target = notBefore
    ? Number(notBefore.slice(0, 4)) * 12 + Number(notBefore.slice(5, 7)) - 1
    : start;
  const idx = start + Math.max(1, Math.ceil((target - start) / addMonths)) * addMonths;
  const nextYear = Math.floor(idx / 12);
  if (nextYear > LAST_YEAR) return TOO_FAR;
  const nextMonth = (idx % 12) + 1;
  const keepDay = anchorDay ?? day;
  const clamped = Math.min(keepDay, daysInMonth(nextYear, nextMonth));
  const result = `${String(nextYear).padStart(4, "0")}-${pad2(nextMonth)}-${pad2(clamped)}${time}`;
  return notBefore && result < notBefore ? nextRepeatDate(result, every, keepDay) : result;
};
