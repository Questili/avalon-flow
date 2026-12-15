import {
  formatKinWhen,
  KIN_BLOCK_NOTE_RULES,
  kinHasActiveWakeup,
  KIN_WHY_NO_TURN_CODES,
  type EnvironmentId,
  type KinBlock,
  type KinBlocksRecentInput,
  type KinChatId,
  type KinMessage,
  type KinMessageId,
  type KinOrgId,
  type KinPresence,
  type KinWakeupId,
  type KinWhyChatInput,
  type KinWhyCode,
  type KinWhyEntry,
  type KinWhyHealthEntry,
  type KinWhyPushOutcome,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { Atom } from "effect/reactivity";

import { KIN_RETRY } from "./kinAnswers.ts";
import { KIN_DEVELOPER_COPY, kinBlockAttempt, kinBlockPlace, kinBlockRule } from "./kinBlocks.ts";
import type { KinBlockDays } from "./kinBlocks.ts";
import type { KinClient } from "./kinClient.ts";
import type { KinRouteHost } from "./kinHost.ts";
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
  loading: "Reading records",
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
  unreadableOf: (used: string, total: string) => `${used} of ${total} mails`,
  used: (used: string) => `${used} used`,
  version: (version: string) => `version ${version}`,
  noLimit: "no separate limit",
  resets: (when: string) => `resets ${when}`,
  asked: (name: string) => `asked ${name}`,
  showing: (server: string) => `Showing ${server}`,
  turnOnPhone:
    "On this phone only: long-press a reply, or a message that got none, to see what happened, and open a screen that explains blocks, missing replies, notifications, scheduled runs and allowances.",
  noChatPhone:
    "Long-press a reply, or a message that got none, in a chat to see what happened in it.",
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
const kinWhyKindLabel = (kind: KinWhyEntry["kind"]) => KINDS[kind];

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
const kinWhySubjectLabel = (subject: NonNullable<KinWhyEntry["subject"]>) => SUBJECTS[subject];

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
const kinWhyPushOutcomeLabel = (outcome: KinWhyPushOutcome) => OUTCOMES[outcome];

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
  mail_sender_checks: "Mail sender checks",
};
const kinWhyHealthLabel = (kind: KinWhyHealthEntry["kind"]) => HEALTH[kind];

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
type HintMessage = Pick<KinMessage, "messageId" | "author" | "sourceWakeupId">;

/**
 * People's messages that no agent message follows before the next person's message: where a
 * developer asks "why no reply?". Read only from what the chat already holds. While an agent is
 * working in the chat, the messages since its last reply may still get one, so none of them count.
 */
export function kinDeveloperUnanswered(
  messages: ReadonlyArray<FeedMessage>,
  now: { readonly working: boolean; readonly connected: boolean },
): ReadonlySet<KinMessageId> {
  const unanswered = new Set<KinMessageId>();
  // Disconnected, there is no working signal, so a reply on its way would look missing.
  if (!now.connected) return unanswered;
  let sinceReply: Array<KinMessageId> = [];
  for (const message of messages) {
    if (message.author._tag === "human") sinceReply.push(message.messageId);
    else if (message.author._tag === "agent") {
      for (const earlier of sinceReply.slice(0, -1)) unanswered.add(earlier);
      sinceReply = [];
    }
  }
  if (!now.working) for (const waiting of sinceReply) unanswered.add(waiting);
  return unanswered;
}

/** What a chat's developer hints are drawn from: its unanswered messages and the turns still working. */
export function kinDeveloperChatHints(
  messages: ReadonlyArray<FeedMessage>,
  now: { readonly presence: ReadonlyArray<KinPresence>; readonly connected: boolean },
) {
  const working = new Set<KinWakeupId>(
    now.presence.flatMap((line) => (kinHasActiveWakeup(line) ? [line.wakeupId] : [])),
  );
  return {
    unanswered: kinDeveloperUnanswered(messages, {
      working: working.size > 0,
      connected: now.connected,
    }),
    working,
  };
}

/**
 * The reply or message a developer hint on this message opens, or null: a reply whose turn has
 * finished, or a person's message that got no reply.
 */
export function kinDeveloperHint(
  message: HintMessage,
  hints: ReturnType<typeof kinDeveloperChatHints>,
): { readonly wakeupId: KinWakeupId | null; readonly messageId: KinMessageId } | null {
  const wakeupId = message.author._tag === "agent" ? (message.sourceWakeupId ?? null) : null;
  if (wakeupId !== null)
    return hints.working.has(wakeupId) ? null : { wakeupId, messageId: message.messageId };
  return hints.unanswered.has(message.messageId)
    ? { wakeupId: null, messageId: message.messageId }
    : null;
}

/** One reply or one message in a chat, which a hint in the chat opens the panel on. */
export interface KinDeveloperFocus {
  readonly environmentId: EnvironmentId;
  readonly chatId: KinChatId;
  readonly wakeupId: KinWakeupId | null;
  readonly messageId: KinMessageId | null;
}

/** A paired server the panel can read: it answered as Avalon Flow with this person in a company. */
export const kinDeveloperServer = (host: KinRouteHost) =>
  host._tag === "host" && host.probe._tag === "ready" && host.probe.orgs.me.length > 0;

/** The server and company the panel reads, and whether its connection is live right now. */
export interface KinDeveloperTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly connected: boolean;
  /** The chat open on this server, for "This chat". */
  readonly chatId: KinChatId | null;
}

export type KinDeveloperChatFocus = Pick<KinDeveloperFocus, "chatId" | "wakeupId" | "messageId">;

/** A hint's reply or message on this server, else the chat open here; null with neither. */
export function kinDeveloperChatFocus(
  target: KinDeveloperTarget,
  focus: KinDeveloperFocus | null,
): KinDeveloperChatFocus | null {
  if (focus !== null && focus.environmentId === target.environmentId) return focus;
  return target.chatId === null ? null : { chatId: target.chatId, wakeupId: null, messageId: null };
}

/** No turn reads only its own rows, so a busy page of turns can't hide a refused message. */
export const kinDeveloperTurnsInput = (orgId: KinOrgId, section: "turns" | "messages") =>
  section === "messages" ? { orgId, noTurn: true } : { orgId };

export const kinDeveloperChatWhyInput = (
  orgId: KinOrgId,
  focus: KinDeveloperChatFocus,
): KinWhyChatInput => ({
  orgId,
  chatId: focus.chatId,
  ...(focus.wakeupId === null ? {} : { wakeupId: focus.wakeupId }),
  ...(focus.messageId === null ? {} : { messageId: focus.messageId }),
});

/** One reply's blocks wherever its turn reached (a held relay lands in another chat); else the chat's. */
export const kinDeveloperChatBlocksInput = (
  orgId: KinOrgId,
  focus: KinDeveloperChatFocus,
): KinBlocksRecentInput =>
  focus.wakeupId === null
    ? { orgId, days: 7, chatId: focus.chatId }
    : { orgId, days: 7, wakeupId: focus.wakeupId };

type KinDeveloperReads = Pick<
  KinClient,
  | "whyChat"
  | "blocksRecent"
  | "blocksTop"
  | "whyTurns"
  | "whyPush"
  | "whyTriggers"
  | "whyHeld"
  | "whyHealth"
>;

/** Every read a section shows, so Refresh, focus and coming back to the app read the same atoms. */
export function kinDeveloperAtoms(
  client: KinDeveloperReads,
  target: KinDeveloperTarget,
  open: { readonly section: KinDeveloperSection; readonly focus: KinDeveloperFocus | null },
  days: KinBlockDays,
): ReadonlyArray<Atom.Atom<unknown>> {
  const { environmentId, orgId } = target;
  const focus = kinDeveloperChatFocus(target, open.focus);
  switch (open.section) {
    case "chat":
      return focus === null
        ? []
        : [
            client.whyChat({ environmentId, input: kinDeveloperChatWhyInput(orgId, focus) }),
            client.blocksRecent({
              environmentId,
              input: kinDeveloperChatBlocksInput(orgId, focus),
            }),
          ];
    case "blocks":
      return [client.blocksTop({ environmentId, input: { orgId, days } })];
    case "turns":
    case "messages":
      return [
        client.whyTurns({ environmentId, input: kinDeveloperTurnsInput(orgId, open.section) }),
      ];
    case "notifications":
      return [client.whyPush({ environmentId, input: { orgId } })];
    case "scheduled":
      return [client.whyTriggers({ environmentId, input: { orgId } })];
    case "held":
      return [client.whyHeld({ environmentId, input: { orgId } })];
    case "allowances":
      return [client.whyHealth({ environmentId, input: { orgId } })];
  }
}

/**
 * What a feed draws from every row read so far: the section's rows up to the cap, and the honest
 * line when none are drawn. The cap counts drawn rows only, so another section's rows can't fill it.
 */
export function kinDeveloperFeedView<Row>(feed: {
  readonly read: ReadonlyArray<Row>;
  readonly hasNext: boolean;
  readonly select?: (rows: ReadonlyArray<Row>) => ReadonlyArray<Row>;
  readonly empty: string;
}): {
  readonly rows: ReadonlyArray<Row>;
  readonly quiet: string | null;
  readonly capped: boolean;
  readonly showMore: boolean;
} {
  const shown = feed.select === undefined ? feed.read : feed.select(feed.read);
  const rows = shown.slice(0, KIN_DEVELOPER_ROW_CAP);
  const capped = shown.length >= KIN_DEVELOPER_ROW_CAP;
  return {
    rows,
    quiet:
      rows.length > 0
        ? null
        : feed.hasNext
          ? KIN_DEVELOPER_PANEL_COPY.noneInNewest(feed.read.length)
          : feed.empty,
    capped,
    showMore: !capped && feed.hasNext,
  };
}

const when = (at: DateTime.Utc) => formatKinWhen(DateTime.toEpochMillis(at), "dateTime");

/** A row's small facts in order; `id` and `turn` are opaque ids, which wrap anywhere. */
export interface KinDeveloperFact {
  readonly key: string;
  readonly text: string;
}
const facts = (all: ReadonlyArray<readonly [string, string | null]>): Array<KinDeveloperFact> =>
  all.flatMap(([key, text]) => (text === null ? [] : [{ key, text }]));

/** One why row in words. `chatId` is left for the client to draw as a link or "a chat you can't open". */
export function kinWhyRowView(entry: KinWhyEntry, showKind: boolean) {
  const words = kinWhyWords(entry.code);
  const minutes =
    entry.startedAt !== null && entry.endedAt !== null
      ? Math.round(
          (DateTime.toEpochMillis(entry.endedAt) - DateTime.toEpochMillis(entry.startedAt)) /
            60_000,
        )
      : null;
  const asked = entry.targetAgentName ?? entry.targetAgentId ?? null;
  const push =
    entry.pushOutcome === null
      ? null
      : [
          kinWhyPushOutcomeLabel(entry.pushOutcome),
          entry.platform === null ? null : entry.platform === "ios" ? "iOS" : "Android",
          entry.httpStatus === null ? null : KIN_DEVELOPER_PANEL_COPY.httpStatus(entry.httpStatus),
        ]
          .filter((part) => part !== null)
          .join(" · ");
  const until =
    entry.until !== null
      ? { text: KIN_DEVELOPER_PANEL_COPY.heldUntil(when(entry.until)), muted: false }
      : entry.kind === "held_post" || entry.kind === "event" || entry.kind === "ask"
        ? { text: KIN_DEVELOPER_PANEL_COPY.noSetTime, muted: true }
        : null;
  return {
    title: words.title,
    explanation: words.explanation,
    badge:
      entry.subject !== null
        ? kinWhySubjectLabel(entry.subject)
        : showKind
          ? kinWhyKindLabel(entry.kind)
          : null,
    push,
    until,
    facts: facts([
      ["at", when(entry.at)],
      ["agent", entry.agentName ?? entry.agentId],
      ["asked", asked === null ? null : KIN_DEVELOPER_PANEL_COPY.asked(asked)],
      ["person", entry.personName ?? entry.personId],
      [
        "attempts",
        entry.attempts !== null && entry.attempts > 1
          ? KIN_DEVELOPER_PANEL_COPY.attempts(entry.attempts)
          : null,
      ],
      ["took", minutes === null ? null : KIN_DEVELOPER_PANEL_COPY.took(minutes)],
    ]),
    chatId: entry.chatId,
  };
}

const amount = (value: number) =>
  Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);

/** Allowance rows say it all in their figure; their code's words would only repeat it. */
const FIGURE_ONLY: ReadonlySet<string> = new Set(["allowance", "no_allowance_limit"]);
/** Rows that are one of several of a kind, told apart by what they count. */
const NAMED_BY_ID: ReadonlySet<string> = new Set([
  "background_errors",
  "hidden_model",
  "provider_plan",
]);

/** One allowance or host-health row in words, with whether its figure has reached its limit. */
export function kinWhyHealthRowView(entry: KinWhyHealthEntry) {
  const words = kinWhyWords(entry.code);
  const figure =
    entry.used === null
      ? null
      : entry.kind === "migration"
        ? KIN_DEVELOPER_PANEL_COPY.version(amount(entry.used))
        : entry.total !== undefined
          ? KIN_DEVELOPER_PANEL_COPY.unreadableOf(amount(entry.used), amount(entry.total))
          : entry.limit === null
            ? entry.code === "no_allowance_limit"
              ? `${KIN_DEVELOPER_PANEL_COPY.used(amount(entry.used))}, ${KIN_DEVELOPER_PANEL_COPY.noLimit}`
              : KIN_DEVELOPER_PANEL_COPY.used(amount(entry.used))
            : KIN_DEVELOPER_PANEL_COPY.usedOf(amount(entry.used), amount(entry.limit));
  const label = kinWhyHealthLabel(entry.kind);
  const said = [words.title === label ? null : words.title, words.explanation]
    .filter((part) => part !== null)
    .join(": ");
  return {
    label,
    figure,
    full: entry.used !== null && entry.limit !== null && entry.used >= entry.limit,
    said: FIGURE_ONLY.has(entry.code) || said === "" ? null : said,
    facts: facts([
      ["mailbox", entry.mailbox ?? null],
      ["id", NAMED_BY_ID.has(entry.kind) ? entry.id : null],
      ["person", entry.personName ?? entry.personId],
      ["provider", entry.providerId],
      [
        "resets",
        entry.resetsAt === null ? null : KIN_DEVELOPER_PANEL_COPY.resets(when(entry.resetsAt)),
      ],
      ["at", entry.at === null ? null : when(entry.at)],
    ]),
  };
}

const NOTES: ReadonlySet<string> = new Set(KIN_BLOCK_NOTE_RULES);

/** One block in words. `chatId` is left for the client to draw; the turn's id comes last. */
export function kinBlockRowView(block: KinBlock) {
  const rule = kinBlockRule(block.rule, block.detail);
  const releaseAt = block.releaseAt ?? null;
  const held = block.rule.startsWith("hold.") || block.rule.startsWith("cap.");
  return {
    name: rule.name,
    note: NOTES.has(block.rule),
    line: `${kinBlockAttempt(block.attempted)} in ${kinBlockPlace(block.place)}`,
    shown:
      rule.shown === null
        ? KIN_DEVELOPER_COPY.silent
        : `${KIN_DEVELOPER_COPY.shown}: “${rule.shown}”`,
    release:
      releaseAt !== null
        ? { text: KIN_DEVELOPER_PANEL_COPY.releasesAt(when(releaseAt)), muted: false }
        : held
          ? { text: KIN_DEVELOPER_PANEL_COPY.noSetTime, muted: true }
          : null,
    facts: facts([
      ["at", when(block.at)],
      ["agent", block.agent === null ? null : (block.agent.name ?? block.agent.agentId)],
      ["person", block.person === null ? null : (block.person.name ?? block.person.personId)],
    ]),
    chatId: block.chatId ?? null,
    turn: block.wakeupId === null ? null : `${KIN_DEVELOPER_PANEL_COPY.turn} ${block.wakeupId}`,
  };
}
