// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import {
  AVALON_TASK_STATE_WORDS,
  EnvironmentAuthorizationError,
  AvalonAgentId,
  AvalonChatError,
  type EnvironmentId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonOrgsListResult,
  type AvalonPerson,
  AvalonPersonId,
  type AvalonRecord,
  type AvalonRecordChange,
  type AvalonRecordCan,
  type AvalonRepeatRule,
  type AvalonRecordDetail,
  type AvalonRecordKey,
  type AvalonRecordLink,
  type AvalonRecordSide,
  type AvalonRecordState,
  type AvalonTaskDiscussion,
  type AvalonWorkActor,
  type AvalonWorkAssignInput,
  type AvalonWorkCreateInput,
  type AvalonWorkListInput,
  type AvalonWorkPrincipal,
  type AvalonWorkStep,
  type AvalonWorkStepCount,
  type AvalonWorkSummary,
  AVALON_LEFT_FIELD,
  AVALON_WORK_STEP_MAX,
  AVALON_WORK_STEPS_MAX,
  AVALON_DISMISSED_FIELD,
  AVALON_TAKEN_DEFAULT_FIELD,
  avalonOwnerLevel,
  avalonWhenFormat,
} from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { AVALON_CHECK_CONNECTION, avalonFailureText } from "./avalonAnswers.ts";
import type { AvalonPermission } from "./avalonAccess.ts";
import { avalonRetiredAgentIds } from "./avalonAgentRetire.ts";
import {
  AVALON_DAY_MS,
  avalonCivilDate,
  avalonCivilDay,
  avalonCivilDaysBetween,
  avalonDaysBetween,
} from "./avalonDays.ts";
import type { AvalonLink } from "./avalonHost.ts";
import { AVALON_SCOPE_ALL, avalonScopeNote, type AvalonViewerScope } from "./avalonViewerScope.ts";
import { avalonLinkToOpen } from "./avalonChatFeed.ts";
import { avalonLinkLabel } from "./avalonLinks.ts";
import type { AvalonDestination } from "./avalonNavigation.ts";
import {
  formatAvalonTime,
  avalonAgentAvatar,
  avalonLastUpdated,
  type AvalonAvatarView,
} from "./avalonScreenState.ts";
import { avalonPickablePeople } from "./avalonTeam.ts";
import type { AvalonWorkLive } from "./avalonWorkStream.ts";

export const AVALON_WORK_TITLE = "Tasks";
export const AVALON_WORK_NEW = "New task";
export const AVALON_WORK_SEARCH_PLACEHOLDER = "Search tasks";
export const AVALON_WORK_LOAD_FAILED = "Couldn't load tasks";
export const AVALON_WORK_STALE = "Offline. Showing the last update.";
export const AVALON_WORK_REFRESH_FAILED = "Avalon Flow isn't answering. Showing the last update.";
/** The way back from an entry that isn't there, to the place it lives. */
export const avalonWorkBackTo = (place: string) => `Back to ${place}`;

/**
 * The line over rows older than the host's: offline only when the link is down; a read that failed
 * on a live link says so and offers a retry; nothing while the first attempt is still under way.
 */
export function avalonWorkStaleNotice(
  link: AvalonLink,
  /** When the rows shown were last read, as the chat's offline line says it; null unknown. */
  readAt: number | null = null,
  formatTime: (date: Date) => string = formatAvalonTime,
): {
  readonly message: string;
  readonly retry: boolean;
  /** Avalon not answering reads warmer than being offline, so the two never look alike. */
  readonly tone: "offline" | "unanswered";
} | null {
  if (link === "connecting") return null;
  if (link !== "offline")
    return {
      message:
        readAt === null
          ? AVALON_WORK_REFRESH_FAILED
          : `Avalon Flow isn't answering. ${avalonLastUpdated(readAt, formatTime)}`,
      retry: true,
      tone: "unanswered",
    };
  return {
    message:
      readAt === null ? AVALON_WORK_STALE : `Offline. ${avalonLastUpdated(readAt, formatTime)}`,
    retry: false,
    tone: "offline",
  };
}
/** Avalon's work pages, each reached from the sidebar. */
export type AvalonWorkPageName = "tasks" | "money" | "clients" | "files" | "lists";

const PLACE_NOUN: Record<AvalonWorkPageName, { readonly name: string; readonly plural: boolean }> =
  {
    tasks: { name: "Tasks", plural: true },
    money: { name: "Money", plural: false },
    clients: { name: "Clients", plural: true },
    files: { name: "Files", plural: true },
    lists: { name: "Lists", plural: true },
  };

/** Clients refused a teammate: their switch is off, the same words as on a client's page. */
const AVALON_CLIENTS_OFF = {
  title: "Clients isn't on for you",
  detail: "An owner decides who sees Clients.",
};

/** The refusal on a work page, naming that page. Money's is `AVALON_MONEY.onlyOwner`. */
export const avalonWorkOnlyOwner = (place: Exclude<AvalonWorkPageName, "money">) => {
  if (place === "clients") return AVALON_CLIENTS_OFF;
  const { name, plural } = PLACE_NOUN[place];
  return {
    title: "Only owners can open this",
    detail: `${name} ${plural ? "are" : "is"} shown to the person who runs this workspace for now.`,
  };
};

/** A work page with nothing held, once a connection failed or was lost, naming that page. */
export const avalonWorkOffline = (place: AvalonWorkPageName) => {
  const { name, plural } = PLACE_NOUN[place];
  return {
    title: "You're offline",
    detail: `${name} ${plural ? "come" : "comes"} back when the connection does.`,
  };
};
const AVALON_KEY_PREFIX = /^([A-Z][A-Z0-9]*)-\d+$/;

export interface AvalonWorkEntryKind {
  /** Singular noun as read in a sentence: "task", "invoice", "client", "Bank transaction", "entry". */
  readonly noun: string;
  /** Heading / bar title: "Task", "Invoice", "Client", "Bank transaction", "Entry". */
  readonly title: string;
  /** The web sidebar's and the phone dock's place that shows entries of this kind. */
  readonly place: "Tasks" | "Money" | "Clients" | "Files" | "Lists";
}

// Lists shows every list Money doesn't (`avalonPlaceLists`), so an entry of a list people made is there.
const AVALON_ENTRY_FALLBACK_KIND: AvalonWorkEntryKind = {
  noun: "entry",
  title: "Entry",
  place: "Lists",
};

const AVALON_ENTRY_KINDS: Readonly<Record<string, AvalonWorkEntryKind>> = {
  W: { noun: "task", title: "Task", place: "Tasks" },
  INV: { noun: "invoice", title: "Invoice", place: "Money" },
  EXP: { noun: "expense", title: "Expense", place: "Money" },
  RCT: { noun: "receipt", title: "Receipt", place: "Money" },
  QT: { noun: "quote", title: "Quote", place: "Money" },
  CN: { noun: "credit note", title: "Credit note", place: "Lists" },
  BNK: { noun: "Bank transaction", title: "Bank transaction", place: "Lists" },
  BTX: { noun: "Bank transaction", title: "Bank transaction", place: "Lists" },
  BANK: { noun: "Bank transaction", title: "Bank transaction", place: "Lists" },
  BKTX: { noun: "Bank transaction", title: "Bank transaction", place: "Lists" },
  BK9: { noun: "Bank transaction", title: "Bank transaction", place: "Lists" },
  DT: { noun: "date", title: "Date", place: "Money" },
  G: { noun: "goal", title: "Goal", place: "Money" },
  C: { noun: "client", title: "Client", place: "Clients" },
  CT: { noun: "contact", title: "Contact", place: "Clients" },
  P: { noun: "project", title: "Project", place: "Clients" },
  M: { noun: "milestone", title: "Milestone", place: "Clients" },
  DL: { noun: "deal", title: "Deal", place: "Clients" },
  D: { noun: "doc", title: "Doc", place: "Files" },
};

/** What kind of entry a link key names from its prefix, else a plain entry. */
export function avalonWorkEntryKind(key: string | null | undefined): AvalonWorkEntryKind {
  if (key == null) return AVALON_ENTRY_FALLBACK_KIND;
  const match = AVALON_KEY_PREFIX.exec(key);
  if (match === null) return AVALON_ENTRY_FALLBACK_KIND;
  return AVALON_ENTRY_KINDS[match[1]!] ?? AVALON_ENTRY_FALLBACK_KIND;
}

/** One plain line for a missing, malformed, or unshared link; never says which of those it is. */
export const AVALON_UNAVAILABLE_LINK = {
  doc: "This doc doesn't exist or isn't shared with you.",
  task: "This task doesn't exist or isn't shared with you.",
  /** A key opened in Money, Clients or Lists: a bill, an invoice or any list's entry. */
  entry: "This entry doesn't exist or isn't shared with you.",
  client: "This client doesn't exist or isn't shared with you.",
  project: "This project doesn't exist or isn't shared with you.",
} as const;

/** Shared missing/unshared sentence for a Work entry link, naming its kind when the key says it. */
export function avalonUnavailableEntryLine(key: string | null | undefined): string {
  return `This ${avalonWorkEntryKind(key).noun} doesn't exist or isn't shared with you.`;
}

const AVALON_PLACE_DESTINATION: Readonly<Record<AvalonWorkEntryKind["place"], AvalonDestination>> =
  {
    Tasks: "tasks",
    Money: "money",
    Clients: "clients",
    Files: "files",
    // Lists has no place in the dock; whoever reads Tasks opens it.
    Lists: "tasks",
  };

/** A missing-link screen's kind when the link carries no valid record key. */
export type AvalonMissingLinkKind =
  | "task"
  | "client"
  | "contact"
  | "project"
  | "milestone"
  | "doc"
  | "date"
  | "entry";

const AVALON_MISSING_LINK_KINDS: Readonly<Record<AvalonMissingLinkKind, AvalonWorkEntryKind>> = {
  task: AVALON_ENTRY_KINDS.W!,
  client: AVALON_ENTRY_KINDS.C!,
  contact: AVALON_ENTRY_KINDS.CT!,
  project: AVALON_ENTRY_KINDS.P!,
  milestone: AVALON_ENTRY_KINDS.M!,
  doc: AVALON_ENTRY_KINDS.D!,
  date: AVALON_ENTRY_KINDS.DT!,
  entry: AVALON_ENTRY_FALLBACK_KIND,
};

function avalonPlaceDetail(kind: AvalonWorkEntryKind): string {
  return `Open ${kind.place} to see ${kind.noun === "client" || kind.noun === "contact" ? "who" : "what"} there is now.`;
}

function avalonWorkPlaceDetail(
  kind: AvalonWorkEntryKind,
  open?: ReadonlyArray<AvalonDestination> | null,
): string {
  if (open === undefined) return avalonPlaceDetail(kind);
  if (open === null) return avalonPlaceDetail(AVALON_ENTRY_FALLBACK_KIND);
  if (open.includes(AVALON_PLACE_DESTINATION[kind.place])) return avalonPlaceDetail(kind);
  if (open.includes(AVALON_PLACE_DESTINATION[AVALON_ENTRY_FALLBACK_KIND.place])) {
    return avalonPlaceDetail(AVALON_ENTRY_FALLBACK_KIND);
  }
  return "Open Chats to see what there is now.";
}

/**
 * Where to look on a malformed link, from the same table as `avalonWorkGone`. When `open` lists the
 * viewer's destinations and the kind's place is off for them, falls back to Lists if open, else Chats.
 */
export function avalonWorkMissingLinkDetail(
  kind: AvalonMissingLinkKind | null,
  open?: ReadonlyArray<AvalonDestination> | null,
): string {
  return avalonWorkPlaceDetail(
    kind === null ? AVALON_ENTRY_FALLBACK_KIND : AVALON_MISSING_LINK_KINDS[kind],
    open,
  );
}

/** Missing-entry page copy shared by web and phone, matching `avalonUnavailableEntryLine`. */
export function avalonWorkGone(
  key?: string | null,
  open?: ReadonlyArray<AvalonDestination> | null,
): {
  readonly title: string;
  readonly detail: string;
} {
  const kind = avalonWorkEntryKind(key);
  return {
    title: avalonUnavailableEntryLine(key),
    detail: avalonWorkPlaceDetail(kind, open),
  };
}

export function avalonWorkItemFailed(key?: string | null): {
  readonly title: string;
  readonly detail: string;
} {
  return {
    title: `Couldn't load this ${avalonWorkEntryKind(key).noun}`,
    detail: AVALON_CHECK_CONNECTION,
  };
}
export const AVALON_WORK_TITLE_MAX = 280;
/** Where a title's counter shows: nothing typed is ever cut, so the limit is said before Save. */
const AVALON_WORK_TITLE_COUNT_FROM = 240;
export const AVALON_WORK_TITLE_TOO_LONG = `Keep the title under ${AVALON_WORK_TITLE_MAX} characters.`;

/** "254 of 280" once a title nears the limit; null before then. */
export const avalonWorkTitleCount = (title: string): string | null => {
  const length = title.trim().length;
  return length < AVALON_WORK_TITLE_COUNT_FROM ? null : `${length} of ${AVALON_WORK_TITLE_MAX}`;
};
export const avalonWorkTitleTooLong = (title: string) =>
  title.trim().length > AVALON_WORK_TITLE_MAX;
export const AVALON_WORK_NOTES_MAX = 4_000;
/** How long typing pauses before a search box asks the host. */
export const AVALON_TYPING_PAUSE_MS = 250;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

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

const isMe = (who: AvalonWorkPrincipal, names: AvalonWorkNames) =>
  who._tag === "person" && who.personId === names.me;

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

/** "you" to the owner; to anyone else the owner by name, so "you" never means someone else. */
const ownerWord = (names: Pick<AvalonWorkNames, "me" | "owner" | "people">) =>
  names.owner == null || names.owner === names.me
    ? null
    : avalonMidSentence(avalonWorkName({ _tag: "person", personId: names.owner }, names));

/** A name inside a sentence: the stand-ins "An agent" and "A teammate" lose their capital. */
export const avalonMidSentence = (name: string) =>
  name === "An agent" || name === "A teammate" ? name.toLowerCase() : name;

/** The task's holder is an agent its owner retired, so nobody is doing it. */
const avalonWorkRetired = (who: AvalonWorkPrincipal, names: AvalonWorkNames): boolean =>
  who._tag === "agent" && names.retired?.has(who.agentId) === true;

export const avalonWorkAvatar = (who: AvalonWorkPrincipal): AvalonAvatarView =>
  who._tag === "agent"
    ? avalonAgentAvatar(who.agentId)
    : { kind: "person", seed: `person:${who.personId}` };

// Filters

export type AvalonWorkViewId = "open" | "doing" | "waiting" | "late" | "week" | "closed";

/** A client or project by its handle and its name, as a filter or a form holds it. */
export interface AvalonWorkRef {
  readonly key: AvalonRecordKey;
  readonly title: string;
}

/**
 * What the list shows: one view, optionally one person's or lead's, one client's or one
 * project's, optionally matching words.
 */
/** How the phone's Tasks groups: by whose move it is (`me`), or by one of the task's own fields. */
export type AvalonTaskGroupBy = "me" | "project" | "person" | "due" | "status";

export const AVALON_CLOSED_RESULTS = [
  { id: "both", label: msg("Done and dropped") },
  { id: "done", label: msg("Done") },
  { id: "dropped", label: msg("Dropped") },
  { id: "mistake", label: msg("Recorded by mistake") },
] as const;

export interface AvalonWorkFilter {
  readonly result?: (typeof AVALON_CLOSED_RESULTS)[number]["id"];
  readonly view: AvalonWorkViewId;
  readonly owner: AvalonWorkPrincipal | null;
  readonly text: string;
  readonly party: AvalonWorkRef | null;
  readonly project: AvalonWorkRef | null;
  /** Set only where the list groups (the phone's Tasks); absent reads plainly. */
  readonly groupBy?: AvalonTaskGroupBy;
}

export const AVALON_WORK_DEFAULT_FILTER: AvalonWorkFilter = {
  view: "open",
  owner: null,
  text: "",
  party: null,
  project: null,
};

const VIEWS: ReadonlyArray<{ readonly id: AvalonWorkViewId; readonly label: string }> = [
  { id: "open", label: "Open" },
  { id: "doing", label: "In progress" },
  // Its status is Waiting; Tasks' "Waiting on others" is every task in someone else's hands.
  { id: "waiting", label: "Marked waiting" },
  { id: "late", label: "Late" },
  { id: "week", label: "Due this week" },
  { id: "closed", label: "Closed" },
];

export const avalonWorkSameFilter = (a: AvalonWorkFilter, b: AvalonWorkFilter) =>
  a.view === b.view &&
  (a.result ?? "both") === (b.result ?? "both") &&
  a.text.trim() === b.text.trim() &&
  (a.party?.key ?? null) === (b.party?.key ?? null) &&
  (a.project?.key ?? null) === (b.project?.key ?? null) &&
  (a.owner === null ? b.owner === null : avalonWorkSamePrincipal(a.owner, b.owner)) &&
  (a.groupBy ?? null) === (b.groupBy ?? null);

/** Read by whose move it is (`byMove`): grouped Me first, and only the plain open list. */
export const avalonWorkByMove = (filter: AvalonWorkFilter) =>
  filter.groupBy === "me" &&
  filter.view === "open" &&
  filter.owner === null &&
  filter.party === null &&
  filter.project === null &&
  filter.text.trim() === "";

/**
 * This host takes the owner's changes and the newer filters. An older one sends no closed count,
 * so the screens show it what it can do and nothing else.
 */
export const avalonWorkHostEdits = (summary: AvalonWorkSummary | null): boolean =>
  summary?.closed !== undefined;

/** This host keeps clients and projects. An older one sends neither, so nothing offers them. */
export const avalonWorkHostClients = (summary: AvalonWorkSummary | null): boolean =>
  summary?.parties !== undefined;

/**
 * The host's query for a filter. "Due this week" is asked as of `nowMs`, like the host's count;
 * a host with the newer filters leaves out what is already late, so pages come back whole.
 */
export function avalonWorkListQuery(
  orgId: AvalonOrgId,
  filter: AvalonWorkFilter,
  nowMs: number,
  hostFilters: boolean,
): Omit<AvalonWorkListInput, "cursor" | "limit"> {
  const text = filter.text.trim().slice(0, 200);
  const view: Omit<AvalonWorkListInput, "orgId"> =
    filter.view === "doing"
      ? { states: ["doing"] }
      : filter.view === "waiting"
        ? { states: ["waiting"] }
        : filter.view === "late"
          ? { late: true }
          : filter.view === "week"
            ? {
                open: true,
                dueBy: new Date(nowMs + WEEK_MS).toISOString(),
                ...(hostFilters ? { late: false } : {}),
              }
            : { open: filter.view === "open" };
  return {
    orgId,
    ...view,
    ...(filter.view !== "closed" || !filter.result || filter.result === "both"
      ? {}
      : filter.result === "mistake"
        ? { mistakenOnly: true as const }
        : { states: [filter.result] }),
    ...(filter.owner === null ? {} : { owner: filter.owner }),
    ...(filter.party === null ? {} : { party: filter.party.key }),
    ...(filter.project === null ? {} : { project: filter.project.key }),
    ...(text === "" ? {} : { text }),
    ...(avalonWorkByMove(filter) ? { byMove: true as const } : {}),
  };
}

/**
 * The rows a view shows of what the host returned. An older host's "due by" also returns what is
 * already late, which "Due this week" doesn't count, so those are left to the Late view.
 */
export const avalonWorkShown = (
  filter: AvalonWorkFilter,
  records: ReadonlyArray<AvalonRecord>,
  hostFilters: boolean,
): ReadonlyArray<AvalonRecord> =>
  filter.view === "week" && !hostFilters ? records.filter((record) => !record.late) : records;

// The overview: counts by view and by owner

export interface AvalonWorkChip {
  readonly id: AvalonWorkViewId;
  readonly label: string;
  /** Null where the host sends no count: closed work on an older host, or one owner's. */
  readonly count: number | null;
  readonly selected: boolean;
  readonly accessibilityLabel: string;
}

export interface AvalonWorkOwnerView {
  readonly key: string;
  readonly owner: AvalonWorkPrincipal;
  readonly name: string;
  readonly avatar: AvalonAvatarView;
  readonly open: number;
  /** "5 open · 1 late · 2 waiting". */
  readonly line: string;
  readonly selected: boolean;
}

export interface AvalonWorkOverview {
  readonly chips: ReadonlyArray<AvalonWorkChip>;
  /** Everyone with open work, most first. */
  readonly owners: ReadonlyArray<AvalonWorkOwnerView>;
}

type Counts = Pick<
  AvalonWorkSummary,
  "open" | "doing" | "waiting" | "late" | "dueThisWeek" | "closed"
>;
const NO_COUNTS: Counts = { open: 0, doing: 0, waiting: 0, late: 0, dueThisWeek: 0 };

const countFor = (counts: Counts, view: AvalonWorkViewId): number | null =>
  view === "open"
    ? counts.open
    : view === "doing"
      ? counts.doing
      : view === "waiting"
        ? counts.waiting
        : view === "late"
          ? counts.late
          : view === "week"
            ? counts.dueThisWeek
            : (counts.closed ?? null);

const ownerLine = (counts: Counts) =>
  [
    `${counts.open} open`,
    counts.late > 0 ? `${counts.late} late` : null,
    counts.waiting > 0 ? `${counts.waiting} waiting` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

export function avalonWorkOverview(
  summary: AvalonWorkSummary | null,
  filter: AvalonWorkFilter,
  names: AvalonWorkNames,
  /**
   * Open tasks in hand the reader is on but doesn't hold (`avalonTasksOnCount`). The host counts
   * each task under its holder; the reader's own row counts these too, as their filter lists them.
   */
  onMine = 0,
): AvalonWorkOverview {
  const { owner } = filter;
  const me: AvalonWorkPrincipal | null =
    names.me === null ? null : { _tag: "person", personId: names.me };
  const held = summary?.owners ?? [];
  const withMine = (row: Counts): Counts => ({ ...row, open: row.open + onMine });
  const owners =
    onMine === 0 || me === null
      ? held
      : held.some((row) => avalonWorkSamePrincipal(row.owner, me))
        ? held.map((row) =>
            avalonWorkSamePrincipal(row.owner, me) ? { ...row, ...withMine(row) } : row,
          )
        : [{ owner: me, ...withMine(NO_COUNTS) }, ...held];
  // The host counts by owner, not by client or project, so a narrowed list shows no counts.
  const counts: Counts | null =
    summary === null || filter.party !== null || filter.project !== null
      ? null
      : owner === null
        ? summary
        : (owners.find((row) => avalonWorkSamePrincipal(row.owner, owner)) ?? NO_COUNTS);
  return {
    chips: VIEWS.map((view) => {
      const count = counts === null ? null : countFor(counts, view.id);
      return {
        id: view.id,
        label: view.label,
        count,
        selected: filter.view === view.id,
        accessibilityLabel: count === null ? view.label : `${view.label}, ${count}`,
      };
    }),
    owners: (summary === null ? [] : owners).map((row) => ({
      key: avalonWorkPrincipalKey(row.owner),
      owner: row.owner,
      name: avalonWorkName(row.owner, names),
      avatar: avalonWorkAvatar(row.owner),
      open: row.open,
      line: ownerLine(row),
      selected: avalonWorkSamePrincipal(row.owner, owner),
    })),
  };
}

/** The second line of the way in: what most needs a look. */
export function avalonWorkEntrySummary(summary: AvalonWorkSummary | null): string {
  if (summary === null) return "What you and your agents are working on";
  if (summary.open === 0) return "Nothing open";
  const parts = [
    summary.late > 0 ? `${summary.late} late` : null,
    summary.waiting > 0 ? `${summary.waiting} waiting` : null,
    summary.dueThisWeek > 0 ? `${summary.dueThisWeek} due this week` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? `${summary.open} open` : parts.join(" · ");
}

// What a screen reading Work shows

export type AvalonWorkScreenState =
  /** `device`: this device's sign-in may not read Work; otherwise the person may not. */
  | { readonly _tag: "refused"; readonly device?: true }
  | { readonly _tag: "loading" }
  | { readonly _tag: "offline" }
  | { readonly _tag: "failed" }
  | {
      readonly _tag: "ready";
      readonly live: AvalonWorkLive;
      /** What is shown may be behind: the connection is down or the last read failed. */
      readonly stale: boolean;
    };

export const isAvalonChatError = Schema.is(AvalonChatError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** The host said this viewer may not read Work. */
/** A refusal of this device's sign-in (its scopes), not of the person. */
export const isAvalonAuthorizationError = isAuthorizationError;

export const avalonWorkRefused = (error: unknown): boolean =>
  isAuthorizationError(error) || (isAvalonChatError(error) && error.reason === "not_allowed");

export const avalonWorkFailuresOf = (cause: Cause.Cause<unknown>) =>
  cause.reasons.filter(Cause.isFailReason).map((reason) => reason.error);

export function avalonWorkScreenState(input: {
  /** Whether this session may read Work at all, once its scopes and kind are known. */
  readonly allowed: AvalonPermission;
  readonly link: AvalonLink;
  readonly live: AsyncResult.AsyncResult<AvalonWorkLive, unknown>;
}): AvalonWorkScreenState {
  // Work is open to every person, so only the session's scopes refuse it before a read.
  if (input.allowed === "refused") return { _tag: "refused", device: true };
  if (input.allowed === "failed")
    return input.link === "offline" ? { _tag: "offline" } : { _tag: "failed" };
  const { live } = input;
  if (AsyncResult.isFailure(live) && avalonWorkFailuresOf(live.cause).some(avalonWorkRefused))
    return avalonWorkFailuresOf(live.cause).some(isAuthorizationError)
      ? { _tag: "refused", device: true }
      : { _tag: "refused" };
  const held = Option.getOrNull(AsyncResult.value(live));
  if (held === null || held.summary === null) {
    if (AsyncResult.isFailure(live) || held?.failed === true) return { _tag: "failed" };
    return input.link === "offline" ? { _tag: "offline" } : { _tag: "loading" };
  }
  return {
    _tag: "ready",
    live: held,
    stale: input.link === "offline" || held.failed || AsyncResult.isFailure(live),
  };
}

// Rows

// A calendar day is held as that day's UTC midnight and written in UTC, so no device zone moves it.
const dayFormat = avalonWhenFormat("day", { zone: "UTC" });
const dayYearFormat = avalonWhenFormat("dateYear", { zone: "UTC" });
const clockFormat = avalonWhenFormat("time");
/** "12:16 AM" as the clock reads in `zone`, the company's, else this device's. */
export const avalonWorkClock = (date: Date, zone: string | null) => {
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

/** Sentences joined for a label, never doubling the stop a title already ends with. */
const avalonSentences = (parts: ReadonlyArray<string>): string =>
  parts.reduce(
    (said, part) =>
      said === "" ? part : `${said}${/[.!?…]["”’)]?$/.test(said) ? "" : "."} ${part}`,
    "",
  );

/** A task's state as the Tasks list says it: "Waiting on Priya"; "Waiting" with no names to hand. */
export const avalonWorkStatusText = (
  record: Pick<AvalonRecord, "state" | "waitingOn" | "mistaken">,
  names: AvalonWorkNames | null,
): string =>
  record.mistaken
    ? mSource(msg("Recorded by mistake"))
    : record.state === "waiting" && record.waitingOn !== null && names !== null
      ? `Waiting on ${avalonWorkName(record.waitingOn, names, "you")}`
      : AVALON_TASK_STATE_WORDS[record.state];
const statusText = (record: AvalonRecord, names: AvalonWorkNames): string =>
  avalonWorkStatusText(record, names);

/** What a task waiting on its own reader says in place of "Waiting on you". */
export const AVALON_WORK_YOURS_TO_DO = "Yours to do";

/** A task's checklist: lines under it, never tasks of their own. */
export const AVALON_WORK_STEPS = {
  title: "Steps",
  /** "2 of 4", on the row and above the checklist. */
  count: (count: AvalonWorkStepCount) => `${count.done} of ${count.of}`,
  /** The count read out: "2 of 4 steps done". */
  spoken: (count: AvalonWorkStepCount) =>
    `${count.done} of ${count.of} ${count.of === 1 ? "step" : "steps"} done`,
  add: "Add a step",
  placeholder: "Add a step",
  remove: "Remove step",
  tick: (title: string) => `Tick: ${title}`,
  untick: (title: string) => `Untick: ${title}`,
  /** Said once every step is ticked: the task itself stays open until someone says done. */
  allDone: "Every step is ticked. Mark the task done when it's finished.",
  tooLong: `Keep a step under ${AVALON_WORK_STEP_MAX} characters.`,
  tooMany: `A task holds up to ${AVALON_WORK_STEPS_MAX} steps.`,
} as const;

/** A task someone marked urgent: first within its day, with a flag on its row and its page. */
export const AVALON_WORK_URGENT = {
  label: "Urgent",
  mark: "Mark urgent",
  unmark: "Not urgent",
} as const;

/** A task's steps as its page shows them, with what this reader may do to them. */
export interface AvalonWorkStepsView {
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
  /** Every step ticked while the task is still open: `AVALON_WORK_STEPS.allDone`. */
  readonly allDone: string | null;
}

/** The page's Steps: null where the host keeps none for it, or has none and lets nobody add. */
export function avalonWorkSteps(
  item: Pick<AvalonRecordDetail, "checklist" | "state"> & {
    readonly can?: { readonly edit: boolean } | undefined;
  },
): AvalonWorkStepsView | null {
  // An older host sends no checklist: it would drop steps sent to it.
  if (item.checklist === undefined) return null;
  const steps: ReadonlyArray<AvalonWorkStep> = item.checklist;
  const editable = item.can?.edit === true;
  if (steps.length === 0 && !editable) return null;
  const done = steps.filter((step) => step.done).length;
  return {
    count: steps.length === 0 ? null : AVALON_WORK_STEPS.count({ done, of: steps.length }),
    items: steps.map((step, index) => ({
      index,
      title: step.title,
      done: step.done,
      label: step.done ? AVALON_WORK_STEPS.untick(step.title) : AVALON_WORK_STEPS.tick(step.title),
    })),
    editable,
    allDone:
      steps.length > 0 && done === steps.length && !avalonWorkClosed(item.state)
        ? AVALON_WORK_STEPS.allDone
        : null,
  };
}

/** Why a typed step can't be added, or null when it can. */
export const avalonWorkStepProblem = (title: string, steps: number): string | null =>
  title.trim().length > AVALON_WORK_STEP_MAX
    ? AVALON_WORK_STEPS.tooLong
    : steps >= AVALON_WORK_STEPS_MAX
      ? AVALON_WORK_STEPS.tooMany
      : null;

/**
 * Waiting on the reader themself: not paused for them but theirs to move, so drawn and said as
 * a to-do from their seat. The stored state stays `waiting`.
 */
export const avalonWorkWaitsOnMe = (
  record: Pick<AvalonRecord, "state" | "waitingOn">,
  names: Pick<AvalonWorkNames, "me">,
): boolean =>
  record.state === "waiting" &&
  record.waitingOn?._tag === "person" &&
  record.waitingOn.personId === names.me;

export interface AvalonWorkRowView {
  readonly key: AvalonRecordKey;
  readonly title: string;
  /** Where it stands from the reader's seat, for its mark: open when it waits on them. */
  readonly state: AvalonRecordState;
  /** "In progress", "Waiting on Priya", "Done". */
  readonly status: string;
  readonly owner: string;
  readonly ownerAvatar: AvalonAvatarView;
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
  readonly mark: AvalonWorkMark | null;
  /** The mark's words: "Late", "Handed back by Zoya". */
  readonly markText: string | null;
  /** "2 of 4" of its steps ticked; null with none. */
  readonly steps: string | null;
  /** Someone marked it urgent: its flag. */
  readonly urgent: boolean;
  /** Its chat, where the list's read carries one: the row's unread line reads it. */
  readonly discussion?: AvalonTaskDiscussion | undefined;
}

/** Why one of your own tasks leads "On me": shown on the task, not as a second list. */
export type AvalonWorkMark = "late" | "today" | "stuck" | "handed_back";

const AVALON_WORK_MARKS: Record<AvalonWorkMark, string> = {
  late: "Late",
  today: "Due today",
  stuck: "Stuck",
  handed_back: "Handed back",
};

/**
 * The row with its "On me" mark, which its label also says. A row's own mark (Late, Handed back
 * by Zoya) stays: "Due today" and "Stuck" are already in its detail.
 */
export function avalonWorkRowMarked(
  row: AvalonWorkRowView,
  mark: AvalonWorkMark | null,
): AvalonWorkRowView {
  if (mark === null || row.mark !== null) return row;
  return {
    ...row,
    mark,
    markText: AVALON_WORK_MARKS[mark],
    accessibilityLabel: `${row.accessibilityLabel}. ${AVALON_WORK_MARKS[mark]}`,
  };
}

/** "Every month", "Every week", "Every 10 days". */
export const avalonRepeatText = (rule: AvalonRepeatRule): string =>
  rule.every === "days"
    ? rule.days === 1
      ? "Every day"
      : rule.days === 7
        ? "Every week"
        : `Every ${rule.days} days`
    : `Every ${rule.every}`;

/** A task's Repeats row: what it says, and the rules offered (any other an agent set still shows). */
export const AVALON_WORK_REPEAT = {
  label: "Repeats",
  never: "Doesn't repeat",
  /** Its menu item, on one line: "Make it repeat", or how it repeats now. */
  menu: (text: string | null) =>
    text === null ? "Make it repeat" : `Repeats ${text.toLowerCase()}`,
  stop: "Stop repeating",
  needsDue: "Give it a due date first: the next one is made from it.",
  /** Said once, beside the row: a repeat makes the next task, never the money in it. */
  note: "When it's closed, the next one is made from its due date.",
  choices: [
    { label: "Every week", rule: { every: "days", days: 7 } },
    { label: "Every 2 weeks", rule: { every: "days", days: 14 } },
    { label: "Every month", rule: { every: "month" } },
    { label: "Every quarter", rule: { every: "quarter" } },
    { label: "Every year", rule: { every: "year" } },
  ] satisfies ReadonlyArray<{ readonly label: string; readonly rule: AvalonRepeatRule }>,
};

/** Whether two rules are the same, for marking the one a task has. */
export const avalonSameRepeat = (a: AvalonRepeatRule | null, b: AvalonRepeatRule | null): boolean =>
  a === null || b === null
    ? a === b
    : a.every === b.every && (a.every !== "days" || (b.every === "days" && a.days === b.days));

export const avalonWorkClosed = (state: AvalonRecordState) =>
  state === "done" || state === "dropped";

export function avalonWorkRow(
  record: AvalonRecord,
  names: AvalonWorkNames,
  now: Date,
  /** What the list around the row already says, which the row needn't repeat. */
  within?: Pick<AvalonWorkFilter, "party" | "project"> & { readonly sided?: true },
): AvalonWorkRowView {
  const owner = avalonWorkName(record.owner, names);
  // The project, for everyone who is sent it; its client only when there is none. Inside a
  // project the page already names its client, so its rows don't.
  const inProject = within?.project != null && record.project?.key === within.project.key;
  const about = inProject
    ? null
    : record.project !== undefined
      ? record.project.title
      : record.party !== undefined && record.party.key !== within?.party?.key
        ? record.party.title
        : null;
  const onMe = avalonWorkWaitsOnMe(record, names);
  const status = record.working
    ? "Working on it now"
    : onMe
      ? AVALON_WORK_YOURS_TO_DO
      : statusText(record, names);
  const day = avalonWorkClosed(record.state) ? null : avalonWorkDueText(record, names, now);
  const due = day === null ? null : `Due ${day}`;
  const ownerRetired = avalonWorkRetired(record.owner, names);
  const holder = ownerRetired ? `${owner} (retired)` : owner;
  const handedBy =
    record.handedBack === undefined || avalonWorkClosed(record.state)
      ? null
      : {
          principal: record.handedBack.by,
          name: avalonWorkName(record.handedBack.by, names, "you"),
        };
  const handedBack = handedBy === null ? null : `Handed back by ${handedBy.name}`;
  // The row's mark keeps a person to their first name, so a phone-width title isn't squeezed.
  const handedBackMark =
    handedBy === null
      ? null
      : handedBy.principal._tag === "person"
        ? `Handed back by ${handedBy.name.split(/\s+/)[0]}`
        : handedBack;
  // What a narrow row keeps when it cuts the end off: who has it always (the row sets it apart),
  // then when it is due and where it stands, then its client or project. "Not started" is what
  // the empty circle already says.
  const steps = record.steps === undefined ? null : AVALON_WORK_STEPS.count(record.steps);
  const urgent = record.urgent === true && !avalonWorkClosed(record.state);
  const detail = [
    due,
    steps,
    record.repeat === undefined || avalonWorkClosed(record.state)
      ? null
      : avalonRepeatText(record.repeat),
    (record.state === "open" || onMe) && !record.working ? null : status,
    about,
    record.side === "theirs" && !avalonWorkClosed(record.state) && within?.sided !== true
      ? "They owe this"
      : null,
    record.pullRequest === null ? null : `PR #${record.pullRequest.number}`,
    record.confirmed || avalonWorkClosed(record.state) ? null : "Suggested",
  ].filter((part) => part !== null);
  const parts = [holder, ...detail];
  return {
    ...(record.discussion === undefined ? {} : { discussion: record.discussion }),
    key: record.key,
    title: record.title,
    state: onMe ? "open" : record.state,
    status,
    owner,
    ownerAvatar: avalonWorkAvatar(record.owner),
    due,
    late: record.late,
    // Keep and decline only where the host takes them, on hosts that say (`can`).
    suggested:
      !record.confirmed && !avalonWorkClosed(record.state) && (record.can?.confirm ?? true),
    tick:
      record.owner._tag === "agent" || !record.confirmed
        ? null
        : avalonWorkClosed(record.state)
          ? (record.can?.states.includes("open") ?? true)
            ? "reopen"
            : null
          : (record.can?.states.includes("done") ?? true)
            ? "done"
            : null,
    working: record.working,
    ownerRetired,
    about,
    holder,
    detail: detail.join(" · "),
    line: parts.join(" · "),
    accessibilityLabel: avalonSentences(
      [
        record.title,
        urgent ? AVALON_WORK_URGENT.label : null,
        ...parts.map((part) =>
          part === steps && record.steps !== undefined
            ? AVALON_WORK_STEPS.spoken(record.steps)
            : part,
        ),
        record.late ? "Late" : handedBack,
      ].filter((part) => part !== null),
    ),
    mark: record.late ? "late" : handedBack === null ? null : "handed_back",
    markText: record.late ? AVALON_WORK_MARKS.late : handedBackMark,
    steps,
    urgent,
  };
}

/** "Showing 50 of 132", once there is more than one page. */
export function avalonWorkListFooter(
  filter: AvalonWorkFilter,
  shown: number,
  total: number | null,
  more: boolean,
  hostFilters: boolean,
): string | null {
  if (!more) return null;
  // An older host's total for "due this week" also counts what is late, which this view hides.
  return total === null || (filter.view === "week" && !hostFilters)
    ? `Showing the first ${shown}`
    : `Showing ${shown} of ${total}`;
}

/** Why a filter shows nothing, in the filter's own words, and whether to offer a new task. */
export function avalonWorkNothing(
  filter: AvalonWorkFilter,
  names: AvalonWorkNames,
  scope: AvalonViewerScope = AVALON_SCOPE_ALL,
): {
  readonly title: string;
  readonly detail: string;
  readonly offerNew: boolean;
} {
  const text = filter.text.trim();
  if (text !== "")
    return { title: `Nothing matches “${text}”`, detail: "Try another word.", offerNew: false };
  const whole = avalonWorkNothingAll(filter, names);
  // A teammate sees part of the company's tasks: "nobody is blocked" would be a guess.
  return scope.all || filter.owner !== null || filter.project != null || filter.party != null
    ? whole
    : { ...whole, detail: avalonScopeNote("tasks", scope) ?? whole.detail };
}

function avalonWorkNothingAll(
  filter: AvalonWorkFilter,
  names: AvalonWorkNames,
): {
  readonly title: string;
  readonly detail: string;
  readonly offerNew: boolean;
} {
  const person = filter.owner === null ? null : avalonWorkName(filter.owner, names, "you");
  const scope = filter.project?.title ?? filter.party?.title ?? null;
  const who = person === null ? scope : scope === null ? person : `${person} on ${scope}`;
  // "Nothing is late" for everyone; "Nothing is late for Priya", "for Acme", "for Priya on Acme".
  const title = (words: string) => (who === null ? words : `${words} for ${who}`);
  switch (filter.view) {
    case "open":
      return {
        title: title("Nothing open"),
        detail:
          who === null
            ? "Add a task, or ask an agent in chat to keep track of something. Give one to an agent and it gets on with it."
            : person === null
              ? `Add a task for ${who}, or ask an agent to.`
              : person === "you"
                ? "Tasks you have or are on show up here."
                : `Tasks ${person} has or is on show up here.`,
        offerNew: true,
      };
    case "doing":
      return {
        title: title("Nothing in progress"),
        detail: who === null ? "Nobody has started on anything." : "Nothing has been started.",
        offerNew: false,
      };
    case "waiting":
      return {
        title: title("Nothing is waiting"),
        detail: "No one is blocked on anyone.",
        offerNew: false,
      };
    case "late":
      return {
        title: title("Nothing is late"),
        detail: "Everything with a date is on time.",
        offerNew: false,
      };
    case "week":
      return {
        title: title("Nothing due this week"),
        detail: "The next seven days are clear.",
        offerNew: false,
      };
    case "closed":
      return {
        title: title("Nothing closed yet"),
        detail: "Finished work shows up here.",
        offerNew: false,
      };
  }
}

// One task

export interface AvalonWorkLinkView {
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
    | { readonly type: "chat"; readonly chatId: AvalonChatId }
    | { readonly type: "task"; readonly key: AvalonRecordKey }
    | null;
  /** The thread a lead's work ran in, where this device can open it the way a task card does. */
  readonly thread: { readonly environmentId: EnvironmentId; readonly threadId: string } | null;
  /** A web link this viewer may take off: the address `avalon.work.linkRemove` takes. */
  readonly removeUrl?: string;
}

/** Where the task is read from, to say which threads this device can open. */
export interface AvalonWorkPlace {
  /** The environment hosting Avalon. */
  readonly environmentId: EnvironmentId;
  readonly isKnownEnvironment: (environmentId: EnvironmentId) => boolean;
}

export interface AvalonWorkHistoryLine {
  readonly key: string;
  /** "9:41" today, "7 Nov" otherwise. */
  readonly when: string;
  readonly text: string;
}

export interface AvalonWorkItemView {
  readonly key: AvalonRecordKey;
  readonly rev: number;
  /** "W-12", or "W-12 · Issue". */
  readonly heading: string;
  readonly title: string;
  readonly state: AvalonRecordState;
  readonly status: string;
  readonly late: boolean;
  readonly owner: {
    readonly principal: AvalonWorkPrincipal;
    readonly name: string;
    readonly avatar: AvalonAvatarView;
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
  readonly links: ReadonlyArray<AvalonWorkLinkView>;
  readonly history: ReadonlyArray<AvalonWorkHistoryLine>;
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
  readonly waitingOn: AvalonWorkPrincipal | null;
  /** The client or vendor it is for, and its project; null with none. */
  readonly party: AvalonWorkRef | null;
  readonly project: AvalonWorkRef | null;
  /** A task's milestone; null with none. */
  readonly milestone: AvalonWorkRef | null;
  readonly milestoneSummary: string | null;
  /** A milestone's tasks, open first; null on a task. */
  readonly tasks: ReadonlyArray<AvalonWorkRowView> | null;
  /** Who has to do it. Only worth showing with a client. */
  readonly side: AvalonRecordSide;
  /** Whether it is kept to the owner, and whether that is its own label to change. */
  readonly privacy: AvalonWorkPrivacy;
  /** The owner shared it with the team. */
  readonly shared: boolean;
  /** Who marked it private, while it is; null when unknown. */
  readonly markedBy: AvalonPersonId | null;
  /** What the host lets this reader do to it: a control shows only when it is here. */
  readonly can: AvalonRecordCan;
  /** How it comes back once closed, as a rule and in words; null when it doesn't. */
  readonly repeat: { readonly rule: AvalonRepeatRule; readonly text: string } | null;
  /** Its checklist (`avalonWorkSteps`); null where it has none to show or add. */
  readonly steps: AvalonWorkStepsView | null;
  /** Someone marked it urgent. */
  readonly urgent: boolean;
}

/** How private something is, and what to say about it beside the label. */
export interface AvalonWorkPrivacy {
  readonly private: boolean;
  /** Its client or project makes it private, so its own label changes nothing. */
  readonly inherited: boolean;
  readonly note: string;
}

export const AVALON_WORK_PRIVATE = "Private";

/** Giving a task back to whoever gave it, with an optional word on why. */
export const AVALON_WORK_HAND_BACK = {
  button: "Hand back",
  title: "Hand back this task?",
  detail: (to: string) => `It goes back to ${avalonMidSentence(to)} to give to someone else.`,
  reasonLabel: "Why (optional)",
  confirm: "Hand back",
  failed: "Couldn't hand it back.",
} as const;

export function avalonWorkPrivacy(input: {
  readonly sensitive: boolean;
  readonly inherited: boolean;
  /** What makes it private when it is not its own label: "its client", "Acme". */
  readonly because: string;
  /** Who still sees it when its own label is on, where that is more than you. */
  readonly privateNote?: string;
}): AvalonWorkPrivacy {
  return {
    private: input.sensitive || input.inherited,
    inherited: input.inherited,
    note: input.inherited
      ? `Private because ${input.because} is.`
      : input.sensitive
        ? (input.privateNote ?? "Only you see this.")
        : "Not kept from your team.",
  };
}

export const AVALON_WORK_SHARE = {
  label: "Share with team",
  on: "Your teammates can see this task and follow it.",
  off: "Teammates see this only if they hold it, or it's in a project they lead or are on.",
  failed: "Couldn't change who sees this.",
};

/** Who sees a task: the people on it and its project, the whole team, or only the owner's side. */
export type AvalonWorkAudience = "people" | "team" | "me";

export const AVALON_WORK_MILESTONE = {
  label: msg("Milestone"),
  tasks: msg("Linked tasks"),
  noTasks: msg("No linked tasks yet."),
  setting: msg("Milestone links"),
  hint: msg(
    "Suggest matches by task title, or automatically link new tasks that clearly name one open milestone in the same project. You can undo a link on the task.",
  ),
  loadFailed: msg("Couldn’t load milestone settings."),
  options: [
    { value: "suggest", label: msg("Suggest matches") },
    { value: "automatic", label: msg("Link clear matches automatically") },
    { value: "manual", label: msg("Manual only") },
  ],
} as const;

export const AVALON_WORK_AUDIENCE = {
  label: "Who can see this",
  failed: "Couldn't change who sees this.",
} as const;

/**
 * A task's one privacy control, as the host decides it: private only when marked, and its holder
 * always sees it; unmarked, its maker, holder and project's people do, and the team once shared.
 * Each answer says the server's `personSees` rule in words: change the two together.
 */
export function avalonWorkAudience(
  view: Pick<AvalonWorkItemView, "privacy" | "shared" | "project"> &
    Partial<Pick<AvalonWorkItemView, "markedBy">>,
  /** What the host lets this reader change (`AvalonRecordDetail.can`). */
  can: Pick<AvalonRecordCan, "mark" | "unmark" | "share">,
  names?: Pick<AvalonWorkNames, "me" | "owner" | "people">,
) {
  const people = view.project === null ? "People on it" : "People on it and the project";
  const current: AvalonWorkAudience = view.privacy.private ? "me" : view.shared ? "team" : "people";
  // Kept to whoever marked it: "you" to them, their name to anyone else who sees it.
  const marker =
    names === undefined || current !== "me" ? null : markerWord(view.markedBy ?? null, names);
  const answer =
    current === "me"
      ? `Only ${marker ?? "you"}, the owners and whoever has it or is with it`
      : current === "team"
        ? "Everyone on the team"
        : view.project === null
          ? `Owners and whoever has it, gave it or is with it`
          : `Owners, whoever has it, gave it or is with it, and the people on ${view.project.title}`;
  const label = {
    people,
    team: "The whole team",
    // The owner and co-owners see every task, so the narrowest choice names them.
    me: "Owners and people on it",
  };
  const now = { private: view.privacy.private && !view.privacy.inherited, shared: view.shared };
  // A choice is offered only when the host takes every change it makes.
  const reachable = (to: AvalonWorkAudience) => {
    const move = avalonWorkAudienceMove(now, to);
    return (
      to === current ||
      ((move.private === null || (move.private ? can.mark : can.unmark)) &&
        (move.shared === null || can.share))
    );
  };
  const ids = (["people", "team", "me"] as const).filter(reachable);
  const choices = ids.map((id) => ({ id, label: label[id] }));
  return { current, answer, short: label[current], choices: choices.length > 1 ? choices : [] };
}

/** What picking `to` changes, null where it stays: its private mark, and its sharing. */
export const avalonWorkAudienceMove = (
  now: { readonly private: boolean; readonly shared: boolean },
  to: AvalonWorkAudience,
) => ({
  private: now.private === (to === "me") ? null : to === "me",
  shared: now.shared === (to === "team") ? null : to === "team",
});

export const AVALON_ENTRY_SHARE: typeof AVALON_WORK_SHARE = {
  label: "Share with team",
  on: "Teammates who can see Money read its figures.",
  off: "Only owners see this, and the lead of its project.",
  failed: "Couldn't change who sees this.",
};

const CATEGORY_LABEL = {
  task: null,
  issue: "Issue",
  obligation: "Promise",
  meeting: "Meeting",
} as const;

export const avalonWorkActorName = (actor: AvalonWorkActor, names: AvalonWorkNames) =>
  actor._tag === "system" ? "Avalon Flow" : avalonWorkName(actor, names);

const principalFromText = (text: string | null): AvalonWorkPrincipal | null => {
  if (text === null) return null;
  const split = text.indexOf(":");
  const id = text.slice(split + 1);
  if (split < 0 || id === "") return null;
  const kind = text.slice(0, split);
  // Ids arrive as the host wrote them into the history; they are only looked up by name here.
  return kind === "person"
    ? ({ _tag: "person", personId: id } as AvalonWorkPrincipal)
    : kind === "agent"
      ? ({ _tag: "agent", agentId: id } as AvalonWorkPrincipal)
      : null;
};

/** A stored list of principals, ", "-joined as the host writes a list into the history. */
const principalsFromText = (text: string | null): ReadonlyArray<AvalonWorkPrincipal> =>
  (text ?? "").split(",").flatMap((one) => {
    const who = principalFromText(one.trim());
    return who === null ? [] : [who];
  });

/** "Asha", "Asha and Finance", "Asha, Dev and Finance". */
const avalonWorkNameList = (shown: ReadonlyArray<string>): string =>
  shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;

/** "today", "yesterday" or "15 Nov" for an ISO time, on this device's calendar. */
export const avalonWorkDayOfTime = (iso: string, now: Date) => dayFromText(iso, now, null);

/** A due the history wrote, on the calendar the due itself reads in (`avalonWorkDueZone`). */
export const avalonWorkDueDayText = (
  text: string | null,
  allDay: { readonly to: string | null } | undefined,
  now: Date,
  names: DueZones,
) => dayFromText(text, now, avalonWorkDueZone(dueSetAllDay(text, allDay, names.zone), names));

/** A due time from the history, as the day it is where the owner is, like the due date itself. */
const dayFromText = (text: string | null, now: Date, zone: string | null) => {
  if (text === null) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime())
    ? null
    : avalonWorkDay(avalonCivilDay(date, zone), avalonCivilDay(now, zone));
};

// History keeps the all-day flag only when it changed; an all-day due is the company day's last millisecond.
const dueSetAllDay = (
  to: string | null,
  flag: { readonly to: string | null } | undefined,
  zone: string | null,
) => {
  if (flag !== undefined) return flag.to === "true";
  const at = to === null ? Number.NaN : Date.parse(to);
  return (
    !Number.isNaN(at) &&
    civilDayOf(avalonCivilDay(new Date(at), zone)) !==
      civilDayOf(avalonCivilDay(new Date(at + 1), zone))
  );
};

const ADDED = {
  work: "added this",
  clients: "added this client",
  contacts: "added this contact",
  projects: "started this project",
  invoices: "added this invoice",
  receipts: "made this receipt",
} as const;

/**
 * One change in words. `list` says what changed: a task, or a client, contact or project, whose
 * closing and dates read differently.
 */
export function avalonWorkChangeText(
  change: AvalonRecordChange,
  names: AvalonWorkNames,
  now: Date,
  list: keyof typeof ADDED = "work",
  /** What a task's notes are called where the line shows: the record page calls them its brief. */
  notesWord = "notes",
): string {
  const who = avalonWorkActorName(change.by, names);
  const field = (name: string) => change.fields.find((held) => held.field === name);
  if (change.kind === "created") {
    // The system brought agents' notes over; a person's import is a sheet they brought in.
    return change.via === "import"
      ? change.by._tag === "system"
        ? "Brought over from your agents' notes"
        : "Brought over in an import"
      : `${who} ${ADDED[list]}`;
  }
  if (change.kind === "linked") {
    const link = change.fields[0];
    if (link !== undefined && link.to === null) return `${who} removed a link`;
    if (link?.field === "worker") return `${who} started work on it`;
    if (link?.field === "pull_request") return `${who} linked ${link.to ?? "a pull request"}`;
    return `${who} added a link`;
  }
  // Avalon stopped the task waiting on the person a question asked, who dismissed it unanswered.
  if (field(AVALON_DISMISSED_FIELD) !== undefined)
    return `${who} dismissed the question without choosing`;
  const clauses: Array<string> = [];
  // Access moves leave the task where it is; the line says whose access and who moved it.
  const removed = principalFromText(field("accessRemoved")?.from ?? null);
  if (removed !== null)
    clauses.push(
      removed._tag === "person" && removed.personId === names.me
        ? "removed your access; it stayed with you"
        : `removed ${avalonWorkName(removed, names)}'s access; it stays with them`,
    );
  if (field("accessBack") !== undefined) clauses.push("came back; it's theirs again");
  const owner = field("owner");
  const to = principalFromText(owner?.to ?? null);
  const handedBack = field("handedBack");
  const left = principalFromText(field(AVALON_LEFT_FIELD)?.from ?? null);
  if (to !== null) {
    clauses.push(
      handedBack !== undefined
        ? `handed it back to ${avalonWorkName(to, names, "you")}${handedBack.to === null ? "" : `: “${handedBack.to}”`}`
        : change.by._tag !== "system" && avalonWorkSamePrincipal(change.by, to)
          ? "took it on"
          : `gave it to ${avalonWorkName(to, names, "you")}${left === null ? "" : ` (${avalonWorkName(left, names)} left)`}`,
    );
  }
  const on = field("alsoOn");
  if (on !== undefined) {
    const before = principalsFromText(on.from);
    const after = principalsFromText(on.to);
    const missing = (
      from: ReadonlyArray<AvalonWorkPrincipal>,
      held: ReadonlyArray<AvalonWorkPrincipal>,
    ) => from.filter((who) => !held.some((one) => avalonWorkSamePrincipal(one, who)));
    const self = change.by._tag === "system" ? null : change.by;
    const isSelf = (who: AvalonWorkPrincipal) => avalonWorkSamePrincipal(who, self);
    const added = missing(after, before);
    // Given the task, they hold it now, which "gave it to" already says.
    const gone = missing(before, after).filter((who) => !avalonWorkSamePrincipal(who, to));
    const said = (list: ReadonlyArray<AvalonWorkPrincipal>) =>
      avalonWorkNameList(list.map((who) => avalonWorkName(who, names, "you")));
    if (added.some(isSelf)) clauses.push("joined it");
    const others = added.filter((who) => !isSelf(who));
    if (others.length > 0) clauses.push(`put ${said(others)} on it`);
    if (added.length === 0 && gone.length === 1 && isSelf(gone[0]!)) clauses.push("left it");
    else if (gone.length > 0) clauses.push(`took ${said(gone)} off it`);
  }
  // A held notice: `untold` names the holder not told yet, and clears once they are.
  const untold = field("untold");
  const told = owner === undefined ? principalFromText(untold?.from ?? null) : null;
  if (untold?.to != null) clauses.push("not told yet");
  else if (told !== null) clauses.push(`told ${avalonWorkName(told, names, "you")}`);
  const state = field("state")?.to;
  const waitingOn = principalFromText(field("waitingOn")?.to ?? null);
  const reopened =
    (field("state")?.from === "done" || field("state")?.from === "dropped") &&
    state !== "done" &&
    state !== "dropped";
  if (reopened) clauses.push("reopened it");
  else if (state === "doing") clauses.push("started on it");
  // A client or a contact has no work to finish: it is closed.
  else if ((state === "done" || state === "dropped") && (list === "clients" || list === "contacts"))
    clauses.push("closed it");
  else if (state === "done") clauses.push(list === "invoices" ? "marked it paid" : "finished it");
  else if (state === "dropped")
    clauses.push(list === "invoices" || list === "receipts" ? "voided it" : "dropped it");
  else if (state === "open") clauses.push("put it back to not started");
  // An invoice waits on payment from the moment it is issued.
  else if (state === "waiting" && list === "invoices") clauses.push("issued it");
  else if (state === "waiting" || waitingOn !== null)
    clauses.push(
      waitingOn === null
        ? "marked it waiting"
        : `marked it waiting on ${avalonWorkName(waitingOn, names, "you")}`,
    );
  const due = field("due");
  if (due !== undefined) {
    const day = avalonWorkDueDayText(due.to, field("dueAllDay"), now, names);
    clauses.push(
      day === null
        ? "took the date off"
        : list === "projects"
          ? `set the target to ${day}`
          : `set it due ${day}`,
    );
  }
  if (field("title") !== undefined) clauses.push("renamed it");
  if (field("notes") !== undefined) clauses.push(`changed the ${notesWord}`);
  if (field("confirmed")?.to === "true") clauses.push("kept it");
  if (field("terms") !== undefined) clauses.push("changed the terms");
  if (["role", "email", "phone", "emails", "phones"].some((name) => field(name) !== undefined))
    clauses.push("changed their details");
  const billing = field("billing");
  if (billing !== undefined)
    clauses.push(billing.to === null ? "stopped their invoices" : "made them get the invoices");
  if (field("repos") !== undefined) clauses.push("changed its repos");
  const repeat = field("repeat");
  if (repeat !== undefined)
    clauses.push(repeat.to === null ? "stopped it repeating" : `set it to repeat ${repeat.to}`);
  const side = field("side")?.to;
  if (side === "theirs") clauses.push("marked it as theirs to do");
  else if (side === "ours") clauses.push("marked it as ours to do");
  const party = field("party");
  if (party !== undefined)
    clauses.push(party.to === null ? "took it off its client" : "put it under a client");
  const project = field("project");
  if (project !== undefined)
    clauses.push(project.to === null ? "took it out of its project" : "put it in a project");
  if (field("steps") !== undefined) clauses.push("changed its steps");
  const urgent = field("urgent")?.to;
  if (urgent === "true") clauses.push("marked it urgent");
  else if (urgent === "false") clauses.push("took the urgent mark off");
  const sensitive = field("sensitive")?.to;
  if (sensitive === "true") clauses.push("made it private");
  else if (sensitive === "false") clauses.push("made it not private");
  // Clients keep their kind in the category field.
  const kind = list === "clients" ? field("category") : undefined;
  if (kind?.to === "vendor") clauses.push("marked them a vendor");
  else if (kind?.to === "client") clauses.push("marked them a client");
  else if (kind?.to === "prospect")
    clauses.push(
      kind.from === "client" ? "marked them a prospect again" : "marked them a prospect",
    );
  const said = clauses.length === 0 ? "updated it" : clauses.join(", ");
  // A change Avalon made by taking the default of a question nobody answered.
  return field(AVALON_TAKEN_DEFAULT_FIELD) === undefined
    ? `${who} ${said}`
    : `${who} went with the default: ${said} (nobody answered)`;
}

function linkView(
  link: AvalonRecordLink,
  working: boolean,
  place: AvalonWorkPlace,
  editable: boolean,
): AvalonWorkLinkView | null {
  const key = `${link.kind}:${link.target}`;
  switch (link.kind) {
    case "pull_request": {
      const href = avalonLinkToOpen(link.target);
      return {
        key,
        kind: "pull_request",
        label: link.label ?? "Pull request",
        detail: null,
        open: href === null ? null : { type: "url", href },
        thread: null,
      };
    }
    case "worker": {
      const run = link.worker;
      const href = run?.pullRequest == null ? null : avalonLinkToOpen(run.pullRequest.url);
      // A thread opens only where a task card would open it: on the host, or an environment known here.
      const environmentId = run?.remoteEnvironmentId ?? place.environmentId;
      const thread =
        run == null || run.threadId === null || !place.isKnownEnvironment(environmentId)
          ? null
          : { environmentId, threadId: run.threadId };
      return {
        key,
        kind: "worker",
        label: link.label ?? "Work an agent started",
        detail:
          (run?.running ?? working)
            ? "Running now"
            : run?.pullRequest == null
              ? null
              : `PR #${run.pullRequest.number}`,
        open: href === null ? null : { type: "url", href },
        thread,
      };
    }
    case "message":
      return link.chatId === null
        ? null
        : {
            key,
            kind: "message",
            label: "Where this came from",
            detail: "Open the chat",
            open: { type: "chat", chatId: link.chatId },
            thread: null,
          };
    case "record": {
      const other = link.record;
      return {
        key,
        kind: "task",
        label: other === undefined ? (link.label ?? "A related task") : other.title,
        detail:
          [other?.key ?? null, link.relation === "blocks" ? "Blocks this" : null]
            .filter((part) => part !== null)
            .join(" · ") || null,
        open: other === undefined ? null : { type: "task", key: other.key },
        thread: null,
      };
    }
    case "memory":
      return {
        key,
        kind: "note",
        label: "From what your agents remember",
        detail: null,
        open: null,
        thread: null,
      };
    case "url": {
      const href = avalonLinkToOpen(link.target);
      return href === null
        ? null
        : {
            key,
            kind: "link",
            // A person names a link, so its label names the host it really opens.
            label: link.label === null ? href : avalonLinkLabel(link.label, new URL(href)),
            detail: null,
            open: { type: "url", href },
            thread: null,
            ...(editable ? { removeUrl: link.target } : {}),
          };
    }
  }
}

/** The clients or projects whose name holds every word typed, in the order given. */
export function avalonWorkRefsMatching<R extends AvalonWorkRef>(
  refs: ReadonlyArray<R>,
  query: string,
): ReadonlyArray<R> {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return refs;
  return refs.filter((ref) => {
    const title = ref.title.toLowerCase();
    return words.every((word) => title.includes(word));
  });
}

/**
 * "Client stays Kestrel" when the task's last change moved it to another project and its client,
 * being neither project's, stayed (the host moves one that was the old project's); and the line
 * for a new client that took it off another client's project, as the host does. `clientOf` is
 * each project's client key by project key, from the pickers' rows; an unknown project says nothing.
 */
export function avalonWorkClientStays(
  item: Pick<AvalonRecordDetail, "party" | "project" | "changes">,
  clientOf: ReadonlyMap<string, string | null>,
): string | null {
  const { party, project } = item;
  const last = item.changes.reduce<AvalonRecordDetail["changes"][number] | null>(
    (newest, change) => (newest === null || change.seq > newest.seq ? change : newest),
    null,
  );
  const moved = last?.fields.find((field) => field.field === "project");
  if (
    party !== undefined &&
    project === undefined &&
    moved?.to === null &&
    moved.from !== null &&
    last?.fields.some((field) => field.field === "party") === true
  ) {
    const was = clientOf.get(moved.from);
    return was == null || was === party.key ? null : AVALON_WORK_NEW_COPY.projectLeft(moved.from);
  }
  if (party === undefined || project === undefined || last === null || moved === undefined)
    return null;
  if (moved.to !== project.key || last.fields.some((field) => field.field === "party")) return null;
  const now = clientOf.get(project.key);
  const before = moved.from === null ? null : clientOf.get(moved.from);
  if (now === undefined || before === undefined) return null;
  return now === party.key || before === party.key
    ? null
    : AVALON_WORK_NEW_COPY.clientStays(party.title);
}

/**
 * How a task reached its holder: handed back, or given by someone (an agent that gave it on its
 * own over the authority it gave it with), through the agent a person asked. Null when nobody gave it.
 */
export function avalonWorkGiven(
  item: Pick<
    AvalonRecordDetail,
    | "assignedBy"
    | "assignedByAgent"
    | "assignedAt"
    | "changes"
    | "handedBack"
    | "state"
    | "owner"
    | "createdBy"
  >,
):
  | { readonly kind: "handedBack"; readonly by: AvalonWorkPrincipal; readonly at: string }
  | { readonly kind: "handedBackChange"; readonly by: AvalonWorkActor; readonly at: string }
  | {
      readonly kind: "gave";
      readonly giver: AvalonWorkPrincipal;
      readonly via: AvalonWorkActor | null;
      readonly at: string | null;
    }
  | null {
  const giver: AvalonWorkPrincipal | null =
    item.assignedByAgent === undefined
      ? item.assignedBy
      : { _tag: "agent", agentId: item.assignedByAgent };
  const lastMove = item.changes.find((change) => change.fields.some((f) => f.field === "owner"));
  if (item.handedBack !== undefined && !avalonWorkClosed(item.state))
    return { kind: "handedBack", by: item.handedBack.by, at: item.handedBack.at };
  if (lastMove !== undefined && lastMove.fields.some((f) => f.field === "handedBack"))
    return { kind: "handedBackChange", by: lastMove.by, at: lastMove.at };
  if (
    giver === null ||
    avalonWorkSamePrincipal(giver, item.owner) ||
    // An agent that made the task for itself was given it by no one.
    (item.assignedByAgent === undefined &&
      lastMove?.kind === "created" &&
      item.createdBy._tag !== "system" &&
      avalonWorkSamePrincipal(item.createdBy, item.owner))
  )
    return null;
  return {
    kind: "gave",
    giver,
    via:
      giver._tag === "person" && lastMove !== undefined && lastMove.by._tag === "agent"
        ? lastMove.by
        : null,
    at: item.assignedAt,
  };
}

export function avalonWorkItemView(
  item: AvalonRecordDetail,
  names: AvalonWorkNames,
  now: Date,
  changesCap: number,
  place: AvalonWorkPlace,
  m: M = mSource,
): AvalonWorkItemView {
  const row = avalonWorkRow(item, names, now);
  const category = item.category === null ? null : CATEGORY_LABEL[item.category];
  const milestone = item.tasks !== undefined || avalonWorkEntryKind(item.key).noun === "milestone";
  const progress = item.milestoneProgress ?? {
    done: item.tasks?.filter((task) => task.state === "done").length ?? 0,
    total: item.tasks?.filter((task) => task.state !== "dropped").length ?? 0,
  };
  // A milestone is due on a day in the company's zone, even one an agent or import gave a time.
  const due = { dueAt: item.dueAt, dueAllDay: item.dueAllDay || milestone };
  const dueDate = item.dueAt === null ? null : new Date(item.dueAt);
  const deadline =
    !milestone || dueDate === null || Number.isNaN(dueDate.getTime())
      ? null
      : avalonWhenFormat("dayYear", { zone: avalonWorkDueZone(true, names) ?? undefined }).format(
          dueDate,
        );
  const ownerName = avalonWorkName(item.owner, names);
  const move = avalonWorkGiven(item);
  const giver: AvalonWorkPrincipal | null =
    item.assignedByAgent === undefined
      ? item.assignedBy
      : { _tag: "agent", agentId: item.assignedByAgent };
  const lastMove = item.changes.find((change) => change.fields.some((f) => f.field === "owner"));
  const handBack = lastMove?.fields.find((f) => f.field === "handedBack");
  const given =
    move === null
      ? null
      : move.kind === "handedBack"
        ? `Handed back by ${avalonWorkName(move.by, names, "you")} · ${formatAvalonTime(new Date(move.at), now)}`
        : move.kind === "handedBackChange"
          ? `${avalonWorkActorName(move.by, names)} handed this back · ${formatAvalonTime(new Date(move.at), now)}`
          : [
              `${avalonWorkName(move.giver, names)} gave this to ${avalonWorkName(item.owner, names, "you")}${move.via === null ? "" : `, via ${avalonWorkActorName(move.via, names)}`}`,
              move.at === null ? null : formatAvalonTime(new Date(move.at), now),
            ]
              .filter((part) => part !== null)
              .join(" · ");
  // The latest link to one target says the most: "PR #12 merged" over "PR #12".
  const notes = item.notes.trim();
  // Only a host that takes changes sends a task's own change number.
  const editable = item.seq !== undefined;
  const isClosed = avalonWorkClosed(item.state);
  const can = item.can ?? olderHostCan(item, editable, isClosed, names);
  const links = new Map<string, AvalonWorkLinkView>();
  for (const link of item.links) {
    const view = linkView(link, item.working, place, item.can?.links === true);
    if (view !== null) links.set(view.key, view);
  }
  const suggested = !item.confirmed && !isClosed;
  const lead = item.owner._tag === "agent";
  return {
    key: item.key,
    rev: item.rev,
    // A sheet's title: its key is a reference, never a title.
    heading: milestone ? m(AVALON_WORK_MILESTONE.label) : (category ?? "Task"),
    milestoneSummary: !milestone
      ? null
      : [
          deadline === null ? m(msg("No deadline")) : m(msg`Due ${{ deadline }}`),
          m(msg`${{ done: progress.done }} of ${{ total: progress.total }} completed`),
        ].join(" · "),
    title: item.title,
    state: item.state,
    status: row.status,
    late: item.late,
    owner: {
      principal: item.owner,
      name: ownerName,
      avatar: row.ownerAvatar,
      lead: item.owner._tag === "agent",
      retired: row.ownerRetired,
    },
    due: avalonWorkDueText(due, names, now),
    given,
    reason: handBack !== undefined ? (handBack.to ?? null) : item.reason?.trim() || null,
    handBackTo:
      !isClosed && isMe(item.owner, names) && giver !== null && !isMe(giver, names)
        ? avalonWorkName(giver, names)
        : null,
    remarks: [
      // A host that can't take the answer here still takes it in chat.
      suggested && !editable
        ? "An agent picked this up on its own. Tell it in chat whether to keep it."
        : null,
      item.side === "theirs"
        ? `${item.party?.title ?? "The other side"} owes this. Whoever has it chases it.`
        : null,
      item.afterReading === undefined
        ? null
        : `${item.afterReading.made ? "Made" : "Changed"} after reading: ${item.afterReading.source}`,
    ].filter((part) => part !== null),
    notes: notes === "" ? null : notes,
    links: [...links.values()],
    history: item.changes.map((change) => ({
      key: String(change.seq),
      when: formatAvalonTime(new Date(change.at), now),
      text: avalonWorkChangeText(
        change,
        names,
        now,
        item.list === "invoices" || item.list === "receipts" ? item.list : "work",
      ),
    })),
    historyNote: item.changes.length >= changesCap ? "Earlier history isn't shown." : null,
    assignLabel: can.give ? "Give to someone else" : null,
    editable,
    closed: isClosed,
    suggestion: suggested
      ? `${item.createdBy._tag === "agent" ? avalonWorkActorName(item.createdBy, names) : "An agent"} suggested this task.`
      : null,
    takeBack: can.takeBack,
    leadNote: !lead
      ? null
      : row.ownerRetired
        ? isClosed
          ? `${ownerName} is retired, so reopening leaves this with nobody working on it. Give it to someone else, or restore ${ownerName}.`
          : `${ownerName} is retired, so nobody is working on this. Give it to someone else, or restore ${ownerName}.`
        : isClosed
          ? `Reopening gives it back to ${ownerName} to do.`
          : `${ownerName} ${item.working ? "is working on this now" : "has this"}. Marking it done, dropping it or taking it back tells ${ownerName} to stop.`,
    dueDay: avalonWorkAllDay(item.dueAt, due.dueAllDay, names),
    waitingOn: item.state === "waiting" ? item.waitingOn : null,
    party: item.party === undefined ? null : { key: item.party.key, title: item.party.title },
    project:
      item.project === undefined ? null : { key: item.project.key, title: item.project.title },
    milestone:
      item.milestone === undefined
        ? null
        : { key: item.milestone.key, title: item.milestone.title },
    tasks:
      item.tasks === undefined ? null : item.tasks.map((task) => avalonWorkRow(task, names, now)),
    side: item.side,
    // A task is private only by its own label; whoever holds it still sees it.
    privacy: avalonWorkPrivacy({
      sensitive: item.sensitive,
      inherited: false,
      because: "its client or project",
      privateNote: `Only ${markerWord(item.markedBy ?? null, names) ?? "you"}, owners and whoever holds it see this.`,
    }),
    shared: item.shared === true,
    markedBy: item.markedBy ?? null,
    can,
    repeat:
      item.repeat === undefined ? null : { rule: item.repeat, text: avalonRepeatText(item.repeat) },
    steps: avalonWorkSteps({ ...item, can }),
    urgent: item.urgent === true,
  };
}

/**
 * Who a private mark keeps a task to, in this reader's words: null for "you". An older host, or a
 * mark from before it was recorded, reads as the owner's.
 */
const markerWord = (
  markedBy: AvalonPersonId | null,
  names: Pick<AvalonWorkNames, "me" | "owner" | "people">,
): string | null =>
  markedBy === null
    ? ownerWord(names)
    : markedBy === names.me
      ? null
      : avalonMidSentence(avalonWorkName({ _tag: "person", personId: markedBy }, names));

/** A host from before `can`: it took what its sheet offered then, and checked on the write. */
const olderHostCan = (
  item: AvalonRecordDetail,
  editable: boolean,
  closed: boolean,
  names: AvalonWorkNames,
): AvalonRecordCan => ({
  states: editable
    ? (["open", "doing", "waiting", "done", "dropped"] as const).filter(
        (state) => state !== item.state,
      )
    : [],
  edit: editable,
  party: editable,
  project: editable,
  clearProject: editable,
  give: !closed,
  takeBack: !closed && !isMe(item.owner, names),
  mark: editable,
  unmark: editable,
  share: editable,
  confirm: editable && !item.confirmed && !closed,
});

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

/** What a screen showing one task shows. */
export type AvalonWorkItemState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly item: AvalonRecordDetail };

/**
 * `given` is the host's answer to the owner's last hand-over, shown until a read catches up
 * with it, so the new owner is on screen the moment the host says so.
 */
export function avalonWorkItemState(
  result: AsyncResult.AsyncResult<AvalonRecordDetail, unknown>,
  given: AvalonRecordDetail | null,
): AvalonWorkItemState {
  const read = Option.getOrNull(AsyncResult.value(result));
  // A link or a project's note leaves `rev` alone: at the same `rev` the fresh read wins unless the
  // answer has seen more of the entry's changes (`seq`, links included).
  const item =
    given !== null &&
    (read === null ||
      given.rev > read.rev ||
      (given.rev === read.rev && (given.seq ?? -1) > (read.seq ?? -1)))
      ? given
      : read;
  if (
    AsyncResult.isFailure(result) &&
    avalonWorkFailuresOf(result.cause).some(
      (error) =>
        (isAvalonChatError(error) && error.reason === "not_found") || avalonWorkRefused(error),
    )
  )
    return { _tag: "gone" };
  if (item !== null) return { _tag: "ready", item };
  return AsyncResult.isFailure(result) ? { _tag: "failed" } : { _tag: "loading" };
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
  leadsHint:
    "Given to an agent, it starts right away and works with your access. Its progress shows here.",
  people: "People",
  /** A re-invited teammate who hasn't opened the new link yet. */
  invited: "Invited, hasn't joined yet",
};

/** Who a task can go to: the org's leads, then its people with the viewer first. */
export function avalonWorkAssignees(input: {
  readonly orgs: AvalonOrgsListResult | null;
  readonly orgId: AvalonOrgId;
  readonly people: ReadonlyArray<AvalonPerson> | null;
  readonly names: AvalonWorkNames;
  readonly current: AvalonWorkPrincipal | null;
  /** People whose device still opens Avalon; when given, others are offered only if they hold it now. */
  readonly joined?: ReadonlyArray<AvalonPersonId> | null;
  /** People re-invited who haven't opened the new link yet; listed as invited. */
  readonly invited?: ReadonlyArray<AvalonPersonId> | null;
}): {
  readonly leads: ReadonlyArray<AvalonWorkAssignee>;
  readonly people: ReadonlyArray<AvalonWorkAssignee>;
} {
  const { names, current } = input;
  const view = (principal: AvalonWorkPrincipal): AvalonWorkAssignee => ({
    key: avalonWorkPrincipalKey(principal),
    principal,
    name: avalonWorkName(principal, names),
    avatar: avalonWorkAvatar(principal),
    current: avalonWorkSamePrincipal(principal, current),
  });
  const org = input.orgs?.orgs.find((held) => held.orgId === input.orgId);
  const me = input.orgs?.me.find((held) => held.orgId === input.orgId)?.personId;
  const listed = (input.people ?? []).filter((person) => person.personId !== me);
  const isCurrent = (personId: AvalonPersonId) =>
    avalonWorkSamePrincipal({ _tag: "person", personId }, current);
  const others =
    input.joined == null
      ? listed.map((person) => view({ _tag: "person", personId: person.personId }))
      : avalonPickablePeople(
          listed,
          [
            ...input.joined,
            ...listed.flatMap((person) => (isCurrent(person.personId) ? [person.personId] : [])),
          ],
          input.invited ?? [],
        ).map(({ person, invited }) => {
          const shown = view({ _tag: "person", personId: person.personId });
          return invited ? { ...shown, invited: true as const } : shown;
        });
  return {
    leads: (org?.agents ?? [])
      .filter((agent) => !agent.retired)
      .map((agent) => view({ _tag: "agent", agentId: agent.agentId })),
    people: me === undefined ? others : [view({ _tag: "person", personId: me }), ...others],
  };
}

// Adding a task

export interface AvalonWorkDraft {
  readonly title: string;
  /** Null keeps it with the owner. */
  readonly owner: AvalonWorkPrincipal | null;
  /** A calendar day, `YYYY-MM-DD`; null for no date. */
  readonly due: string | null;
  readonly notes: string;
  readonly party: AvalonWorkRef | null;
  readonly project: AvalonWorkRef | null;
  /** Who owes it, which makes it an obligation; null for a plain task about the client. */
  readonly side: AvalonRecordSide | null;
  /** How it comes back once closed; null when it doesn't. */
  readonly repeat: AvalonRepeatRule | null;
  /** The deal a promise sits on, when made from the deal's page. */
  readonly deal?: AvalonWorkRef | null;
  /** Where a promise was made, in the person's own words; empty for unsaid. */
  readonly from?: string;
  /** Who else is on it besides its holder; absent or empty for nobody. */
  readonly alsoOn?: ReadonlyArray<AvalonWorkPrincipal>;
}

/**
 * The form's holder set to `owner` (null keeps it with the reader, `me`): whoever now holds it
 * leaves the list of who else is on it, as the host would refuse them there.
 */
export function avalonWorkDraftHolder(
  draft: AvalonWorkDraft,
  owner: AvalonWorkPrincipal | null,
  me: AvalonPersonId | null,
): AvalonWorkDraft {
  const holder: AvalonWorkPrincipal | null =
    owner ?? (me === null ? null : { _tag: "person", personId: me });
  return {
    ...draft,
    owner,
    alsoOn: (draft.alsoOn ?? []).filter((who) => !avalonWorkSamePrincipal(who, holder)),
  };
}

export const AVALON_WORK_NO_DRAFT: AvalonWorkDraft = {
  title: "",
  owner: null,
  due: null,
  notes: "",
  party: null,
  project: null,
  side: null,
  repeat: null,
};

/** A form opened from a client, a deal or a project starts out about it. */
export const avalonWorkDraftFor = (
  about: Partial<Pick<AvalonWorkDraft, "party" | "project" | "side" | "deal">>,
): AvalonWorkDraft => ({ ...AVALON_WORK_NO_DRAFT, ...about });

/** The form's name and its first field, which say whose move it is when a client is set. */
export function avalonWorkDraftWords(draft: Pick<AvalonWorkDraft, "party" | "side">): {
  readonly title: string;
  readonly titleLabel: string;
} {
  if (draft.party === null || draft.side === null)
    return {
      title: AVALON_WORK_NEW,
      titleLabel: AVALON_WORK_NEW_COPY.titleLabel,
    };
  return draft.side === "theirs"
    ? {
        title: `What ${draft.party.title} owes you`,
        titleLabel: "What they owe",
      }
    : {
        title: `What you owe ${draft.party.title}`,
        titleLabel: "What you owe them",
      };
}

export const AVALON_WORK_NEW_COPY = {
  title: AVALON_WORK_NEW,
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

/** What happens next, said before the owner commits to it. */
export function avalonWorkDraftHint(draft: AvalonWorkDraft, names: AvalonWorkNames): string | null {
  if (draft.owner === null && draft.side === "theirs" && draft.party !== null)
    return `Whoever looks after ${draft.party.title} chases it.`;
  return draft.owner?._tag === "agent"
    ? `${avalonWorkName(draft.owner, names)} starts on it right away. Its progress shows here.`
    : null;
}

const pad = (value: number) => String(value).padStart(2, "0");
/** A local calendar day as the host takes it for an all-day date. */
export const avalonWorkDayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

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
): ReadonlyArray<{ readonly label: string; readonly day: string }> {
  const today = avalonCivilDay(now, zone);
  const at = (days: number) => civilDayOf(new Date(today.getTime() + days * AVALON_DAY_MS));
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

export type AvalonWorkDraftCheck =
  | {
      readonly ok: true;
      readonly input: Omit<AvalonWorkCreateInput, "orgId" | "clientRequestId">;
    }
  | { readonly ok: false; readonly problem: string };

export function avalonWorkDraftCheck(draft: AvalonWorkDraft): AvalonWorkDraftCheck {
  const title = draft.title.trim();
  if (title === "") return { ok: false, problem: "Say what needs doing." };
  if (title.length > AVALON_WORK_TITLE_MAX)
    return { ok: false, problem: AVALON_WORK_TITLE_TOO_LONG };
  const notes = draft.notes.trim();
  if (notes.length > AVALON_WORK_NOTES_MAX)
    return { ok: false, problem: "Those notes are too long. Say the rest in chat." };
  if (draft.due !== null && !dayPattern.test(draft.due))
    return { ok: false, problem: "That date doesn't look right." };
  if (draft.repeat !== null && draft.due === null)
    return { ok: false, problem: AVALON_WORK_REPEAT.needsDue };
  const promise = draft.side !== null && draft.party !== null;
  const from = promise ? (draft.from ?? "").trim() : "";
  return {
    ok: true,
    input: {
      title,
      ...(draft.owner === null ? {} : { owner: draft.owner }),
      ...(draft.due === null ? {} : { dueAt: draft.due, dueAllDay: true }),
      ...(notes === "" ? {} : { notes }),
      ...(draft.party === null ? {} : { party: draft.party.key }),
      ...(draft.project === null ? {} : { project: draft.project.key }),
      // Who owes it only means something between us and a client.
      ...(draft.side === null || draft.party === null
        ? {}
        : {
            category: "obligation" as const,
            ...(draft.side === "theirs" ? { side: "theirs" as const } : {}),
          }),
      ...(draft.repeat === null ? {} : { repeat: draft.repeat }),
      ...(draft.deal === null || draft.deal === undefined ? {} : { deal: draft.deal.key }),
      ...(from === "" ? {} : { from }),
      ...(draft.alsoOn === undefined || draft.alsoOn.length === 0 ? {} : { alsoOn: draft.alsoOn }),
    },
  };
}

// The owner's changes

const AVALON_WORK_CLOSED_GIVE = "This task is closed. Reopen it before giving it to someone.";

/** What the owner was doing when the host refused, where that changes what to say. */
type Refused = "give" | "decline" | null;

/** Why a change didn't go through, in words for the owner (`avalonFailure`). */
function problemOf(error: unknown, doing: Refused): string {
  if (isAvalonChatError(error) && error.reason === "invalid_state") {
    if (doing === "give") return AVALON_WORK_CLOSED_GIVE;
    if (doing === "decline") return "This is already one of your tasks. Drop it instead.";
  }
  return avalonFailureText(error, "That didn't go through.", {
    gone: "That isn't there any more. Someone may have left, or the task was removed.",
    device: "This device isn't allowed to change Work.",
  });
}

type Sent<A> = Promise<AtomCommandResult<A, unknown>>;

export type AvalonWorkChangeResult =
  | { readonly ok: true; readonly item: AvalonRecordDetail }
  | {
      readonly ok: false;
      readonly problem: string;
      /** The task moved on since it was read: show the latest before trying again. */
      readonly changed: boolean;
    };

/** The host's answer to a change, as the task or a reason in words. */
export function avalonWorkSettled(
  result: AtomCommandResult<AvalonRecordDetail, unknown>,
  doing: Refused = null,
): AvalonWorkChangeResult {
  if (AsyncResult.isSuccess(result)) return { ok: true, item: result.value };
  const error = squashAtomCommandFailure(result);
  return {
    ok: false,
    problem: problemOf(error, doing),
    changed: isAvalonChatError(error) && error.reason === "conflict",
  };
}

/** Adding a task and giving one to someone, each answered with the task or a reason in words. */
/**
 * The host's latest answers to the owner's changes, per task, shared by every screen on one host
 * and org, so a screen whose own read is behind still sends the revision the host is at.
 */
export interface AvalonWorkAnswers {
  readonly get: (key: AvalonRecordKey) => AvalonRecordDetail | undefined;
  readonly put: (item: AvalonRecordDetail) => void;
}

/** The answers kept for one host and org, each with the person it answered. */
export type AvalonWorkAnswersHeld = Readonly<
  Record<string, { readonly viewer: string | null; readonly item: AvalonRecordDetail }>
>;

/** This person's answer for a task; the next person signed in on the same host gets none. */
export const avalonWorkAnswerOf = (
  held: AvalonWorkAnswersHeld,
  key: string,
  viewer: string | null,
): AvalonRecordDetail | undefined => (held[key]?.viewer === viewer ? held[key].item : undefined);

/** The answers with this one kept, unless the same person already holds one as new. */
export function avalonWorkAnswerKept(
  held: AvalonWorkAnswersHeld,
  item: AvalonRecordDetail,
  viewer: string | null,
): AvalonWorkAnswersHeld {
  const one = held[item.key];
  if (one !== undefined && one.viewer === viewer && one.item.rev >= item.rev) return held;
  return { ...held, [item.key]: { viewer, item } };
}

/** A task as held, or the host's newer answer to a change made to it from any screen. */
export function avalonWorkNewest<R extends AvalonRecord>(
  record: R,
  answers?: AvalonWorkAnswers,
): R {
  const answer = answers?.get(record.key);
  return answer !== undefined && answer.rev > record.rev ? { ...record, ...answer } : record;
}

export function createAvalonWorkActions(options: {
  readonly orgId: AvalonOrgId;
  readonly answers?: AvalonWorkAnswers;
  readonly create: (input: AvalonWorkCreateInput) => Sent<AvalonRecordDetail>;
  readonly assign: (input: AvalonWorkAssignInput) => Sent<AvalonRecordDetail>;
  /** Reads a task again after the host refused a change to it. */
  readonly reread: (key: AvalonRecordKey) => void;
}) {
  const { orgId } = options;
  return {
    /** `requestId` stays the same across retries of one form, so a retry never adds a second. */
    add: async (
      input: Omit<AvalonWorkCreateInput, "orgId" | "clientRequestId">,
      requestId: string,
    ): Promise<AvalonWorkChangeResult> =>
      avalonWorkSettled(await options.create({ orgId, ...input, clientRequestId: requestId })),
    /** Hands it over as the owner saw it; the host refuses if it changed since. */
    give: async (
      item: { readonly key: AvalonRecordKey; readonly rev: number },
      to: AvalonWorkPrincipal,
    ): Promise<AvalonWorkChangeResult> => {
      const rev = Math.max(item.rev, options.answers?.get(item.key)?.rev ?? 0);
      const outcome = avalonWorkSettled(
        await options.assign({ orgId, key: item.key, to, rev }),
        "give",
      );
      if (outcome.ok) options.answers?.put(outcome.item);
      else options.reread(item.key);
      return outcome;
    },
  };
}

export type AvalonWorkActions = ReturnType<typeof createAvalonWorkActions>;
