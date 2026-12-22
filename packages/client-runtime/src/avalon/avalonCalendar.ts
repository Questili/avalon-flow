// oxlint-disable effecttsgo/global-date -- Pure view helpers format calendar times for React render, outside an Effect runtime.
import type {
  AvalonCalendarEvent,
  AvalonCalendarSource,
  AvalonMineCalendarResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import type { AtomCommandResult } from "../state/runtime.ts";
import { AVALON_RETRY } from "./avalonAnswers.ts";
import { avalonHostLacksCall } from "./avalonHost.ts";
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
const MAILBOX = { google: "Google mailbox", microsoft: "Microsoft mailbox" } as const;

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

export type AvalonCalendarState =
  | { readonly _tag: "off" }
  | { readonly _tag: "unavailable" }
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed" }
  | {
      readonly _tag: "ready";
      readonly calendar: AvalonMineCalendarResult;
      /** The last window's events stay up while the next one is read. */
      readonly refreshing: boolean;
    };

/** What one read answered, for the screen it was asked for (`scope`) and the window (`request`). */
export type AvalonCalendarHeld =
  | {
      readonly scope: string;
      readonly request: string;
      readonly outcome: "ready";
      readonly calendar: AvalonMineCalendarResult;
    }
  | {
      readonly scope: string;
      readonly request: string;
      readonly outcome: "failed" | "unavailable";
    };

export function avalonCalendarHeld(
  scope: string,
  request: string,
  result: AtomCommandResult<AvalonMineCalendarResult, unknown>,
): AvalonCalendarHeld {
  if (AsyncResult.isSuccess(result))
    return { scope, request, outcome: "ready", calendar: result.value };
  return {
    scope,
    request,
    outcome:
      Cause.isCause(result.cause) && avalonHostLacksCall(result.cause) ? "unavailable" : "failed",
  };
}

/** `on` is null until this device's choice is known; nothing is asked before it is. */
export function avalonCalendarState(input: {
  readonly on: boolean | null;
  readonly held: AvalonCalendarHeld | null;
  readonly scope: string;
  readonly request: string | null;
}): AvalonCalendarState {
  const { on, held, scope, request } = input;
  if (on === false) return { _tag: "off" };
  if (held === null || held.scope !== scope) return { _tag: "loading" };
  // A host without the call stays without it while the next window is asked.
  if (held.outcome === "unavailable") return { _tag: "unavailable" };
  if (held.request === request && held.outcome === "failed") return { _tag: "failed" };
  if (held.outcome === "ready")
    return { _tag: "ready", calendar: held.calendar, refreshing: held.request !== request };
  return { _tag: "loading" };
}

/** The switch shows once the host is known to have calendars, and always once it was turned off. */
export const avalonCalendarSwitchShown = (state: AvalonCalendarState) =>
  state._tag === "off" || state._tag === "ready" || state._tag === "failed";

export interface AvalonCalendarNotice {
  readonly text: string;
  /** Offers Try again (`AVALON_RETRY`), which skips the host's short-lived copy. */
  readonly retry: boolean;
  /** Fixed under Your mailboxes, where the phone links. */
  readonly mailboxes: boolean;
  /** Said while it is read: a status, not a problem. */
  readonly status: boolean;
}

const notice = (text: string, more: Partial<AvalonCalendarNotice> = {}): AvalonCalendarNotice => ({
  text,
  retry: false,
  mailboxes: false,
  status: false,
  ...more,
});

const mailboxOf = (source: AvalonCalendarSource) =>
  source.account ??
  (source.company ? `the company's ${MAILBOX[source.service]}` : `your ${MAILBOX[source.service]}`);

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export interface AvalonCalendarNoticeOptions {
  /** Whether this client has a Connections screen in Settings; web and desktop do, the phone doesn't. */
  readonly connectionsInSettings?: boolean;
}

/** The one line under the toolbar; null when there is nothing to say. */
export function avalonCalendarNotice(
  state: AvalonCalendarState,
  options?: AvalonCalendarNoticeOptions,
): AvalonCalendarNotice | null {
  const connectionsInSettings = options?.connectionsInSettings ?? true;
  switch (state._tag) {
    case "off":
    case "unavailable":
      return null;
    case "loading":
      return notice(AVALON_CALENDAR.loading, { status: true });
    case "failed":
      return notice(AVALON_CALENDAR.loadFailed, { retry: true });
    case "ready":
      break;
  }
  const { sources, more } = state.calendar;
  if (sources.length === 0)
    return notice(calendarNotConnected(connectionsInSettings), { mailboxes: true });
  const withCap = (text: string, options: Partial<AvalonCalendarNotice>) =>
    notice(more ? `${text} ${AVALON_CALENDAR.more}` : text, options);
  const unreached = sources.filter(
    (source) => source.status === "unreachable" || source.status === "busy",
  );
  const [first] = unreached;
  if (first !== undefined) {
    const account = first.account === null ? "" : ` for ${first.account}`;
    const service = SERVICE[first.service];
    const allBusy = unreached.every((source) => source.status === "busy");
    const text = allBusy
      ? unreached.length > 1
        ? `${unreached.length} of your calendars are busy. ${AVALON_RETRY} in a minute.`
        : `${service} is busy${account}. ${AVALON_RETRY} in a minute.`
      : unreached.length > 1
        ? `Couldn't reach ${unreached.length} of your calendars.`
        : `Couldn't reach ${service}${account}.`;
    return withCap(`${text} Your Work dates are all here.`, { retry: true });
  }
  const stuck = sources.find((source) => source.status !== "ok");
  if (stuck !== undefined) {
    const where = stuck.company
      ? connectionsInSettings
        ? "under Settings → Connections"
        : "in Avalon Flow on your computer, under Settings → Connections"
      : "under Your mailboxes";
    return withCap(
      stuck.status === "signed_out"
        ? `Sign in to ${mailboxOf(stuck)} again ${where}.`
        : `${stuck.account ?? capitalised(mailboxOf(stuck))} was connected without calendar access. Connect it again ${where} and allow Calendar.`,
      { mailboxes: !stuck.company },
    );
  }
  return more ? notice(AVALON_CALENDAR.more) : null;
}

/** This device's choice, for one person in one company on one Avalon. */
export const avalonCalendarDeviceKey = (environmentId: string, orgId: string, personId: string) =>
  `${environmentId}:${orgId}:${personId}`;
