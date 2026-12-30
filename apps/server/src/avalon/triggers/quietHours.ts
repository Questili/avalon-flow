import { AvalonPersonQuietHours, AvalonWorkHours } from "@t3tools/contracts/avalonPeople";
import { avalonWhenParts } from "@t3tools/contracts/avalonWhen";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { DAY_MS } from "../durations.ts";

export type AvalonQuietHours = { readonly from: string; readonly to: string };

/**
 * No quiet hours: an empty window (equal ends) mutes nothing. It fills the fields that must carry
 * a window: the company's, which nothing reads, and what older phones are told.
 */
export const AVALON_NO_QUIET_HOURS: AvalonQuietHours = { from: "00:00", to: "00:00" };

/** A person's leave, in days of their own calendar, as `avalon_people` keeps it. */
export interface Leave {
  /** Their first day away; null is from the moment it was set. */
  readonly awayFrom: string | null;
  /** The day they are back; null is no leave. */
  readonly away: string | null;
}
const dayAt = (zone: string, now: number) =>
  DateTime.formatIsoDate(DateTime.makeZonedUnsafe(now, { timeZone: zone }));

/** Whether they are away at `now`, on their clock: neither before the first day nor on the day back. */
export const awayAt = ({ awayFrom, away }: Leave, zone: string, now: number) => {
  if (away === null) return false;
  const today = dayAt(zone, now);
  return away > today && (awayFrom === null || awayFrom <= today);
};

/** Whether their leave is still ahead at `now`: planned, and holding nothing yet. */
export const leaveAhead = ({ awayFrom, away }: Leave, zone: string, now: number) =>
  away !== null && awayFrom !== null && awayFrom > dayAt(zone, now);

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Hours covering every minute of every day say nothing about when someone works: no hours. */
export const wholeDay = (hours: AvalonWorkHours) =>
  DAYS.every((_, day) => hours.days.includes(day)) &&
  hours.start === "00:00" &&
  hours.end >= "23:59";

const decodeHours = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonWorkHours));

/** A person's `work_hours_json` as hours, or undefined when unset, unreadable or whole-day. */
export const storedWorkHours = (json: string | null | undefined) =>
  json == null
    ? undefined
    : Option.getOrUndefined(Option.filter(decodeHours(json), (hours) => !wholeDay(hours)));

const decodeQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonPersonQuietHours));

/** A person's `quiet_hours_json` as their quiet hours, or undefined when unset or unreadable. */
export const storedQuietHours = (json: string | null | undefined) =>
  Option.getOrUndefined(decodeQuiet(json));

const timeOf = (parts: { readonly hour: number; readonly minute: number }) =>
  `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;

/**
 * Whether `now` falls inside the hours, in their time zone. `start` after `end` is a shift that
 * runs past midnight: it starts on each of `days` and ends the next morning.
 */
export const workingAt = (hours: AvalonWorkHours, timeZone: string, now: number) => {
  const parts = avalonWhenParts(now, timeZone);
  const day = DAYS.indexOf(parts.weekday as (typeof DAYS)[number]);
  const time = timeOf(parts);
  return hours.start < hours.end
    ? hours.days.includes(day) && time >= hours.start && time < hours.end
    : hours.start > hours.end &&
        ((hours.days.includes(day) && time >= hours.start) ||
          (hours.days.includes((day + 6) % 7) && time < hours.end));
};

/** `time` on the calendar day `day` of `zone`. */
const onDay = (
  day: { readonly year: number; readonly month: number; readonly day: number },
  time: string,
  zone: string,
) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      {
        year: day.year,
        month: day.month,
        day: day.day,
        hour: Math.floor(minutesOf(time) / 60),
        minute: minutesOf(time) % 60,
      },
      { timeZone: zone, adjustForTimeZone: true },
    ),
  );

/** The first `time` on one of `days` strictly after `after`, on `zone`'s clock, within 15 days. */
const nextOnDays = (after: number, zone: string, time: string, days: ReadonlyArray<number>) => {
  // Noon steps from day to day without a daylight-saving change skipping or repeating one.
  let noon = onDay(avalonWhenParts(after, zone), "12:00", zone);
  for (let step = 0; step < 15; step++, noon += DAY_MS) {
    const day = avalonWhenParts(noon, zone);
    const at = onDay(day, time, zone);
    if (at > after && days.includes(DAYS.indexOf(day.weekday as (typeof DAYS)[number]))) return at;
  }
  return undefined;
};

/** When the hours next start, strictly after `after`, on their clock. */
export const hoursStartAfter = (hours: AvalonWorkHours, zone: string, after: number) =>
  nextOnDays(after, zone, hours.start, hours.days);

/**
 * The end of the stretch of hours `after` falls in, else of the next one, on their clock. A shift
 * that runs past midnight ends on the day after each of its days.
 */
export const hoursEndAfter = (hours: AvalonWorkHours, zone: string, after: number) =>
  nextOnDays(
    after,
    zone,
    hours.end,
    hours.start > hours.end ? hours.days.map((day) => (day + 1) % 7) : hours.days,
  );
