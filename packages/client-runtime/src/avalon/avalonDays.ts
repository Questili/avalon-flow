// oxlint-disable effecttsgo/global-date -- Pure calendar helpers for view text, outside an Effect runtime.
import { avalonWhenParts } from "@t3tools/contracts/avalonWhen";

export const AVALON_DAY_MS = 86_400_000;

/** A calendar day as UTC midnight, so day arithmetic never meets a clock change. */
export const avalonCivilDate = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day));

/** The calendar day `date` falls on in `zone`, else on this device. */
export function avalonCivilDay(date: Date, zone: string | null = null): Date {
  const local = avalonCivilDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
  if (zone === null) return local;
  try {
    const part = avalonWhenParts(date, zone);
    return avalonCivilDate(part.year, part.month, part.day);
  } catch {
    return local;
  }
}

/** Whole days from one calendar day to another, each as the ms of its UTC midnight. */
export const avalonCivilDaysBetween = (from: number, to: number) =>
  Math.round((to - from) / AVALON_DAY_MS);

/** Calendar days from `from` to `to` in `zone`, else on this device: 11 pm to 8 am is one day. */
export const avalonDaysBetween = (from: Date, to: Date, zone: string | null = null) =>
  avalonCivilDaysBetween(avalonCivilDay(from, zone).getTime(), avalonCivilDay(to, zone).getTime());

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "November 2026" for `2026-11`. */
export function avalonMonthLabel(month: string, short = false): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
  return `${short ? name.slice(0, 3) : name} ${month.slice(0, 4)}`;
}

/** When a company is closed: weekdays by number, 0 for Sunday, and its holidays. */
export interface AvalonClosedDays {
  readonly daysOff?: ReadonlyArray<number> | undefined;
  readonly holidays?: ReadonlyArray<string> | undefined;
}
const dayText = (at: Date) => at.toISOString().slice(0, 10);
const dayAfter = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * AVALON_DAY_MS);
/** The longest weekly break ends the week. Break ties in weekday order, Monday first. */
function weekStart(off: ReadonlyArray<number>) {
  let start = 1;
  let longest = 0;
  for (let day = 1; day <= 7; day += 1) {
    if (off.includes(day % 7)) continue;
    let days = 0;
    while (off.includes((day + 6 - days) % 7)) days += 1;
    if (days > longest) {
      longest = days;
      start = day % 7;
    }
  }
  return start;
}

/** The first working day of next week, skipping holidays. */
export function avalonNextWeekStart(
  today: string,
  { daysOff, holidays }: AvalonClosedDays,
): string {
  const off = daysOff ?? [0, 6];
  const closed = new Set(holidays);
  const start = weekStart(off);
  let hasStarted = false;
  for (let by = 1; by <= 60; by += 1) {
    const at = dayAfter(today, by);
    hasStarted ||= at.getUTCDay() === start;
    if (hasStarted && !off.includes(at.getUTCDay()) && !closed.has(dayText(at))) return dayText(at);
  }
  return dayText(dayAfter(today, 7));
}
