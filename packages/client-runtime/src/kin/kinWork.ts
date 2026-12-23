// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import {
  EnvironmentAuthorizationError,
  KinAgentId,
  KinChatError,
  type EnvironmentId,
  type KinOrgId,
  type KinOrgsListResult,
  type KinPerson,
  KinPersonId,
  type KinRecord,
  type KinRecordKey,
  type KinRecordState,
  type KinWorkActor,
  type KinWorkPrincipal,
  kinOwnerLevel,
  kinWhenFormat,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";

import { kinRetiredAgentIds } from "./kinAgentRetire.ts";
import {
  KIN_DAY_MS,
  kinCivilDate,
  kinCivilDay,
  kinCivilDaysBetween,
  kinDaysBetween,
} from "./kinDays.ts";
import type { KinLink } from "./kinHost.ts";
import {
  formatKinTime,
  kinAgentAvatar,
  kinLastUpdated,
  type KinAvatarView,
} from "./kinScreenState.ts";
export const KIN_WORK_NEW = "New task";
export const KIN_WORK_STALE = "Offline. Showing the last update.";
export const KIN_WORK_REFRESH_FAILED = "Avalon Flow isn't answering. Showing the last update.";

/**
 * The line over rows older than the host's: offline only when the link is down; a read that failed
 * on a live link says so and offers a retry; nothing while the first attempt is still under way.
 */
export function kinWorkStaleNotice(
  link: KinLink,
  /** When the rows shown were last read, as the chat's offline line says it; null unknown. */
  readAt: number | null = null,
  formatTime: (date: Date) => string = formatKinTime,
): {
  readonly message: string;
  readonly retry: boolean;
  /** Kin not answering reads warmer than being offline, so the two never look alike. */
  readonly tone: "offline" | "unanswered";
} | null {
  if (link === "connecting") return null;
  if (link !== "offline")
    return {
      message:
        readAt === null
          ? KIN_WORK_REFRESH_FAILED
          : `Avalon Flow isn't answering. ${kinLastUpdated(readAt, formatTime)}`,
      retry: true,
      tone: "unanswered",
    };
  return {
    message: readAt === null ? KIN_WORK_STALE : `Offline. ${kinLastUpdated(readAt, formatTime)}`,
    retry: false,
    tone: "offline",
  };
}
/** How long typing pauses before a search box asks the host. */
export const KIN_TYPING_PAUSE_MS = 250;

// Who is who

/** Names for the people and leads Work mentions, and which person is looking. */
export interface KinWorkNames {
  readonly people: ReadonlyMap<string, string>;
  readonly agents: ReadonlyMap<string, string>;
  /** Agents the host marks retired: named as before, with nothing running. Absent reads as none. */
  readonly retired?: ReadonlySet<string>;
  /** People and agents the viewer may not message: a picker leaves them out. Absent reads as none. */
  readonly apart?: ReadonlySet<string>;
  readonly me: KinPersonId | null;
  /** The company's owner; absent from a host older than kinds, where the reader reads as owner. */
  readonly owner?: KinPersonId | null;
  /** The owner's time zone, where an all-day due date is a calendar day. Null until read. */
  readonly zone: string | null;
  /** The reader's profile zone, where a timed due's day and clock read; absent or null, `zone`. */
  readonly readerZone?: string | null;
}

export function kinWorkNames(input: {
  readonly orgs: KinOrgsListResult | null;
  readonly orgId: KinOrgId;
  readonly people: ReadonlyArray<KinPerson> | null;
  /** The people list's `apart`: who an owner keeps this teammate from messaging. */
  readonly apart?: ReadonlyArray<KinPersonId> | null;
  readonly zone: string | null;
  readonly readerZone?: string | null;
}): KinWorkNames {
  const org = input.orgs?.orgs.find((held) => held.orgId === input.orgId);
  const me = input.orgs?.me.find((held) => held.orgId === input.orgId)?.personId ?? null;
  // The host accepts any agent from someone at owner level, so only a teammate's picker hides them.
  const ownerLevel = kinOwnerLevel(input.people?.find((person) => person.personId === me)?.access);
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
      ...kinRetiredAgentIds(input.orgs, input.orgId),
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

export const kinWorkPrincipalKey = (who: KinWorkPrincipal): string =>
  who._tag === "person" ? `person:${who.personId}` : `agent:${who.agentId}`;

export const kinWorkSamePrincipal = (a: KinWorkPrincipal | null, b: KinWorkPrincipal | null) =>
  a !== null && b !== null && kinWorkPrincipalKey(a) === kinWorkPrincipalKey(b);

/** The names `kinWorkName` reads; a screen holding one map for everyone passes it as both. */
export type KinWhoNames = Pick<KinWorkNames, "people"> &
  Partial<Pick<KinWorkNames, "agents" | "me">>;

/**
 * The one way a screen names who holds or changed something: "You", a person's or agent's
 * display name, or a plain stand-in for one the directory no longer lists. Never an id.
 */
export function kinWorkName(who: KinWorkPrincipal, names: KinWhoNames, you = "You"): string {
  if (who._tag === "agent") return names.agents?.get(who.agentId) ?? "An agent";
  return who.personId === names.me ? you : (names.people.get(who.personId) ?? "A teammate");
}

/** A stored `person:<id>` or `agent:<id>` by `kinWorkName`; null for text that names nobody. */
export function kinWorkNameOfText(text: string, names: KinWhoNames, you = "You"): string | null {
  const shown = /^(person|agent):(.+)$/.exec(text);
  if (shown === null) return null;
  const id = shown[2]!;
  return kinWorkName(
    shown[1] === "agent"
      ? { _tag: "agent", agentId: KinAgentId.make(id) }
      : { _tag: "person", personId: KinPersonId.make(id) },
    names,
    you,
  );
}

/** A name inside a sentence: the stand-ins "An agent" and "A teammate" lose their capital. */
export const kinMidSentence = (name: string) =>
  name === "An agent" || name === "A teammate" ? name.toLowerCase() : name;

export const kinWorkAvatar = (who: KinWorkPrincipal): KinAvatarView =>
  who._tag === "agent"
    ? kinAgentAvatar(who.agentId)
    : { kind: "person", seed: `person:${who.personId}` };

/** A client or project by its handle and its name, as a filter or a form holds it. */
export interface KinWorkRef {
  readonly key: KinRecordKey;
  readonly title: string;
}

export const isKinChatError = Schema.is(KinChatError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** The host said this viewer may not read Work. */
/** A refusal of this device's sign-in (its scopes), not of the person. */
export const isKinAuthorizationError = isAuthorizationError;

export const kinWorkRefused = (error: unknown): boolean =>
  isAuthorizationError(error) || (isKinChatError(error) && error.reason === "not_allowed");

export const kinWorkFailuresOf = (cause: Cause.Cause<unknown>) =>
  cause.reasons.filter(Cause.isFailReason).map((reason) => reason.error);

// Rows

// A calendar day is held as that day's UTC midnight and written in UTC, so no device zone moves it.
const dayFormat = kinWhenFormat("day", { zone: "UTC" });
const dayYearFormat = kinWhenFormat("dateYear", { zone: "UTC" });
const clockFormat = kinWhenFormat("time");
/** "12:16 AM" as the clock reads in `zone`, the company's, else this device's. */
export const kinWorkClock = (date: Date, zone: string | null) => {
  try {
    return zone === null ? clockFormat.format(date) : kinWhenFormat("time", { zone }).format(date);
  } catch {
    return clockFormat.format(date);
  }
};

const civilDayOf = (day: Date) => day.toISOString().slice(0, 10);

/** "today", "tomorrow", "yesterday", "Fri 14 Nov", or "14 Nov 2027" for another year. */
function kinWorkDay(day: Date, today: Date): string {
  const days = kinCivilDaysBetween(today.getTime(), day.getTime());
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return day.getUTCFullYear() === today.getUTCFullYear()
    ? dayFormat.format(day)
    : dayYearFormat.format(day);
}

type DueZones = Pick<KinWorkNames, "zone" | "readerZone">;
// A due day is the company's calendar day for anyone; a due time reads on the reader's own clock.
export const kinWorkDueZone = (allDay: boolean, names: DueZones) =>
  allDay ? names.zone : (names.readerZone ?? names.zone);

export const kinWorkDueText = (
  record: Pick<KinRecord, "dueAt" | "dueAllDay">,
  names: DueZones,
  now: Date,
): string | null => {
  if (record.dueAt === null) return null;
  const due = new Date(record.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const zone = kinWorkDueZone(record.dueAllDay, names);
  const day = kinWorkDay(kinCivilDay(due, zone), kinCivilDay(now, zone));
  return record.dueAllDay ? day : `${day}, ${kinWorkClock(due, zone)}`;
};

/** Days from today to the due day (0 today, negative past), counted as `kinWorkDueText` says it. */
export const kinWorkDueDays = (
  record: Pick<KinRecord, "dueAt" | "dueAllDay">,
  names: DueZones,
  now: Date,
): number | null => {
  if (record.dueAt === null) return null;
  const due = new Date(record.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const zone = kinWorkDueZone(record.dueAllDay, names);
  return kinDaysBetween(now, due, zone);
};

export const kinWorkClosed = (state: KinRecordState) => state === "done" || state === "dropped";

/** Where the task is read from, to say which threads this device can open. */
export interface KinWorkPlace {
  /** The environment hosting Kin. */
  readonly environmentId: EnvironmentId;
  readonly isKnownEnvironment: (environmentId: EnvironmentId) => boolean;
}

export const KIN_WORK_PRIVATE = "Private";

export const kinWorkActorName = (actor: KinWorkActor, names: KinWorkNames) =>
  actor._tag === "system" ? "Avalon Flow" : kinWorkName(actor, names);

/** An all-day date as `YYYY-MM-DD` where the owner is; null with no date or a timed one. */
export function kinWorkAllDay(
  at: string | null,
  allDay: boolean,
  names: Pick<KinWorkNames, "zone">,
) {
  const date = at === null ? null : new Date(at);
  return date === null || !allDay || Number.isNaN(date.getTime())
    ? null
    : civilDayOf(kinCivilDay(date, names.zone));
}

// Giving a task to someone

export interface KinWorkAssignee {
  readonly key: string;
  readonly principal: KinWorkPrincipal;
  readonly name: string;
  readonly avatar: KinAvatarView;
  /** It is theirs already. */
  readonly current: boolean;
  /** Re-invited and hasn't opened the new link: shown, not offered. */
  readonly invited?: true;
}

export const KIN_WORK_ASSIGN = {
  title: "Give this to",
  leads: "Agents",
  leadsHint:
    "Given to an agent, it starts right away and works with your access. Its progress shows here.",
  people: "People",
  /** A re-invited teammate who hasn't opened the new link yet. */
  invited: "Invited, hasn't joined yet",
};

export const KIN_WORK_NEW_COPY = {
  title: KIN_WORK_NEW,
  titleLabel: "What needs doing",
  ownerLabel: "Give it to",
  dueLabel: "Due",
  noDue: "No date",
  notesLabel: "Notes",
  notesPlaceholder: "Anything they need to know. Long briefs are better said in chat.",
  submit: "Add task",
  clientLabel: "Client",
  projectLabel: "Project",
  none: "None",
  sideLabel: "Who owes it",
  sideOurs: "We owe it",
  sideTheirs: "They owe it",
  /** Neither side: a plain task about the client, not something owed. */
  sideNone: "Nobody, it's a task",
  dealLabel: "Deal",
  fromLabel: "Where it was promised",
  fromPlaceholder: "At the site visit",
  noMatch: "Nothing by that name.",
  /** A task moved to another project keeps a client that is neither project's. */
  clientStays: (name: string) => `Client stays ${name}`,
  /** A task given another client left its project, which is a different client's. */
  projectLeft: (key: string) => `No longer on ${key}: that project is another client's`,
};

const pad = (value: number) => String(value).padStart(2, "0");
/** A local calendar day as the host takes it for an all-day date. */
export const kinWorkDayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** A picked day read back for display: "Fri 14 Nov", counted from today in `zone`, the company's. */
export function kinWorkDueLabel(day: string, now: Date, zone: string | null = null): string {
  const [year, month, date] = day.split("-").map((part) => Number.parseInt(part, 10));
  const label = kinWorkDay(
    kinCivilDate(year ?? 1970, month ?? 1, date ?? 1),
    kinCivilDay(now, zone),
  );
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The days people actually pick, for a phone where a calendar is a lot of taps; today is `zone`'s. */
export function kinWorkDueChoices(
  now: Date,
  zone: string | null = null,
): ReadonlyArray<{ readonly label: string; readonly day: string }> {
  const today = kinCivilDay(now, zone);
  const at = (days: number) => civilDayOf(new Date(today.getTime() + days * KIN_DAY_MS));
  const weekday = today.getUTCDay();
  const toFriday = 5 - weekday;
  const toMonday = ((8 - weekday) % 7) + (weekday === 1 ? 7 : 0);
  return [
    { label: "Today", day: at(0) },
    { label: "Tomorrow", day: at(1) },
    ...(toFriday > 1 ? [{ label: "Friday", day: at(toFriday) }] : []),
    ...(toMonday > 1 ? [{ label: "Next Monday", day: at(toMonday) }] : []),
    { label: "In two weeks", day: at(14) },
  ];
}
