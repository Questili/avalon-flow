// workdays.ts: which days the company works, as numbers the reader and the SQL writer both count with.
import type { CompanyDetails } from "./companyDetails.ts";

export const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEK)[number];
const USUAL: ReadonlyArray<Weekday> = ["sat", "sun"];

/** Added to days since 1970, so that every date is above nothing and each week begins on a Sunday. */
export const FROM_1970 = 735_004;
/** Further than any two dates are apart. */
export const MOST_STEPS = 4_000_000;

/**
 * Days are counted by how many of the weekdays worked have passed, so no span is ever walked.
 * A weekday worked is known by its number; holidays then move those after them along by one.
 */
export type WorkWeek = {
  /** How many days of a week are worked. */
  readonly worked: number;
  /** How many of them have come by each day of the week, that day counted. */
  readonly by: ReadonlyArray<number>;
  /** Which day of the week each of them is. */
  readonly on: ReadonlyArray<number>;
  /** Holidays that would have been worked, in order, as day numbers. */
  readonly holidays: ReadonlyArray<number>;
  /** How many days are worked before each of those holidays. */
  readonly before: ReadonlyArray<number>;
};
const make = (details: CompanyDetails | undefined): WorkWeek => {
  const off = new Set<Weekday>(details?.days_off ?? USUAL);
  const on = [0, 1, 2, 3, 4, 5, 6].filter((day) => !off.has(WEEK[day]!));
  const by = WEEK.map((_, day) => on.filter((one) => one <= day).length);
  const holidays = [...new Set(details?.holidays)]
    .map(dayOf)
    .filter((day) => on.includes(day % 7))
    .sort((a, b) => a - b);
  const passed = (day: number) => Math.floor(day / 7) * on.length + by[day % 7]!;
  return {
    worked: on.length,
    by,
    on,
    holidays,
    before: holidays.map((day, i) => passed(day) - i - 1),
  };
};
const dayOf = (day: string) => Date.parse(`${day}T00:00:00Z`) / 864e5 + FROM_1970;

const PLAIN = make(undefined);
const weeks = new WeakMap<CompanyDetails, WorkWeek>();
export const workWeekOf = (details: CompanyDetails | undefined): WorkWeek => {
  if (details === undefined) return PLAIN;
  let had = weeks.get(details);
  if (!had) weeks.set(details, (had = make(details)));
  return had;
};

/** How many of these, in order, come before `n`. */
const under = (sorted: ReadonlyArray<number>, n: number) => {
  let [from, to] = [0, sorted.length];
  while (from < to) {
    const mid = (from + to) >> 1;
    if (sorted[mid]! < n) from = mid + 1;
    else to = mid;
  }
  return from;
};
const upTo = (w: WorkWeek, day: number) =>
  Math.floor(day / 7) * w.worked + w.by[day % 7]! - under(w.holidays, day + 1);

/** Days worked from the first to the last of these, both counted. */
export const workdaysIn = (w: WorkWeek, first: number, last: number): number =>
  last < first ? 0 : upTo(w, last) - upTo(w, first - 1);

/** The day this many days worked after another, or before it; the same day for none. */
export const workdayAfter = (w: WorkWeek, from: number, steps: number): number | null => {
  if (steps === 0) return from;
  if (Math.abs(steps) > MOST_STEPS) return null;
  const nth = steps > 0 ? upTo(w, from) + steps : upTo(w, from - 1) + steps + 1;
  if (nth < 1) return null;
  const at = nth + under(w.before, nth) - 1;
  return Math.floor(at / w.worked) * 7 + w.on[at % w.worked]!;
};
