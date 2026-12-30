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
  /** The minute of a day it opens, and how many minutes it is open for. */
  readonly opens: number;
  readonly open: number;
};
/** From nine to five until the company says otherwise. */
export const USUAL_HOURS = ["09:00", "17:00"] as const;
/** The minute of the day a moment says; a day with no time is its first. */
export const minuteOf = (moment: string) =>
  moment.length > 10 ? Number(moment.slice(11, 13)) * 60 + Number(moment.slice(14, 16)) : 0;
/** Whether these are hours a company can be open: from one time to a later one that day. */
export const areHours = (hours: unknown): hours is readonly [string, string] =>
  Array.isArray(hours) &&
  hours.length === 2 &&
  hours.every((one) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(one))) &&
  hours[0] < hours[1];
const make = (details: CompanyDetails | undefined): WorkWeek => {
  const off = new Set<Weekday>(details?.days_off ?? USUAL);
  const on = [0, 1, 2, 3, 4, 5, 6].filter((day) => !off.has(WEEK[day]!));
  const by = WEEK.map((_, day) => on.filter((one) => one <= day).length);
  const holidays = [...new Set(details?.holidays)]
    .map(dayOf)
    .filter((day) => on.includes(day % 7))
    .sort((a, b) => a - b);
  const passed = (day: number) => Math.floor(day / 7) * on.length + by[day % 7]!;
  const [opens, shuts] = (areHours(details?.hours) ? details.hours : USUAL_HOURS).map((time) =>
    minuteOf(`2000-01-01T${time}`),
  ) as [number, number];
  return {
    worked: on.length,
    by,
    on,
    holidays,
    before: holidays.map((day, i) => passed(day) - i - 1),
    opens,
    open: shuts - opens,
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
  return nth < 1 ? null : dayWorked(w, nth);
};
/** The day that is this many days worked from the first there is. */
const dayWorked = (w: WorkWeek, nth: number) => {
  const at = nth + under(w.before, nth) - 1;
  return Math.floor(at / w.worked) * 7 + w.on[at % w.worked]!;
};

/** How many minutes the company has been open by a moment, given as its day and minute of the day. */
const openBy = (w: WorkWeek, day: number, minute: number) => {
  const before = upTo(w, day - 1);
  const today = Math.min(Math.max(minute - w.opens, 0), w.open);
  return before * w.open + (upTo(w, day) - before) * today;
};
type Moment = { readonly day: number; readonly minute: number };
/** Minutes open between two moments; none when the second is first. */
export const minutesOpen = (w: WorkWeek, from: Moment, to: Moment): number =>
  Math.max(0, openBy(w, to.day, to.minute) - openBy(w, from.day, from.minute));
/** The moment this many minutes of being open after another, or before it. What ends as it shuts is due that day. */
export const momentAfter = (w: WorkWeek, from: Moment, minutes: number): Moment | null => {
  if (minutes === 0) return from;
  const at = openBy(w, from.day, from.minute) + minutes;
  if (at < 0 || Math.abs(minutes) > MOST_STEPS * 60) return null;
  const nth = Math.floor((minutes > 0 ? at - 1 : at) / w.open) + 1;
  return { day: dayWorked(w, nth), minute: w.opens + at - (nth - 1) * w.open };
};
