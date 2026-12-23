// oxlint-disable effecttsgo/global-date -- Pure view helpers format calendar times for React render, outside an Effect runtime.
import type { AvalonCalendarEvent, AvalonCalendarSource } from "@t3tools/contracts";

import {
  avalonWorkAllDay,
  avalonWorkClock,
  avalonWorkDayOf,
  avalonWorkDueLabel,
  avalonWorkDueZone,
  type AvalonWorkNames,
} from "./avalonWork.ts";

/** A person's own calendars, and the company's for owner level, beside Work dates. Read only. */

const calendarNotConnected = (connectionsInSettings: boolean) =>
  `Connect your calendar under ${
    connectionsInSettings ? "Settings → Connections → Your mailboxes" : "Settings → Your mailboxes"
  } to see its events here.`;

export const AVALON_CALENDAR = {
  toggle: "Calendar events",
  untitled: "(No title)",
  repeats: "Repeats",
  loading: "Loading your calendar…",
  loadFailed: "Couldn't load your calendar. Your Work dates are all here.",
  notConnected: calendarNotConnected(true),
  more: "Some events don't fit here. Your calendar has them all.",
};

const SERVICE = { google: "Google Calendar", microsoft: "Outlook" } as const;

/** Both vendors' all-day end is the day after the last one. */
const nextDay = (day: string, by: number) => {
  const [year, month, date] = day.split("-").map((part) => Number.parseInt(part, 10));
  return avalonWorkDayOf(new Date(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + by));
};

const httpsOnly = (link: string | null) => {
  if (link === null) return null;
  try {
    return new URL(link).protocol === "https:" ? link : null;
  } catch {
    return null;
  }
};

const zonePlace = (zone: string) => zone.split("/").at(-1)?.replaceAll("_", " ") ?? zone;

const sinceWord = (label: string) =>
  label === "Today" || label === "Tomorrow" || label === "Yesterday" ? label.toLowerCase() : label;

export interface AvalonCalendarRowView {
  readonly id: string;
  /** The day it is filed under: the reader's for a timed one, its own date for an all-day one. */
  readonly day: string;
  /** "Today", "Fri 14 Nov". */
  readonly when: string;
  readonly title: string;
  /** "3:00 PM · 10:30 AM New York · rhea@tidewater.example · Repeats". */
  readonly line: string;
  /** The reader's clock for a timed one. */
  readonly time: string | null;
  readonly allDay: boolean;
  /** Its start, for ordering among Work's timed rows. */
  readonly at: number;
  /** The provider's own page, https only; with none the row opens nothing. */
  readonly link: string | null;
  readonly accessibilityLabel: string;
}

/** Where an event falls: the days it covers, and how it is drawn on one of them. */
export interface AvalonCalendarPlaced {
  readonly first: string;
  readonly last: string;
  readonly on: (day: string) => AvalonCalendarRowView;
}

export function avalonCalendarPlace(
  event: AvalonCalendarEvent,
  source: AvalonCalendarSource | undefined,
  names: AvalonWorkNames,
  today: string,
): AvalonCalendarPlaced | null {
  const title = event.title?.trim() || AVALON_CALENDAR.untitled;
  const service = source?.service ?? "google";
  const account = source?.account ?? null;
  const link = httpsOnly(event.link);
  const label = (day: string) => avalonWorkDueLabel(day, new Date(`${today}T12:00:00`));
  let first: string;
  let last: string;
  let time: string | null = null;
  let own: string | null = null;
  let until: (day: string) => string | null;
  let at: number;
  if (event.allDay) {
    // A date, not an instant: no zone ever moves it.
    first = event.start.slice(0, 10);
    const end = event.end?.slice(0, 10) ?? nextDay(first, 1);
    last = end > first ? nextDay(end, -1) : first;
    until = (day) => (last > day ? `until ${sinceWord(label(last))}` : null);
    at = Date.parse(`${first}T00:00:00.000Z`);
  } else {
    const start = new Date(event.start);
    if (Number.isNaN(start.getTime())) return null;
    const zone = avalonWorkDueZone(false, names);
    first = avalonWorkAllDay(event.start, true, { zone }) ?? event.start.slice(0, 10);
    last = first;
    time = avalonWorkClock(start, zone);
    if (event.zone !== null) {
      const there = avalonWorkClock(start, event.zone);
      if (there !== time) own = `${there} ${zonePlace(event.zone)}`;
    }
    const end = event.end === null ? null : new Date(event.end);
    const endDay =
      end === null || Number.isNaN(end.getTime())
        ? null
        : avalonWorkAllDay(event.end, true, { zone });
    until = () =>
      end !== null && endDay !== null && endDay > first
        ? `until ${sinceWord(label(endDay))}, ${avalonWorkClock(end, zone)}`
        : null;
    at = start.getTime();
  }
  return {
    first,
    last,
    on: (day) => {
      const when = label(day);
      const line = [time, own, until(day), account, event.repeats ? AVALON_CALENDAR.repeats : null]
        .filter((part) => part !== null)
        .join(" · ");
      return {
        id: `${event.connectionId}:${event.id}`,
        day,
        when,
        title,
        line,
        time,
        allDay: event.allDay,
        at,
        link,
        accessibilityLabel: [
          title,
          when,
          line,
          link === null ? null : `Opens in ${SERVICE[service]}`,
        ]
          .filter((part) => part !== null && part !== "")
          .join(". "),
      };
    },
  };
}
