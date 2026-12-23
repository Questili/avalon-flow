// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import {
  EnvironmentAuthorizationError,
  KinAgentId,
  KinChatError,
  type EnvironmentId,
  type KinChatId,
  type KinOrgId,
  type KinOrgsListResult,
  type KinPerson,
  KinPersonId,
  type KinRecord,
  type KinRecordCan,
  type KinRepeatRule,
  type KinRecordKey,
  type KinRecordSide,
  type KinRecordState,
  type KinTaskDiscussion,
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

/** A task's steps as its page shows them, with what this reader may do to them. */
export interface KinWorkStepsView {
  /** "2 of 4"; null with no steps yet. */
  readonly count: string | null;
  readonly items: ReadonlyArray<{
    readonly index: number;
    readonly title: string;
    readonly done: boolean;
    /** What a tap on its box does, read out. */
    readonly label: string;
  }>;
  /** The reader may tick, add and remove steps: whoever may change the task (`can.edit`). */
  readonly editable: boolean;
  /** Every step ticked while the task is still open: `KIN_WORK_STEPS.allDone`. */
  readonly allDone: string | null;
}

export interface KinWorkRowView {
  readonly key: KinRecordKey;
  readonly title: string;
  /** Where it stands from the reader's seat, for its mark: open when it waits on them. */
  readonly state: KinRecordState;
  /** "In progress", "Waiting on Priya", "Done". */
  readonly status: string;
  readonly owner: string;
  readonly ownerAvatar: KinAvatarView;
  /** "Due Fri 14 Nov"; null with no date or once it is closed. */
  readonly due: string | null;
  readonly late: boolean;
  /** A lead picked it up on its own, nobody has confirmed it, and this reader may. */
  readonly suggested: boolean;
  /**
   * What one tap on the row's mark does, where a tap changes nothing but the task: finish one a
   * person has, or reopen one. A lead's task is finished from the task itself, which says the
   * lead is told to stop.
   */
  readonly tick: "done" | "reopen" | null;
  /** A lead has something running on it right now. */
  readonly working: boolean;
  /** Its holder is a retired agent: the name still shows, with a quiet mark. */
  readonly ownerRetired: boolean;
  /** The client it is for, or its project with no client; null in a list of only theirs. */
  readonly about: string | null;
  /** Who has it, as the row always shows it: "Priya", "You", "Tech lead (retired)". */
  readonly holder: string;
  /** The rest after who has it: "Due Fri 14 Nov · In progress · Acme". */
  readonly detail: string;
  /** `holder` and `detail` on one line: "Priya · Due Fri 14 Nov · In progress · Acme". */
  readonly line: string;
  readonly accessibilityLabel: string;
  /** The mark beside the row: "Late" or "Handed back" anywhere, and on your own tasks "Due today" or "Stuck". */
  readonly mark: KinWorkMark | null;
  /** The mark's words: "Late", "Handed back by Zoya". */
  readonly markText: string | null;
  /** "2 of 4" of its steps ticked; null with none. */
  readonly steps: string | null;
  /** Someone marked it urgent: its flag. */
  readonly urgent: boolean;
  /** Its chat, where the list's read carries one: the row's unread line reads it. */
  readonly discussion?: KinTaskDiscussion | undefined;
}

/** Why one of your own tasks leads "On me": shown on the task, not as a second list. */
export type KinWorkMark = "late" | "today" | "stuck" | "handed_back";

export const kinWorkClosed = (state: KinRecordState) => state === "done" || state === "dropped";

// One task

export interface KinWorkLinkView {
  readonly key: string;
  readonly kind: "pull_request" | "worker" | "message" | "task" | "note" | "link";
  readonly label: string;
  readonly detail: string | null;
  /**
   * What a tap opens: a web page, the chat it came from, or another task. Null when it only names
   * something.
   */
  readonly open:
    | { readonly type: "url"; readonly href: string }
    | { readonly type: "chat"; readonly chatId: KinChatId }
    | { readonly type: "task"; readonly key: KinRecordKey }
    | null;
  /** The thread a lead's work ran in, where this device can open it the way a task card does. */
  readonly thread: { readonly environmentId: EnvironmentId; readonly threadId: string } | null;
  /** A web link this viewer may take off: the address `kin.work.linkRemove` takes. */
  readonly removeUrl?: string;
}

/** Where the task is read from, to say which threads this device can open. */
export interface KinWorkPlace {
  /** The environment hosting Kin. */
  readonly environmentId: EnvironmentId;
  readonly isKnownEnvironment: (environmentId: EnvironmentId) => boolean;
}

export interface KinWorkHistoryLine {
  readonly key: string;
  /** "9:41" today, "7 Nov" otherwise. */
  readonly when: string;
  readonly text: string;
}

export interface KinWorkItemView {
  readonly key: KinRecordKey;
  readonly rev: number;
  /** "W-12", or "W-12 · Issue". */
  readonly heading: string;
  readonly title: string;
  readonly state: KinRecordState;
  readonly status: string;
  readonly late: boolean;
  readonly owner: {
    readonly principal: KinWorkPrincipal;
    readonly name: string;
    readonly avatar: KinAvatarView;
    readonly lead: boolean;
    /** A retired agent has it: said quietly beside the name. */
    readonly retired: boolean;
  };
  /** "Fri 14 Nov"; null with no date. */
  readonly due: string | null;
  /** "Tech lead gave this to you · Nov 7". */
  readonly given: string | null;
  /** The one line on why its holder was picked. */
  readonly reason: string | null;
  /** Whoever gave it to you, when you can give it back to them; null otherwise. */
  readonly handBackTo: string | null;
  /** Things worth a line of their own: unconfirmed, private, owed by the other side. */
  readonly remarks: ReadonlyArray<string>;
  readonly notes: string | null;
  readonly links: ReadonlyArray<KinWorkLinkView>;
  readonly history: ReadonlyArray<KinWorkHistoryLine>;
  /** Shown under the history when the host cut it short. */
  readonly historyNote: string | null;
  /** Null once the task is done or dropped: there is nothing left to hand on. */
  readonly assignLabel: string | null;
  /** The host takes changes to this task. False on an older host, which only reads and assigns. */
  readonly editable: boolean;
  readonly closed: boolean;
  /** "Tech lead suggested this task."; null once someone has kept it. */
  readonly suggestion: string | null;
  /** Someone else has it and it is open, so the owner can take it back. */
  readonly takeBack: boolean;
  /** What changing it does to the lead that has it, said beside the buttons that do it. */
  readonly leadNote: string | null;
  /** Its all-day due date as `YYYY-MM-DD`; null with no date or a timed one. */
  readonly dueDay: string | null;
  readonly waitingOn: KinWorkPrincipal | null;
  /** The client or vendor it is for, and its project; null with none. */
  readonly party: KinWorkRef | null;
  readonly project: KinWorkRef | null;
  /** A task's milestone; null with none. */
  readonly milestone: KinWorkRef | null;
  readonly milestoneSummary: string | null;
  /** A milestone's tasks, open first; null on a task. */
  readonly tasks: ReadonlyArray<KinWorkRowView> | null;
  /** Who has to do it. Only worth showing with a client. */
  readonly side: KinRecordSide;
  /** Whether it is kept to the owner, and whether that is its own label to change. */
  readonly privacy: KinWorkPrivacy;
  /** The owner shared it with the team. */
  readonly shared: boolean;
  /** Who marked it private, while it is; null when unknown. */
  readonly markedBy: KinPersonId | null;
  /** What the host lets this reader do to it: a control shows only when it is here. */
  readonly can: KinRecordCan;
  /** How it comes back once closed, as a rule and in words; null when it doesn't. */
  readonly repeat: { readonly rule: KinRepeatRule; readonly text: string } | null;
  /** Its checklist (`kinWorkSteps`); null where it has none to show or add. */
  readonly steps: KinWorkStepsView | null;
  /** Someone marked it urgent. */
  readonly urgent: boolean;
}

/** How private something is, and what to say about it beside the label. */
export interface KinWorkPrivacy {
  readonly private: boolean;
  /** Its client or project makes it private, so its own label changes nothing. */
  readonly inherited: boolean;
  readonly note: string;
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
