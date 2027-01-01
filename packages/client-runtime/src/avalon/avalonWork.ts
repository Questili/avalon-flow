// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonOrgsListResult,
  type AvalonPerson,
  AvalonPersonId,
  avalonOwnerLevel,
} from "@t3tools/contracts/avalonChat";
import { avalonWhenFormat, avalonWhenParts, formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import type {
  AvalonRecord,
  AvalonRecordKey,
  AvalonWorkActor,
  AvalonWorkPrincipal,
} from "@t3tools/contracts/avalonWork";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { avalonRetiredAgentIds } from "./avalonAgentRetire.ts";
import { avalonLastUpdated, avalonOfflineLine } from "./avalonAnswers.ts";
import {
  AVALON_DAY_MS,
  avalonCivilDate,
  avalonCivilDay,
  avalonCivilDaysBetween,
  avalonDaysBetween,
  avalonNextWeekStart,
  type AvalonClosedDays,
} from "./avalonDays.ts";
import { avalonDeviceOffline } from "./avalonDeviceNetwork.ts";
import type { AvalonLink } from "./avalonHost.ts";
import { avalonLateness, type AvalonLateness } from "./engine/late.ts";
import { formatAvalonTime, avalonAgentAvatar, type AvalonAvatarView } from "./avalonScreenState.ts";
const AVALON_WORK_NEW = "New task";

/**
 * The line over rows older than the host's: offline only when the link is down; a read that failed
 * on a live link says so and offers a retry; nothing while the first attempt is still under way.
 */
export function avalonWorkStaleNotice(
  link: AvalonLink,
  /** When the rows shown were last read, as the chat's offline line says it; null unknown. */
  readAt: number | null = null,
  formatTime: (date: Date) => string = formatAvalonTime,
  /** This device's own network is down (`useAvalonDeviceOffline`). */
  deviceOffline = avalonDeviceOffline(),
  resolve: M = mSource,
): {
  readonly message: string;
  readonly retry: boolean;
  /** Avalon not answering reads warmer than being offline, so the two never look alike. */
  readonly tone: "offline" | "unanswered";
} | null {
  if (link === "connecting") return null;
  const time = readAt === null ? null : formatTime(new Date(readAt));
  if (link !== "offline")
    return {
      message: `${resolve(msg("Avalon Flow isn't answering."))} ${avalonLastUpdated(time, resolve)}`,
      retry: true,
      tone: "unanswered",
    };
  return {
    message: avalonOfflineLine({ deviceOffline, time, reconnect: "none" }, resolve),
    retry: false,
    tone: "offline",
  };
}
/** How long typing pauses before a search box asks the host. */
export const AVALON_TYPING_PAUSE_MS = 250;

// Who is who

/** Names for the people and leads Work mentions, and which person is looking. */
export interface AvalonWorkNames {
  readonly people: ReadonlyMap<string, string>;
  readonly agents: ReadonlyMap<string, string>;
  /** Agents the host marks retired: named as before, with nothing running. Absent reads as none. */
  readonly retired?: ReadonlySet<string>;
  /** People and agents the viewer may not message: a picker leaves them out. Absent reads as none. */
  readonly apart?: ReadonlySet<string>;
  readonly me: AvalonPersonId | null;
  /** The company's owner; absent from a host older than kinds, where the reader reads as owner. */
  readonly owner?: AvalonPersonId | null;
  /** The owner's time zone, where an all-day due date is a calendar day. Null until read. */
  readonly zone: string | null;
  /** The reader's profile zone, where a timed due's day and clock read; absent or null, `zone`. */
  readonly readerZone?: string | null;
}

export function avalonWorkNames(input: {
  readonly orgs: AvalonOrgsListResult | null;
  readonly orgId: AvalonOrgId;
  readonly people: ReadonlyArray<AvalonPerson> | null;
  /** The people list's `apart`: who an owner keeps this teammate from messaging. */
  readonly apart?: ReadonlyArray<AvalonPersonId> | null;
  readonly zone: string | null;
  readonly readerZone?: string | null;
}): AvalonWorkNames {
  const org = input.orgs?.orgs.find((held) => held.orgId === input.orgId);
  const me = input.orgs?.me.find((held) => held.orgId === input.orgId)?.personId ?? null;
  // The host accepts any agent from someone at owner level, so only a teammate's picker hides them.
  const ownerLevel = avalonOwnerLevel(
    input.people?.find((person) => person.personId === me)?.access,
  );
  return {
    people: new Map((input.people ?? []).map((person) => [person.personId, person.displayName])),
    // Every agent by name, the ones this person may not message too: who holds a task is no secret.
    agents: new Map(
      [...(org?.agents ?? []), ...(org?.otherAgents ?? [])].map((agent) => [
        agent.agentId,
        agent.displayName,
      ]),
    ),
    retired: new Set([
      ...avalonRetiredAgentIds(input.orgs, input.orgId),
      ...(org?.otherAgents ?? []).flatMap((agent) => (agent.retired ? [agent.agentId] : [])),
    ]),
    apart: new Set<string>([
      ...(input.apart ?? []),
      ...(ownerLevel ? [] : (org?.otherAgents ?? []).map((agent) => agent.agentId)),
    ]),
    me,
    owner: input.people?.find((person) => person.access === "owner")?.personId ?? null,
    zone: input.zone,
    readerZone: input.readerZone ?? null,
  };
}

export const avalonWorkPrincipalKey = (who: AvalonWorkPrincipal): string =>
  who._tag === "person" ? `person:${who.personId}` : `agent:${who.agentId}`;

export const avalonWorkSamePrincipal = (
  a: AvalonWorkPrincipal | null,
  b: AvalonWorkPrincipal | null,
) => a !== null && b !== null && avalonWorkPrincipalKey(a) === avalonWorkPrincipalKey(b);

/** The names `avalonWorkName` reads; a screen holding one map for everyone passes it as both. */
export type AvalonWhoNames = Pick<AvalonWorkNames, "people"> &
  Partial<Pick<AvalonWorkNames, "agents" | "me">>;

/**
 * The one way a screen names who holds or changed something: "You", a person's or agent's
 * display name, or a plain stand-in for one the directory no longer lists. Never an id.
 */
export function avalonWorkName(
  who: AvalonWorkPrincipal,
  names: AvalonWhoNames,
  you = "You",
): string {
  if (who._tag === "agent") return names.agents?.get(who.agentId) ?? "An agent";
  return who.personId === names.me ? you : (names.people.get(who.personId) ?? "A teammate");
}

/** A stored `person:<id>` or `agent:<id>` by `avalonWorkName`; null for text that names nobody. */
export function avalonWorkNameOfText(
  text: string,
  names: AvalonWhoNames,
  you = "You",
): string | null {
  const shown = /^(person|agent):(.+)$/.exec(text);
  if (shown === null) return null;
  const id = shown[2]!;
  return avalonWorkName(
    shown[1] === "agent"
      ? { _tag: "agent", agentId: AvalonAgentId.make(id) }
      : { _tag: "person", personId: AvalonPersonId.make(id) },
    names,
    you,
  );
}

/** A name inside a sentence: the stand-ins "An agent" and "A teammate" lose their capital. */
export const avalonMidSentence = (name: string) =>
  name === "An agent" || name === "A teammate" ? name.toLowerCase() : name;

export const avalonWorkAvatar = (who: AvalonWorkPrincipal): AvalonAvatarView =>
  who._tag === "agent"
    ? avalonAgentAvatar(who.agentId)
    : { kind: "person", seed: `person:${who.personId}` };

/** A client or project by its handle and its name, as a filter or a form holds it. */
export interface AvalonWorkRef {
  readonly key: AvalonRecordKey;
  readonly title: string;
}

export const isAvalonChatError = Schema.is(AvalonChatError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** The host said this viewer may not read Work. */
/** A refusal of this device's sign-in (its scopes), not of the person. */
export const isAvalonAuthorizationError = isAuthorizationError;

export const avalonWorkRefused = (error: unknown): boolean =>
  isAuthorizationError(error) || (isAvalonChatError(error) && error.reason === "not_allowed");

export const avalonWorkFailuresOf = (cause: Cause.Cause<unknown>) =>
  cause.reasons.filter(Cause.isFailReason).map((reason) => reason.error);

// Rows

// A calendar day is held as that day's UTC midnight and written in UTC, so no device zone moves it.
const dayFormat = avalonWhenFormat("day", { zone: "UTC" });
const dayYearFormat = avalonWhenFormat("dateYear", { zone: "UTC" });
const clockFormat = avalonWhenFormat("time");
/** "12:16 AM" as the clock reads in `zone`, the company's, else this device's. */
const avalonWorkClock = (date: Date, zone: string | null) => {
  try {
    return zone === null
      ? clockFormat.format(date)
      : avalonWhenFormat("time", { zone }).format(date);
  } catch {
    return clockFormat.format(date);
  }
};

const civilDayOf = (day: Date) => day.toISOString().slice(0, 10);

/** "today", "tomorrow", "yesterday", "Fri 14 Nov", or "14 Nov 2027" for another year. */
function avalonWorkDay(day: Date, today: Date): string {
  const days = avalonCivilDaysBetween(today.getTime(), day.getTime());
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return day.getUTCFullYear() === today.getUTCFullYear()
    ? dayFormat.format(day)
    : dayYearFormat.format(day);
}

type DueZones = Pick<AvalonWorkNames, "zone" | "readerZone">;
// A due day is the company's calendar day for anyone; a due time reads on the reader's own clock.
export const avalonWorkDueZone = (allDay: boolean, names: DueZones) =>
  allDay ? names.zone : (names.readerZone ?? names.zone);

export const avalonWorkDueText = (
  record: Pick<AvalonRecord, "dueAt" | "dueAllDay">,
  names: DueZones,
  now: Date,
): string | null => {
  if (record.dueAt === null) return null;
  const due = new Date(record.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const zone = avalonWorkDueZone(record.dueAllDay, names);
  const day = avalonWorkDay(avalonCivilDay(due, zone), avalonCivilDay(now, zone));
  return record.dueAllDay ? day : `${day}, ${avalonWorkClock(due, zone)}`;
};

/** Days from today to the due day (0 today, negative past), counted as `avalonWorkDueText` says it. */
export const avalonWorkDueDays = (
  record: Pick<AvalonRecord, "dueAt" | "dueAllDay">,
  names: DueZones,
  now: Date,
): number | null => {
  if (record.dueAt === null) return null;
  const due = new Date(record.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const zone = avalonWorkDueZone(record.dueAllDay, names);
  return avalonDaysBetween(now, due, zone);
};

/**
 * How late a record is, in the words its own row has: counted on the company's calendar also for a
 * time, which is late once it passed. Null while it isn't.
 */
export function avalonWorkLateness(
  record: Pick<AvalonRecord, "dueAt" | "dueAllDay"> & { readonly late: boolean },
  names: DueZones,
  now: Date,
  m?: M,
): AvalonLateness | null {
  const at = record.dueAt === null ? Number.NaN : Date.parse(record.dueAt);
  if (Number.isNaN(at) || (!record.dueAllDay && !record.late && at > now.getTime())) return null;
  const zone = names.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { isoDay, hour, minute } = avalonWhenParts(at, zone);
  const time = `T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return avalonLateness(record.dueAllDay ? isoDay : `${isoDay}${time}`, {
    now: now.getTime(),
    zone,
    ...(names.readerZone == null ? {} : { readerZone: names.readerZone }),
    ...(m === undefined ? {} : { m }),
  });
}

/** Where the task is read from, to say which threads this device can open. */
export interface AvalonWorkPlace {
  /** The environment hosting Avalon. */
  readonly environmentId: EnvironmentId;
  readonly isKnownEnvironment: (environmentId: EnvironmentId) => boolean;
}

export const AVALON_WORK_PRIVATE = "Private";

export const avalonWorkActorName = (actor: AvalonWorkActor, names: AvalonWorkNames) =>
  actor._tag === "system" ? "Avalon Flow" : avalonWorkName(actor, names);

/** An all-day date as `YYYY-MM-DD` where the owner is; null with no date or a timed one. */
export function avalonWorkAllDay(
  at: string | null,
  allDay: boolean,
  names: Pick<AvalonWorkNames, "zone">,
) {
  const date = at === null ? null : new Date(at);
  return date === null || !allDay || Number.isNaN(date.getTime())
    ? null
    : civilDayOf(avalonCivilDay(date, names.zone));
}

// Giving a task to someone

export interface AvalonWorkAssignee {
  readonly key: string;
  readonly principal: AvalonWorkPrincipal;
  readonly name: string;
  readonly avatar: AvalonAvatarView;
  /** It is theirs already. */
  readonly current: boolean;
  /** Re-invited and hasn't opened the new link: shown, not offered. */
  readonly invited?: true;
}

export const AVALON_WORK_ASSIGN = {
  title: "Give this to",
  leads: "Agents",
  people: "People",
  /** A re-invited teammate who hasn't opened the new link yet. */
  invited: "Invited, hasn't joined yet",
};

export const AVALON_WORK_NEW_COPY = {
  title: AVALON_WORK_NEW,
  titleLabel: "What needs doing",
  dueLabel: "Due",
  noDue: "No date",
  submit: "Add task",
  clientLabel: "Client",
  projectLabel: "Project",
  none: "None",
  fromLabel: "Where it was promised",
  fromPlaceholder: "At the site visit",
  noMatch: "Nothing by that name.",
};

const pad = (value: number) => String(value).padStart(2, "0");
/** A local calendar day as the host takes it for an all-day date. */
export const avalonWorkDayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** A picked day read back for display: "Fri 14 Nov", counted from today in `zone`, the company's. */
export function avalonWorkDueLabel(day: string, now: Date, zone: string | null = null): string {
  const [year, month, date] = day.split("-").map((part) => Number.parseInt(part, 10));
  const label = avalonWorkDay(
    avalonCivilDate(year ?? 1970, month ?? 1, date ?? 1),
    avalonCivilDay(now, zone),
  );
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The days people actually pick, for a phone where a calendar is a lot of taps; today is `zone`'s. */
export function avalonWorkDueChoices(
  now: Date,
  zone: string | null = null,
  /** When the company is closed: its next week starts on the first day it works. */
  closed: AvalonClosedDays = {},
): ReadonlyArray<{ readonly label: string; readonly day: string }> {
  const today = avalonCivilDay(now, zone);
  const at = (days: number) => civilDayOf(new Date(today.getTime() + days * AVALON_DAY_MS));
  const weekday = today.getUTCDay();
  const toFriday = 5 - weekday;
  const start = avalonNextWeekStart(at(0), closed);
  const starts = formatAvalonWhen(Date.parse(`${start}T12:00:00Z`), "weekday", { zone: "UTC" });
  return [
    { label: "Today", day: at(0) },
    { label: "Tomorrow", day: at(1) },
    ...(toFriday > 1 && at(toFriday) !== start ? [{ label: "Friday", day: at(toFriday) }] : []),
    ...(start === at(1) ? [] : [{ label: `Next ${starts}`, day: start }]),
    { label: "In two weeks", day: at(14) },
  ];
}
