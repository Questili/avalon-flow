// oxlint-disable effecttsgo/global-date -- Pure calendar helpers for view text, outside an Effect runtime.
import { avalonWhenParts } from "@t3tools/contracts";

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
