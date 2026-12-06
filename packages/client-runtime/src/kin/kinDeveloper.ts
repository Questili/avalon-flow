import {
  KIN_WHY_NO_TURN_CODES,
  type KinMessage,
  type KinMessageId,
  type KinWhyCode,
  type KinWhyEntry,
  type KinWhyHealthEntry,
  type KinWhyPushOutcome,
} from "@t3tools/contracts";

import { KIN_RETRY } from "./kinAnswers.ts";
import { KIN_WHY_ENGLISH } from "./kinWhy.ts";

/**
 * The developer panel's sections, in the order it lists them. Each answers one question a
 * developer asks, from one owner-level read. "Who can do what" goes after `allowances` once its
 * read lands.
 */
export const KIN_DEVELOPER_SECTIONS = [
  "chat",
  "blocks",
  "turns",
  "messages",
  "notifications",
  "scheduled",
  "held",
  "allowances",
] as const;
export type KinDeveloperSection = (typeof KIN_DEVELOPER_SECTIONS)[number];

export const KIN_DEVELOPER_SECTION_COPY = {
  chat: {
    label: "This chat",
    heading: "What happened in this chat",
    empty: "Nothing was recorded for this chat in the last 7 days.",
  },
  blocks: {
    label: "Blocks",
    heading: "What Avalon Flow's rules stopped",
    empty: "Nothing was blocked in this time.",
  },
  turns: {
    label: "Turns",
    heading: "Turns that failed, stalled or sent no reply",
    empty: "Every turn in the last 7 days finished with a reply.",
  },
  messages: {
    label: "No turn",
    heading: "Messages that started no turn",
    empty: "Every message in the last 7 days started a turn.",
  },
  notifications: {
    label: "Notifications",
    heading: "Who was to be told, and what happened",
    empty: "No notification decisions in the last 7 days.",
  },
  scheduled: {
    label: "Scheduled",
    heading: "Scheduled runs that did nothing",
    empty: "Every scheduled run in the last 7 days ran.",
  },
  held: {
    label: "Held",
    heading: "What is held or waiting now",
    empty: "Nothing is held or waiting.",
  },
  allowances: {
    label: "Allowances",
    heading: "Allowances and host health",
    empty: "No allowances or host conditions to show.",
  },
} as const satisfies Record<
  KinDeveloperSection,
  { readonly label: string; readonly heading: string; readonly empty: string }
>;

export const kinDeveloperSection = (value: string | null): KinDeveloperSection | null =>
  KIN_DEVELOPER_SECTIONS.find((section) => section === value) ?? null;

export const KIN_DEVELOPER_PANEL_COPY = {
  open: "Open developer panel",
  section: "Section",
  server: "Server",
  refresh: "Refresh",
  reconnecting: "Reconnecting. Rows below are from before the connection dropped.",
  notPermitted: "Only the owner or a co-owner can see this server's records.",
  thisTurn: "This reply",
  thisMessage: "This message",
  wholeChat: "Whole chat",
  happened: "What happened",
  nothingForReply: "Nothing was recorded for this reply.",
  turnMatch: "Blocks recorded during this reply's turn, in any chat it reached.",
  nothingForMessage: "Nothing was recorded for this message.",
  blocked: "What was blocked",
  turnHint: "What happened in this reply",
  messageHint: "Why no reply",
  more: "Show more",
  capped: (shown: number) => `Showing the newest ${shown}. Narrow it to a chat to see more.`,
  noneInNewest: (read: number) =>
    `None in the newest ${read} records read so far. Show more to look further back.`,
  failed: "Couldn't read these records.",
  unsupported: "This server is older and doesn't keep these records yet.",
  retry: KIN_RETRY,
  chatYouCantOpen: "a chat you can't open",
  directChat: "Direct chat",
  noSetTime: "No set time",
  releasesAt: (when: string) => `Releases at ${when}`,
  heldUntil: (when: string) => `Held until ${when}`,
  attempts: (count: number) => (count === 1 ? "1 attempt" : `${count} attempts`),
  httpStatus: (status: number) => `Gateway answered ${status}`,
  took: (minutes: number) => (minutes < 1 ? "took under a minute" : `took ${minutes} min`),
  turn: "Turn",
  note: "Not a refusal",
  usedOf: (used: string, limit: string) => `${used} of ${limit}`,
  used: (used: string) => `${used} used`,
  version: (version: string) => `version ${version}`,
  noLimit: "no separate limit",
  resets: (when: string) => `resets ${when}`,
  asked: (name: string) => `asked ${name}`,
} as const;

/** The why feeds' rows, by what each is, in a few words. */
const KINDS: Readonly<Record<KinWhyEntry["kind"], string>> = {
  turn: "Turn",
  event: "Queued work",
  message: "Message",
  trigger: "Scheduled slot",
  offline: "Missed while offline",
  delivery: "Expected delivery",
  mail_rule: "Mail rule",
  push: "Notification",
  held_post: "Held post",
  handoff: "Handoff",
  ask: "Question card",
  connection_ask: "Connection card",
  profile_change: "Profile change card",
};
export const kinWhyKindLabel = (kind: KinWhyEntry["kind"]) => KINDS[kind];

const SUBJECTS: Readonly<Record<NonNullable<KinWhyEntry["subject"]>, string>> = {
  reminder: "Reminder",
  deferral: "Deferred work",
  routine: "Routine",
  scheduled_task: "Scheduled task",
  check_in: "Check-in",
  scheduled: "Scheduled item",
  message: "Message",
  card_tap: "Card tap",
  mail_rule: "Mail rule",
};
export const kinWhySubjectLabel = (subject: NonNullable<KinWhyEntry["subject"]>) =>
  SUBJECTS[subject];

/** `sent` is the gateway accepting it, never proof that the phone showed it. */
const OUTCOMES: Readonly<Record<KinWhyPushOutcome, string>> = {
  sent: "Accepted by the gateway",
  quiet: "Sent quietly",
  badge: "Badge only",
  suppressed: "Not sent now",
  dropped: "Dropped",
  skipped: "No way to send",
  failed: "Send refused",
};
export const kinWhyPushOutcomeLabel = (outcome: KinWhyPushOutcome) => OUTCOMES[outcome];

const HEALTH: Readonly<Record<KinWhyHealthEntry["kind"], string>> = {
  agent_units: "Owner-level agent units today",
  teammate_units: "Teammates' agent units today",
  delegated_units: "Delegated task units today",
  scheduled_runs: "Scheduled runs today",
  shared_memory_writes: "Shared memory saves, last 24 hours",
  shared_memory_bytes: "Shared memory size saved, last 24 hours",
  pictures: "Pictures this month",
  mail_rule_allowance: "Mail rule runs this month",
  host_trouble: "Host trouble",
  hidden_model: "Hidden model",
  provider_plan: "Provider plan",
  migration: "Database",
  memory_repository: "Memory repository",
  github_guard: "GitHub command guard",
  background_errors: "Background errors",
};
export const kinWhyHealthLabel = (kind: KinWhyHealthEntry["kind"]) => HEALTH[kind];

const english: Readonly<Partial<Record<string, readonly [string, string]>>> = KIN_WHY_ENGLISH;

/** A code's title and explanation; a code this app has no words for shows as the code itself. */
export function kinWhyWords(code: KinWhyCode | string): {
  readonly title: string;
  readonly explanation: string | null;
} {
  const words = Object.hasOwn(english, code) ? english[code] : undefined;
  return words === undefined
    ? { title: code, explanation: null }
    : { title: words[0], explanation: words[1] };
}

/** The why rows a section lists: turns and queued work for "Turns", bare messages for "No turn". */
export function kinWhySectionRows(
  section: "turns" | "messages",
  entries: ReadonlyArray<KinWhyEntry>,
): ReadonlyArray<KinWhyEntry> {
  return entries.filter(
    (entry) => (entry.kind === "message" || NO_TURN.has(entry.code)) === (section === "messages"),
  );
}

const NO_TURN: ReadonlySet<string> = new Set<KinWhyCode>(KIN_WHY_NO_TURN_CODES);

/** The longest list a section draws before asking for a narrower view. */
export const KIN_DEVELOPER_ROW_CAP = 200;

type FeedMessage = Pick<KinMessage, "messageId" | "author">;

/**
 * People's messages that no agent message follows before the next person's message: where a
 * developer asks "why no reply?". Read only from what the chat already holds. While an agent is
 * working in the chat, the messages since its last reply may still get one, so none of them count.
 */
export function kinDeveloperUnanswered(
  messages: ReadonlyArray<FeedMessage>,
  working: boolean,
): ReadonlySet<KinMessageId> {
  const unanswered = new Set<KinMessageId>();
  let sinceReply: Array<KinMessageId> = [];
  for (const message of messages) {
    if (message.author._tag === "human") sinceReply.push(message.messageId);
    else if (message.author._tag === "agent") {
      for (const earlier of sinceReply.slice(0, -1)) unanswered.add(earlier);
      sinceReply = [];
    }
  }
  if (!working) for (const waiting of sinceReply) unanswered.add(waiting);
  return unanswered;
}
