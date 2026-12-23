import { DAY_MS } from "../../../durations.ts";
import * as DateTime from "effect/DateTime";
import type { AvalonRepeatRule } from "@t3tools/contracts";
import { dayIn } from "../../../work/money.ts";
import { endOfDay, type StoredRepeat } from "./recordRows.ts";

/**
 * When a repeating entry's next one falls: a month, quarter or year on from each of its dates,
 * on the day of the month it started on (or that month's last), or a number of days on. Whole
 * days stay whole days in the owner's zone; a time keeps its wall-clock time there.
 */

const MONTHS = { month: 1, quarter: 3, year: 12 } as const;

const daysIn = (year: number, month: number) =>
  DateTime.toPartsUtc(DateTime.endOf(DateTime.makeUnsafe({ year, month, day: 1 }), "month")).day;

const shiftParts = (
  parts: { readonly year: number; readonly month: number; readonly day: number },
  rule: AvalonRepeatRule,
  anchorDay: number | undefined,
  times: number,
) => {
  if (rule.every === "days") {
    const next = DateTime.toPartsUtc(
      DateTime.add(DateTime.makeUnsafe({ year: parts.year, month: parts.month, day: parts.day }), {
        days: rule.days * times,
      }),
    );
    return { year: next.year, month: next.month, day: next.day };
  }
  const index = parts.year * 12 + parts.month - 1 + MONTHS[rule.every] * times;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return { year, month, day: Math.min(anchorDay ?? parts.day, daysIn(year, month)) };
};

const shift = (
  ms: number | null,
  allDay: boolean,
  rule: AvalonRepeatRule,
  anchorDay: number | undefined,
  clock: StoredRepeat["dueClock"],
  zone: string,
  times: number,
) => {
  if (ms === null) return { at: null };
  if (allDay) {
    const [year, month, day] = dayIn(ms, zone)
      .split("-")
      .map((part) => Number.parseInt(part, 10));
    const next = shiftParts({ year: year!, month: month!, day: day! }, rule, anchorDay, times);
    const at = endOfDay(
      `${next.year}-${String(next.month).padStart(2, "0")}-${String(next.day).padStart(2, "0")}`,
      zone,
    );
    return { at };
  }
  const parts = DateTime.toParts(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));
  const next = shiftParts(parts, rule, anchorDay, times);
  // Set only the target date and clock. Reapplying parts.weekDay would move it back
  // to the original weekday. A missing spring hour shifts just this occurrence.
  const { hour, minute, second } = clock ?? parts;
  const shifted = DateTime.makeZonedUnsafe(
    { ...next, hour, minute, second, millisecond: parts.millisecond },
    { timeZone: zone, adjustForTimeZone: true },
  );
  const actual = DateTime.toParts(shifted);
  return {
    at: DateTime.toEpochMillis(shifted),
    clock:
      actual.hour === hour && actual.minute === minute && actual.second === second
        ? undefined
        : { hour, minute, second },
  };
};

/** The day of the month a date is on in `zone`, which later months keep where they can. */
export const anchorOf = (ms: number | null, zone: string) =>
  ms === null ? undefined : Number.parseInt(dayIn(ms, zone).slice(8, 10), 10);

/**
 * The dates `times` repeats on, in one step. With the anchor day stored, as every month rule has,
 * that is exactly where stepping one at a time lands.
 */
export const nextDates = (
  repeat: StoredRepeat,
  dates: {
    readonly dueAt: number | null;
    readonly dueAllDay: boolean;
    readonly dateAt: number | null;
    readonly dateAllDay: boolean;
  },
  zone: string,
  times = 1,
) => {
  const due = shift(
    dates.dueAt,
    dates.dueAllDay,
    repeat.rule,
    repeat.dueDay,
    repeat.dueClock,
    zone,
    times,
  );
  const date = shift(
    dates.dateAt,
    dates.dateAllDay,
    repeat.rule,
    repeat.dateDay,
    repeat.dateClock,
    zone,
    times,
  );
  return {
    dueAt: due.at,
    dateAt: date.at,
    repeat: { ...repeat, dueClock: due.clock, dateClock: date.clock },
  };
};

/** How many whole repeats fit between two instants at the least, so a jump never overshoots. */
export const repeatsBetween = (rule: AvalonRepeatRule, from: number, to: number) => {
  const days = Math.floor((to - from) / DAY_MS);
  const per = rule.every === "days" ? rule.days : MONTHS[rule.every] * 31;
  return Math.max(Math.floor(days / per) - 1, 0);
};
