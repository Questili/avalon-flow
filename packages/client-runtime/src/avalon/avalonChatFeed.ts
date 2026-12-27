// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { avalonNow } from "./avalonNow.ts";
import { mSource, msg, type M } from "gt-i18n";
import { AVALON_FOLD_MESSAGE, avalonFoldStart } from "./avalonFold.ts";
import { avalonMessageText } from "./avalonMessagePage.ts";
import {
  EnvironmentAuthorizationError,
  AvalonChatError,
  AVALON_REPLY_FAILURE_PREFIX,
  type AvalonMessagesRetryInput,
  AvalonTaskCardState,
  type EnvironmentId,
  type AvalonChatHistoryInput,
  type AvalonChatId,
  type AvalonMessage,
  type AvalonOrgsListResult,
  type AvalonPersonId,
  type AvalonWaitingItem,
  type AvalonWidget,
  avalonIsBrief,
  avalonNoticeWords,
  avalonThreadLinksAsWords,
  avalonPlainTables,
  AVALON_CODE_SPAN,
  avalonWhenFormat,
  scanAvalonDocFences,
  STORED_ID,
} from "@t3tools/contracts";
import { AVALON_VISUAL_FILE_SCHEME } from "@t3tools/shared/avalonVisual";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { avalonAttachmentSummary } from "./avalonAttachments.ts";
import { avalonMessageOnMyClock } from "./avalonAway.ts";
import { avalonHostLink, type AvalonRouteHost } from "./avalonHost.ts";
import {
  applyAvalonChatHistory,
  emptyAvalonChat,
  type AvalonChatClosedReason,
  type AvalonChatState,
} from "./avalonInboxModel.ts";
import { avalonLinkLabel, avalonSafeWebUrl } from "./avalonLinks.ts";
import {
  avalonAskTurnKey,
  avalonPostedReplyWakeup,
  avalonReplyKey,
  type AvalonHeldDraft,
} from "./avalonLive.ts";
import { avalonEvenTables } from "./avalonEvenTables.ts";
import { avalonDatesAsRead } from "./avalonReadDates.ts";
import { avalonSentences } from "./avalonScreenState.ts";
import type { AvalonSynced } from "./avalonStreams.ts";

export const AVALON_HISTORY_PAGE_SIZE = 50;

// Screen state

export type AvalonChatScreenState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "offline" }
  | { readonly _tag: "noHost" }
  /** The route's environment isn't paired with this device. */
  | { readonly _tag: "unpaired" }
  | { readonly _tag: "unauthorized" }
  | { readonly _tag: "noIdentity" }
  | { readonly _tag: "error"; readonly message: string; readonly retry: "orgs" | "chat" }
  /** The stream ended: the viewer left, or the host refused the chat. */
  | { readonly _tag: "gone"; readonly reason: "left" | AvalonChatClosedReason }
  | {
      readonly _tag: "ready";
      readonly environmentId: EnvironmentId;
      readonly connected: boolean;
      /** Known to be unreachable; false while the first attempt is still under way. */
      readonly offline: boolean;
      readonly chat: AvalonSynced<AvalonChatState>;
      /** The stream failed after the feed loaded; shown above the cached list. */
      readonly error: string | null;
    };

const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);
const isAvalonChatError = Schema.is(AvalonChatError);

/** The same host rules as the inbox (`avalonInboxScreenState`), over one chat's stream. */
export function avalonChatScreenState(
  host: AvalonRouteHost,
  chat: AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null,
): AvalonChatScreenState {
  if (host._tag === "searching") return { _tag: "loading" };
  if (host._tag === "none") return { _tag: "noHost" };
  if (host._tag === "unpaired") return { _tag: "unpaired" };
  if (host.probe._tag === "unauthorized") return { _tag: "unauthorized" };
  if (host.probe._tag === "noIdentity") return { _tag: "noIdentity" };
  if (host.probe._tag === "error" && !host.probe.transient) {
    return { _tag: "error", message: host.probe.message, retry: "orgs" };
  }
  const loaded = chat === null ? null : Option.getOrNull(AsyncResult.value(chat));
  if (host.probe._tag === "error" && loaded === null) {
    return { _tag: "error", message: "Couldn't reach Avalon Flow.", retry: "orgs" };
  }
  const offline = avalonHostLink(host) === "offline";
  if (chat === null || chat._tag === "Initial") {
    return offline ? { _tag: "offline" } : { _tag: "loading" };
  }
  let message: string | null = null;
  if (chat._tag === "Failure") {
    const error = Cause.squash(chat.cause);
    if (isAuthorizationError(error) && error.appTooOld !== true) return { _tag: "unauthorized" };
    // A chat the reader lost (a task they no longer see, say) ends as removal does: no retry.
    if (isAvalonChatError(error) && error.reason === "not_found")
      return { _tag: "gone", reason: "not_found" };
    const text = error instanceof Error && error.message.length > 0 ? error.message : null;
    message = text ?? "Avalon Flow didn't answer.";
  }
  if (loaded !== null) {
    const { value } = loaded;
    if (value.left) return { _tag: "gone", reason: "left" };
    if (value.closed !== null) return { _tag: "gone", reason: value.closed };
    return {
      _tag: "ready",
      environmentId: host.environmentId,
      connected: host.connected,
      offline,
      chat: loaded,
      // Offline, the notice already says why the feed stopped.
      error: host.connected ? message : null,
    };
  }
  if (offline) return { _tag: "offline" };
  if (!host.connected) return { _tag: "loading" };
  return { _tag: "error", message: message ?? "Avalon Flow didn't answer.", retry: "chat" };
}

/** Why a chat can't be shown, in words: never the host's reason code. */
export function avalonChatGoneCopy(reason: "left" | AvalonChatClosedReason): {
  readonly title: string;
  readonly detail: string;
} {
  switch (reason) {
    case "left":
      return {
        title: "You were removed from this chat",
        detail: "Ask the chat's owner to add you back.",
      };
    case "disabled":
      return {
        title: "Avalon Flow is turned off on this server",
        detail: "Ask whoever runs Avalon Flow here to turn it back on, then come back.",
      };
    case "limit":
      return {
        title: "Too many chats are open",
        detail: "Close a few chats on this device, then open this one again.",
      };
    case "not_found":
    case "not_allowed":
      return {
        title: "This chat isn't available",
        detail: "It may have been removed, or you're no longer a member.",
      };
    default:
      return {
        title: "This chat isn't available",
        detail: "Avalon Flow couldn't open this chat. Go back to your chats and open it again.",
      };
  }
}

// Paging

/** The next "Load earlier" page, or null when nothing older can exist. */
export function avalonEarlierPage(
  chatId: AvalonChatId,
  messages: ReadonlyArray<AvalonMessage>,
  exhausted: boolean,
  /** The chat's seq at its last clear, 0 when it never was: its first message is the next. */
  clearedSeq: number,
): AvalonChatHistoryInput | null {
  const oldest = messages[0];
  if (exhausted || oldest === undefined || oldest.seq <= clearedSeq + 1) return null;
  return { chatId, beforeSeq: oldest.seq, limit: AVALON_HISTORY_PAGE_SIZE };
}

/** "Load earlier" pages held under the stream, and the page in flight. */
export interface AvalonPaging {
  readonly earlier: AvalonChatState;
  /** The stream's oldest seq when the first earlier page was read. */
  readonly anchorSeq: number | null;
  readonly exhausted: boolean;
  /** The page in flight, by request number. */
  readonly request: number | null;
  readonly error: string | null;
}

export const initialAvalonPaging: AvalonPaging = {
  earlier: emptyAvalonChat,
  anchorSeq: null,
  exhausted: false,
  request: null,
  error: null,
};

/**
 * The paging that still fits the stream. Earlier pages end where the stream started when they
 * were read; once a reset or reload moves the stream's start later, they would leave a hole.
 */
export function avalonActivePaging(paging: AvalonPaging, live: AvalonChatState): AvalonPaging {
  if (paging.anchorSeq === null) return paging;
  const oldest = live.messages[0]?.seq;
  return live.needsHistoryReload || oldest === undefined || oldest > paging.anchorSeq
    ? initialAvalonPaging
    : paging;
}

/** Earlier pages under the live stream. The stream's copy of a message or widget wins. */
export function mergeAvalonFeed(live: AvalonChatState, earlier: AvalonChatState): AvalonChatState {
  if (earlier.messages.length === 0 && earlier.widgets.length === 0) return live;
  const merged = applyAvalonChatHistory(earlier, {
    messages: live.messages,
    widgets: live.widgets,
    hasMore: false,
  });
  // Reactions stay the stream's: its backlog carries the chat's whole live set, older pages too.
  return { ...live, messages: merged.messages, widgets: merged.widgets };
}

// Rows

export interface AvalonFeedViewer {
  readonly personId: AvalonPersonId | null;
  readonly agentNames: ReadonlyMap<string, string>;
  /** The reader's first name, for a brief's greeting. */
  readonly firstName?: string | null;
  /** Agents the host marks retired; absent reads as none. */
  readonly retiredAgents?: ReadonlySet<string>;
  /** People by member id, in a group whose members are loaded; a role stands in without it. */
  readonly memberNames?: ReadonlyMap<string, string>;
  /** The reader's language, for the words that stand in for a name; English without it. */
  readonly resolve?: M;
}

export type AvalonFeedRow =
  | {
      readonly type: "message";
      readonly key: string;
      readonly message: AvalonMessage;
      readonly footerInFeed?: true;
      readonly own: boolean;
      /** Who wrote it, for others' messages; the author line shows only when `showAuthor`. */
      readonly authorLabel: string;
      readonly authorKind: "agent" | "person";
      readonly showAuthor: boolean;
      /** The row above is a bubble by the same author, so this one sits tight under it. */
      readonly continues: boolean;
    }
  | {
      readonly type: "footer";
      readonly key: string;
      readonly message: AvalonMessage;
    }
  /** A reply still streaming. Its key is its durable message's, so the bubble stays in place. */
  | {
      readonly type: "draft";
      readonly key: string;
      readonly draft: AvalonHeldDraft;
      readonly authorLabel: string;
      readonly showAuthor: boolean;
      readonly continues: boolean;
    }
  | {
      readonly type: "system";
      readonly key: string;
      readonly message: AvalonMessage;
      /** A notice's heading, when the host gave it one as its own first paragraph. */
      readonly title: string | null;
      /** What the line reads; a no-reply notice drops its "send it again" ask. */
      readonly text: string;
      /** The notice that no agent is running offers the way to Agents. */
      readonly openAgents: boolean;
      /** The viewer's message to send again when the lead didn't answer it; null offers nothing. */
      readonly retry: AvalonMessagesRetryInput | null;
    }
  /**
   * Words carried into this chat (`relay`): `sent_by` what one agent asked another, `reply_from`
   * the answer. With `personLabel`, a person's
   * words an agent passed on ("Sent by Rhea, via Chief of staff"), `text` their words alone.
   * `summary` is the one line an agent's row folds to; null keeps the row open (`avalonRelaySummary`).
   */
  | {
      readonly type: "relay";
      readonly key: string;
      readonly message: AvalonMessage;
      readonly relay: "sent_by" | "reply_from";
      readonly agentLabel: string;
      readonly summary: string | null;
      readonly personLabel?: string;
      readonly text?: string;
      /** "Sent after reading: mail from …": the outside text the sending turn had read. */
      readonly afterReading?: string;
    }
  /**
   * A centred time divider: it starts each local day and any message after a quiet gap
   * (`AVALON_TIME_GAP_MS`). `label` is relative to the day the rows were built on.
   */
  | { readonly type: "day"; readonly key: string; readonly label: string };

function avalonAuthorLabel(message: AvalonMessage, viewer: AvalonFeedViewer): string {
  const { author } = message;
  const resolve = viewer.resolve ?? mSource;
  if (author._tag === "agent")
    return viewer.agentNames.get(author.agentId) ?? resolve(msg("Agent"));
  if (author._tag === "human")
    return (
      viewer.memberNames?.get(author.memberId) ??
      // A chat's `owner` role only says who runs a group (a teammate too), never the owner.
      (message.authorRole === "guest" ? resolve(msg("Guest")) : resolve(msg("Member")))
    );
  return "Avalon Flow";
}

/**
 * A teammate's request passed on reads `Zoya asked Chief of staff:\n"…"`, so an agent reading the
 * chat never takes it for the owner's own words; under its "Sent by" header only the quote shows.
 */
const avalonRelayWords = (body: string) => {
  const quoted = /^[^\n]+ asked [^\n]+:\n"([\s\S]*)"$/.exec(body);
  return quoted?.[1] ?? body;
};

/**
 * The first line an agent's relayed words fold to, as T3 folds a message from another thread:
 * the full reply already sits in the chat it came from. A reply holding a card, a chart or visual,
 * or ending on a question stays open (null), so nothing the owner may act on hides behind a tap.
 */
function avalonRelaySummary(
  message: Pick<AvalonMessage, "body" | "widgetId">,
  kind: "sent_by" | "reply_from",
): string | null {
  const lines: Array<string> = [];
  let fenced = false;
  for (const line of message.body.split(/\r?\n/)) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && line.trim() !== "") lines.push(line);
  }
  const summary = avalonPlainText(lines[0] ?? "");
  if (kind === "sent_by") return summary;
  const asks = /\?$/.test(avalonPlainText(lines.at(-1) ?? ""));
  if (message.widgetId !== null || scanAvalonDocFences(message.body).found.length > 0 || asks)
    return null;
  return summary;
}

const READ_SHOWN = 2;
/** What a turn read, as a line under a message has room for: the server's "; " list, then a count. */
const readShort = (sources: string) => {
  const all = sources.split("; ");
  return all.length <= READ_SHOWN + 1
    ? sources
    : `${all.slice(0, READ_SHOWN).join("; ")} and ${all.length - READ_SHOWN} more`;
};

const avalonRelayAfterReading = (relay: NonNullable<AvalonMessage["relay"]>) =>
  relay.afterReading === undefined
    ? {}
    : { afterReading: `Sent after reading: ${readShort(relay.afterReading)}` };

const isSystem = (message: AvalonMessage) =>
  message.kind === "system" || message.author._tag === "system";

// The no-agent notice leads with a heading paragraph ("No agent is running\n\nNobody is …").
const NOTICE_HEADING = /^([^\n.:!?]{1,60})\n\n([\s\S]+)$/;
const noticeHeading = (body: string) => {
  const found = NOTICE_HEADING.exec(body);
  return found === null ? { title: null, text: body } : { title: found[1]!, text: found[2]! };
};
// `hostBackup.ts` posts it while no agent is awake.
const NO_AGENT_NOTICE = STORED_ID.noLead;
/**
 * A no-agent notice the host has closed because an agent is awake again, so its present tense
 * is false. `waiting` is the viewer's open items from the inbox; null while unread keeps it.
 */
export const avalonNoAgentNoticeOver = (
  message: Pick<AvalonMessage, "messageId">,
  waiting: ReadonlyArray<Pick<AvalonWaitingItem, "messageId">> | null,
) =>
  message.messageId.startsWith(NO_AGENT_NOTICE) &&
  waiting !== null &&
  !waiting.some((item) => item.messageId === message.messageId);

// The host's notices for a reply that never came (AvalonReplyBridge); their ids carry the wake-up.
const FAILED_NOTICES = [STORED_ID.noReply, `${STORED_ID.partway}:`, STORED_ID.failed];
const retryNotice = (message: AvalonMessage) =>
  avalonFailedTurnNotice(message) || message.messageId.startsWith(STORED_ID.retrying);
/** The host's notice for a turn that ended without its reply; "trying again" is not one. */
export const avalonFailedTurnNotice = (message: Pick<AvalonMessage, "messageId">) =>
  FAILED_NOTICES.some((prefix) => message.messageId.startsWith(prefix));
const retryInput = (message: AvalonMessage): AvalonMessagesRetryInput | null =>
  message.messageId.startsWith(AVALON_REPLY_FAILURE_PREFIX) && message.sourceWakeupId !== undefined
    ? { chatId: message.chatId, noticeId: message.messageId, wakeupId: message.sourceWakeupId }
    : null;
const hostRetrying = (message: AvalonMessage) => message.messageId.startsWith(STORED_ID.retrying);
// The host rewrites a "trying again" line this way once its retry worked; a healed failure says nothing.
const healedRetry = (message: AvalonMessage) =>
  hostRetrying(message) && message.body.endsWith("Tried again and it worked.");
// Hosts before Retry asked the owner to resend in the notice itself.
const RETRY_HINT = /\s*Send your message again[^.]*\.\s*$/;
// The host's reason for a reply it withheld unexpectedly says nothing the owner can act on but Retry.
const WITHHELD_UNEXPECTED =
  /'s reply couldn't be posted: (?:Kin|Avalon Flow) couldn't post it for a reason it didn't expect[\s\S]*$/;
const UNRECOGNISED_FAILURE =
  /(couldn't (?:start|reply)): something went wrong that (?:Kin|Avalon Flow) doesn't recognise\.?(?:\s*It won't try again on its own\.)?/i;

/** Whether a persisted system notice is raw unrecognized diagnostic spam rather than an actionable message. */
export const avalonIsRawDiagnosticNoise = (body: string): boolean =>
  UNRECOGNISED_FAILURE.test(body);

const noticeText = (body: string, hasRetry: boolean) =>
  (hasRetry ? body.replace(RETRY_HINT, "") : body)
    .replace(WITHHELD_UNEXPECTED, "'s reply didn't arrive.")
    .replace(UNRECOGNISED_FAILURE, "$1.");

type MessageRow = Extract<AvalonFeedRow, { readonly type: "message" }>;

// A bridged reply shares its draft's key, so the list keeps the bubble when the message lands.
const messageRowKey = (message: AvalonMessage) =>
  message.author._tag === "agent" && message.clientMessageId?.startsWith("reply:")
    ? message.clientMessageId
    : message.messageId;

const shownMessage = (message: AvalonMessage): AvalonMessage => {
  // Bills added from Money ride on their card's message; they show in its review list.
  if (isSystem(message) && message.widgetId?.startsWith("bills:") === true)
    return { ...message, body: "", attachments: [] };
  // A host card's body is its inbox summary; the card says the same, so it isn't repeated.
  if (isSystem(message) && message.widgetId !== null)
    return message.body === "" ? message : { ...message, body: "" };
  return message;
};

// Rows for unchanged messages keep their identity, so one new message doesn't redraw every bubble.
const messageRows = new WeakMap<AvalonMessage, MessageRow>();

function messageRow(message: AvalonMessage, fields: Omit<MessageRow, "type" | "key" | "message">) {
  const held = messageRows.get(message);
  if (
    held !== undefined &&
    held.own === fields.own &&
    held.authorLabel === fields.authorLabel &&
    held.authorKind === fields.authorKind &&
    held.showAuthor === fields.showAuthor &&
    held.continues === fields.continues
  ) {
    return held;
  }
  const row: MessageRow = {
    type: "message",
    key: messageRowKey(message),
    message: shownMessage(message),
    ...fields,
  };
  messageRows.set(message, row);
  return row;
}

/** A quiet spell this long between two messages puts a time divider before the second. */
const AVALON_TIME_GAP_MS = 30 * 60_000;

type DayRow = Extract<AvalonFeedRow, { readonly type: "day" }>;
const dayRows = new WeakMap<AvalonMessage, DayRow>();

function dayRow(first: AvalonMessage, key: string, now: Date): DayRow {
  const label = avalonTimeDividerLabel(first.createdAt, now);
  const held = dayRows.get(first);
  if (held !== undefined && held.key === key && held.label === label) return held;
  const row: DayRow = { type: "day", key, label };
  dayRows.set(first, row);
  return row;
}

const gapBefore = (previousAt: string | null, at: string) =>
  previousAt !== null && Date.parse(at) - Date.parse(previousAt) >= AVALON_TIME_GAP_MS;

// Agents by agent id, so a draft (which names only its agent) groups with the messages before it.
const authorKey = (message: AvalonMessage) =>
  message.author._tag === "system"
    ? "system"
    : message.author._tag === "agent"
      ? `agent:${message.author.agentId}`
      : message.author.memberId;

// The server's `isAgentHandoff` (apps/server/src/avalon/chat/sharing.ts); the two must say the same.
// What one agent passed another is that agent's input: a device may still hold rows sent before.
const handoffPrefixes = [STORED_ID.handoff, STORED_ID.handoffBack] as const;
const isAgentHandoff = (message: AvalonMessage) =>
  message.relay?.personId === undefined &&
  handoffPrefixes.some((prefix) => message.messageId.startsWith(prefix));

type FeedEntry = AvalonMessage | AvalonHeldDraft;

function sameCardTurn(card: AvalonMessage, entry: FeedEntry) {
  if (entry.sourceWakeupId === undefined || entry.sourceWakeupId !== card.sourceWakeupId)
    return false;
  if ("draftId" in entry)
    return (
      card.author._tag === "agent" &&
      card.author.agentId === entry.agentId &&
      card.floorRunId === null
    );
  return (
    entry.kind === "text" &&
    entry.status === "posted" &&
    entry.author._tag === "agent" &&
    card.author._tag === "agent" &&
    entry.author.agentId === card.author.agentId &&
    entry.author.threadId === card.author.threadId &&
    entry.orgId === card.orgId &&
    entry.chatId === card.chatId &&
    // A card Avalon posts for the turn spends no floor run, as while its reply is still a draft.
    (entry.floorRunId === card.floorRunId || card.floorRunId === null) &&
    entry.relay === undefined
  );
}

function isStandaloneCard(message: AvalonMessage) {
  return (
    message.sourceWakeupId !== undefined &&
    message.author._tag === "agent" &&
    message.kind === "text" &&
    message.status === "posted" &&
    message.relay === undefined &&
    message.widgetId !== null &&
    message.body.trim() === ""
  );
}

// Move only card-only rows, and never across another turn. Keep each card in its original order.
function replyBeforeCards(
  messages: ReadonlyArray<AvalonMessage>,
  drafts: ReadonlyArray<AvalonHeldDraft>,
) {
  const entries: ReadonlyArray<FeedEntry> =
    drafts.length === 0 ? messages : [...messages, ...drafts];
  const ordered: FeedEntry[] = [];
  let cards: AvalonMessage[] = [];
  for (const entry of entries) {
    const draft = "draftId" in entry;
    const card = !draft && isStandaloneCard(entry);
    if (
      cards.length > 0 &&
      (!sameCardTurn(cards[0]!, entry) || (!draft && !card && entry.body.trim() === ""))
    ) {
      ordered.push(...cards);
      cards = [];
    }
    if (card) cards.push(entry);
    else ordered.push(entry);
  }
  ordered.push(...cards);
  return placeDeferredAsks(ordered);
}

// An unrelated row can break the ordinary grouping; only these asks still belong below their words.
function placeDeferredAsks(entries: ReadonlyArray<FeedEntry>): ReadonlyArray<FeedEntry> {
  const asks: Array<{ entry: AvalonMessage; index: number }> = [];
  for (const [index, entry] of entries.entries()) {
    if (!("draftId" in entry) && entry.ordinaryTurnAsk === true && isStandaloneCard(entry))
      asks.push({ entry, index });
  }
  if (asks.length === 0) return entries;
  const lastReply = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    if ("draftId" in entry || avalonPostedReplyWakeup(entry) === undefined) continue;
    const turn = avalonAskTurnKey(entry);
    if (turn !== null) lastReply.set(turn, index);
  }
  const moved = new Set<number>();
  const after = new Map<number, AvalonMessage[]>();
  for (const { entry, index } of asks) {
    const turn = avalonAskTurnKey(entry);
    const at = turn === null ? undefined : lastReply.get(turn);
    if (at === undefined || at <= index) continue;
    moved.add(index);
    const group = after.get(at);
    if (group === undefined) after.set(at, [entry]);
    else group.push(entry);
  }
  return moved.size === 0
    ? entries
    : entries.flatMap((entry, index) =>
        moved.has(index) ? [] : [entry, ...(after.get(index) ?? [])],
      );
}

type ReplyFooterRow = Extract<AvalonFeedRow, { type: "footer" }>;

const deferredFooters = new WeakMap<
  MessageRow,
  { readonly body: MessageRow; readonly footer: ReplyFooterRow }
>();

export function deferredFooter(row: MessageRow) {
  let held = deferredFooters.get(row);
  if (held === undefined) {
    held = {
      body: { ...row, footerInFeed: true },
      footer: { type: "footer", key: `footer:${row.key}`, message: row.message },
    };
    deferredFooters.set(row, held);
  }
  return held;
}

// Mirrors `replyGroupKey` in apps/server/src/avalon/chat/AvalonChatRepository.ts (used by
// apps/server/src/avalon/chat/ownMessages.ts). `messageForViewer` in
// apps/server/src/avalon/chat/messageView.ts strips `clientMessageId` for human viewers, so
// consecutive same-turn text bubbles without keys also group by `sourceWakeupId`.
const CONTINUATION_SUFFIX = /~b(?:[2-9]|[1-9][0-9]+)$/;
const REPLY_KEY_PREFIX = new RegExp(String.raw`^(?:send:)?(?:reply:|${STORED_ID.send})`);

function continuesReply(previous: AvalonMessage, next: AvalonMessage) {
  if (
    next.seq !== previous.seq + 1 ||
    previous.progress === true ||
    next.progress === true ||
    previous.author._tag !== "agent" ||
    previous.status !== "posted" ||
    previous.kind !== "text" ||
    previous.widgetId !== null ||
    next.widgetId !== null ||
    previous.form === "brief" ||
    next.form === "brief" ||
    previous.turnChanges !== undefined ||
    previous.body.trim() === "" ||
    next.body.trim() === "" ||
    previous.floorRunId !== next.floorRunId ||
    !sameCardTurn(previous, next)
  )
    return false;
  const key = previous.clientMessageId;
  const continuation = next.clientMessageId;
  if (key === undefined && continuation === undefined) return true;
  return (
    key !== undefined &&
    REPLY_KEY_PREFIX.test(key) &&
    continuation !== undefined &&
    CONTINUATION_SUFFIX.test(continuation) &&
    continuation.replace(CONTINUATION_SUFFIX, "") === key.replace(CONTINUATION_SUFFIX, "")
  );
}

function cardFooterAnchors(rows: ReadonlyArray<AvalonFeedRow>) {
  const anchors = new Map<number, number>();
  for (let index = 1; index < rows.length; index += 1) {
    const card = rows[index]!;
    const reply = rows[index - 1]!;
    if (
      card.type !== "message" ||
      !isStandaloneCard(card.message) ||
      reply.type !== "message" ||
      reply.message.body.trim() === "" ||
      !sameCardTurn(card.message, reply.message)
    )
      continue;
    const firstCard = index;
    while (index + 1 < rows.length) {
      const next = rows[index + 1]!;
      if (
        next.type !== "message" ||
        !isStandaloneCard(next.message) ||
        !sameCardTurn(next.message, reply.message)
      )
        break;
      index += 1;
    }
    for (let i = firstCard - 1; i >= 0; i -= 1) {
      const words = rows[i]!;
      if (
        words.type !== "message" ||
        words.message.body.trim() === "" ||
        !sameCardTurn(card.message, words.message)
      )
        break;
      anchors.set(i, index);
    }
  }
  return anchors;
}

// An intervening row lends out no footers.
function placeReplyFooters(rows: ReadonlyArray<AvalonFeedRow>) {
  const anchors = cardFooterAnchors(rows);
  const footers = new Map<number, ReplyFooterRow[]>();
  const out: AvalonFeedRow[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const first = rows[index]!;
    if (first.type === "message") {
      let last = first;
      let group: MessageRow[] | undefined;
      while (index + 1 < rows.length) {
        const next = rows[index + 1]!;
        if (next.type !== "message" || !continuesReply(last.message, next.message)) break;
        (group ??= [first]).push(next);
        last = next;
        index += 1;
      }
      const anchor = anchors.get(index);
      if (group !== undefined) {
        for (const row of group) out.push(deferredFooter(row).body);
        if ((last.message.turnChanges?.count ?? 0) > 0) {
          const footer = deferredFooter(last).footer;
          if (anchor === undefined) out.push(footer);
          else addFooter(anchor, footer);
        }
      } else if (anchor !== undefined && (first.message.turnChanges?.count ?? 0) > 0) {
        const held = deferredFooter(first);
        out.push(held.body);
        addFooter(anchor, held.footer);
      } else out.push(first);
    } else out.push(first);
    const after = footers.get(index);
    if (after !== undefined) out.push(...after);
  }
  return out;

  function addFooter(anchor: number, footer: ReplyFooterRow) {
    const existing = footers.get(anchor);
    if (existing === undefined) footers.set(anchor, [footer]);
    else existing.push(footer);
  }
}

// Only a posted reply clears a turn's updates: a turn that failed, was stopped or skipped keeps them.
function repliedTurns(messages: ReadonlyArray<AvalonMessage>) {
  const turns = new Set<string>();
  for (const message of messages) {
    const wakeupId = avalonPostedReplyWakeup(message);
    if (wakeupId !== undefined) turns.add(wakeupId);
  }
  return turns;
}

/** A chat's rows: messages, held drafts, notices and time dividers, in reading order. */
export function buildAvalonFeedRows(
  messages: ReadonlyArray<AvalonMessage>,
  viewer: AvalonFeedViewer,
  now: Date = avalonNow(),
  drafts: ReadonlyArray<AvalonHeldDraft> = [],
  /** The host's `clearUpdates`: a turn's progress updates go once its reply is posted. */
  clearUpdates = false,
): ReadonlyArray<AvalonFeedRow> {
  const replied = clearUpdates ? repliedTurns(messages) : null;
  // A withdrawn reply is one line, however many messages it was.
  const withdrawn = new Set(
    messages.flatMap((one) => (one.withdrawn === undefined ? [] : [one.sourceWakeupId])),
  );
  const visible = messages
    .filter(
      (message) =>
        message.status !== "dismissed" &&
        !(
          message.status === "deleted" &&
          message.withdrawn === undefined &&
          message.author._tag === "agent" &&
          message.sourceWakeupId !== undefined &&
          withdrawn.has(message.sourceWakeupId)
        ) &&
        !(
          message.progress === true &&
          message.sourceWakeupId !== undefined &&
          replied?.has(message.sourceWakeupId) === true
        ) &&
        !isAgentHandoff(message) &&
        !healedRetry(message) &&
        // A card tap is a button pressed, not words said: its card shows what was chosen.
        message.kind !== "widget_action",
    )
    .map((message) => avalonMessageOnMyClock(message));
  const ordered = replyBeforeCards(visible, drafts);
  const rows: AvalonFeedRow[] = [];
  let previousAuthor: string | null = null;
  let previousDay: string | null = null;
  let previousAt: string | null = null;

  const startDay = (message: AvalonMessage) => {
    // An older card under a newer reply does not start a backwards time divider.
    if (message.widgetId !== null && previousAt !== null && message.createdAt < previousAt) return;
    const day = avalonLocalDayKey(message.createdAt);
    const gap = gapBefore(previousAt, message.createdAt);
    previousAt = message.createdAt;
    if (day === previousDay && !gap) return;
    const key = day === previousDay ? `time:${messageRowKey(message)}` : `day:${day}`;
    previousDay = day;
    previousAuthor = null;
    rows.push(dayRow(message, key, now));
  };

  // "Trying again" lines since anyone last spoke. The next notice is the latest word on the same
  // unanswered message, so it replaces them and is the only one that offers Retry.
  let retryingRows: number[] = [];
  const superseded = new Set<number>();

  const pushMessage = (message: AvalonMessage) => {
    startDay(message);
    // Asked by several people at once, the host names them all and no one person.
    const passedOn =
      message.relay?.kind === "sent_by" &&
      (message.relay.personId !== undefined || message.relay.personName !== undefined)
        ? message.relay
        : undefined;
    if (passedOn !== undefined && message.author._tag === "agent") {
      rows.push({
        type: "relay",
        key: message.messageId,
        message,
        relay: "sent_by",
        agentLabel: viewer.agentNames.get(passedOn.agentId) ?? avalonAuthorLabel(message, viewer),
        summary: null,
        personLabel: passedOn.personName ?? "A teammate",
        text: avalonRelayWords(message.body),
        ...avalonRelayAfterReading(passedOn),
      });
      previousAuthor = null;
      return;
    }
    if (isSystem(message) && message.relay !== undefined) {
      rows.push({
        type: "relay",
        key: message.messageId,
        message,
        relay: message.relay.kind,
        agentLabel: viewer.agentNames.get(message.relay.agentId) ?? "Another agent",
        summary: avalonRelaySummary(message, message.relay.kind),
        ...avalonRelayAfterReading(message.relay),
      });
      previousAuthor = null;
      return;
    }
    // Host cards (memory changes, routines) arrive as system messages carrying a widget, a
    // worker's screenshots as one carrying files, and Avalon's own page as a brief: all draw as
    // messages, not a line.
    if (
      isSystem(message) &&
      message.widgetId === null &&
      (message.attachments ?? []).length === 0 &&
      !avalonIsBrief(message.body, message.form)
    ) {
      const notice = retryNotice(message);
      if (notice) {
        for (const index of retryingRows) superseded.add(index);
        retryingRows = hostRetrying(message) ? [rows.length] : [];
      }
      const noAgent = message.messageId.startsWith(NO_AGENT_NOTICE);
      const retry = retryInput(message);
      rows.push({
        type: "system",
        key: message.messageId,
        message,
        ...(noAgent
          ? noticeHeading(message.body)
          : {
              title: null,
              text: notice
                ? noticeText(message.body, retry !== null)
                : avalonNoticeWords(message.messageId, message.body),
            }),
        openAgents: noAgent,
        retry,
      });
      previousAuthor = null;
      return;
    }
    retryingRows = [];
    const own = message.author._tag === "human" && message.author.personId === viewer.personId;
    const author = authorKey(message);
    rows.push(
      messageRow(message, {
        own,
        authorLabel: avalonAuthorLabel(message, viewer),
        authorKind: message.author._tag === "agent" ? "agent" : "person",
        showAuthor: !own && previousAuthor !== author,
        continues: previousAuthor === author,
      }),
    );
    previousAuthor = author;
  };

  const pushDraft = (draft: AvalonHeldDraft) => {
    const day = avalonLocalDayKey(draft.startedAt);
    const gap = gapBefore(previousAt, draft.startedAt);
    previousAt = draft.startedAt;
    if (day !== previousDay || gap) {
      rows.push({
        type: "day",
        key: day === previousDay ? `time:${avalonReplyKey(draft.draftId)}` : `day:${day}`,
        label: avalonTimeDividerLabel(draft.startedAt, now),
      });
      previousDay = day;
      previousAuthor = null;
    }
    const author = `agent:${draft.agentId}`;
    rows.push({
      type: "draft",
      key: avalonReplyKey(draft.draftId),
      draft,
      authorLabel: viewer.agentNames.get(draft.agentId) ?? "Agent",
      showAuthor: previousAuthor !== author,
      continues: previousAuthor === author,
    });
    previousAuthor = author;
  };

  for (const entry of ordered) {
    if ("draftId" in entry) pushDraft(entry);
    else pushMessage(entry);
  }
  return placeReplyFooters(
    superseded.size === 0 ? rows : rows.filter((_, index) => !superseded.has(index)),
  );
}

/** The local calendar day of an ISO time, as `2026-11-08`. */
function avalonLocalDayKey(iso: string): string {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

const avalonWeekdayFormat = avalonWhenFormat("day");
const avalonFullDateFormat = avalonWhenFormat("dateYear");

/** A day separator: "Today", "Yesterday", "Mon, 3 Nov", or with the year once it differs. */
export function avalonDayLabel(iso: string, now: Date = avalonNow()): string {
  const day = avalonLocalDayKey(iso);
  if (day === avalonLocalDayKey(now.toISOString())) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day === avalonLocalDayKey(yesterday.toISOString())) return "Yesterday";
  const date = new Date(iso);
  return date.getFullYear() === now.getFullYear()
    ? avalonWeekdayFormat.format(date)
    : avalonFullDateFormat.format(date);
}

const avalonDividerTimeFormat = avalonWhenFormat("time");

/** A time divider: "Today 12:55 PM", "Yesterday 9:10 AM", "Mon, 3 Nov 8:02 AM". */
function avalonTimeDividerLabel(iso: string, now: Date = avalonNow()): string {
  return `${avalonDayLabel(iso, now)} ${avalonDividerTimeFormat.format(new Date(iso))}`;
}

// Accessibility

const MARKDOWN_LINK = /!?\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g;
const BARE_URL = /<?(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])>?/g;

/** Markdown read aloud: link text without its address, no markers, one sentence per line. */
export function avalonPlainText(markdown: string): string {
  return avalonDatesAsRead(avalonPlainTables(avalonThreadLinksAsWords(markdown)))
    .split("\n")
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .map((line) =>
      line
        .replace(MARKDOWN_LINK, "$1")
        .replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
        .replace(/\*\*|__|~~|[*`]/g, "")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .map((line) => (/[.!?…:;,]$/.test(line) ? line : `${line}.`))
    .join(" ");
}

export interface AvalonMessageLink {
  /** The link text, plus its real host when the text doesn't name it. */
  readonly label: string;
  readonly href: string;
}

/** The web links in a message, in order, for the bubble's accessibility actions. */
export function avalonMessageLinks(markdown: string): ReadonlyArray<AvalonMessageLink> {
  const links: AvalonMessageLink[] = [];
  const add = (text: string, href: string) => {
    const url = avalonSafeWebUrl(href);
    if (url !== null)
      links.push({ label: avalonLinkLabel(text.trim() || href, url), href: url.href });
  };
  const rest = markdown.replace(MARKDOWN_LINK, (match, label: string, href: string) => {
    if (!match.startsWith("!")) add(label, href);
    return " ";
  });
  for (const match of rest.matchAll(BARE_URL)) add(match[1]!, match[1]!);
  return links.filter((link, index) => links.findIndex((l) => l.href === link.href) === index);
}

/** What a tapped Avalon link opens: web links only, so a bubble can't dial, text or deep-link. */
export function avalonLinkToOpen(href: string): string | null {
  return avalonSafeWebUrl(href)?.href ?? null;
}

const NOTE_URL = /https:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g;

/**
 * One of Avalon's own notes as words and the web addresses in them, each to open as a link. Words Avalon
 * quoted in a code span (`avalonCodeSpan`) show as written and never link.
 */
export function avalonNoteParts(
  text: string,
): ReadonlyArray<{ readonly text: string; readonly href: string | null }> {
  const parts: Array<{ text: string; href: string | null }> = [];
  const words = (value: string) => {
    if (value === "") return;
    const last = parts.at(-1);
    if (last !== undefined && last.href === null) last.text += value;
    else parts.push({ text: value, href: null });
  };
  const linked = (value: string) => {
    let at = 0;
    for (const match of value.matchAll(NOTE_URL)) {
      const href = avalonLinkToOpen(match[0]);
      if (href === null) continue;
      words(value.slice(at, match.index));
      parts.push({ text: match[0], href });
      at = match.index + match[0].length;
    }
    words(value.slice(at));
  };
  let at = 0;
  for (const span of text.matchAll(AVALON_CODE_SPAN)) {
    linked(text.slice(at, span.index));
    words(span[2]!);
    at = span.index + span[0].length;
  }
  linked(text.slice(at));
  return parts.length === 0 ? [{ text: "", href: null }] : parts;
}

/**
 * An image a message body names that isn't from outside (those load through our own server
 * upstream of this) resolves to an empty source: the renderer keeps its placeholder.
 */
export const avalonImageSource = () => ({ uri: "" });

const MARKDOWN_IMAGE = /!\[([^\]]*)\](?:\(([^)]*)\)|\[([^\]]*)\])?/g;
const REFERENCE_DEFINITION = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))/gm;
const referenceLabel = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Each markdown picture's source, `[label]: target` ones included, for `shown` to write as it
 * should render, or null to leave its words. `![alt]` with no definition is plain text and stays.
 */
function replaceMarkdownImages(
  body: string,
  shown: (source: string, alt: string, written: string) => string | null,
): string {
  const targets = new Map<string, string>();
  for (const definition of body.matchAll(REFERENCE_DEFINITION)) {
    const label = referenceLabel(definition[1]!);
    if (!targets.has(label)) targets.set(label, definition[2] ?? definition[3] ?? "");
  }
  return body.replace(
    MARKDOWN_IMAGE,
    (match, alt: string, destination: string | undefined, reference: string | undefined) => {
      const source =
        destination ??
        targets.get(referenceLabel(reference === undefined || reference === "" ? alt : reference));
      if (source === undefined) return match;
      return shown(source, alt, match) ?? imageAsText(alt);
    },
  );
}
const HTML_IMAGE = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const imageAsText = (alt: string) => (alt.trim() ? `Image: ${alt.trim()}` : "Image");

const OUTSIDE_SOURCE = /^\s*<?\s*(?:https?:|\/\/)/i;
// Quoted values are stepped over whole, so a `src=` written inside another attribute never counts.
const HTML_OUTSIDE_SOURCE =
  /^<img\b(?:[^>"']|"[^"]*"|'[^']*')*?\ssrc\s*=\s*["']?\s*(?:https?:|\/\/)/i;

const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE_TICKS = /^\s{0,3}```\s*$/;
const MID_LINE_FENCE = /^(\s*\S.*?)\s*(```[\w+#.-]*)\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const tableCells = (line: string) =>
  line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").length;

/**
 * Puts words written before a code fence or table header on their own line, for drawing only:
 * only when a bare closing ``` is the next fence, or a piped delimiter row fits the header once
 * the words go. Nothing changes inside a block, which only its own kind of fence closes.
 */
export function avalonBlocksOnOwnLines(body: string): string {
  const lines = body.split("\n");
  // From each line on, whether the first fence line is a bare ``` close: filled from the end, so
  // the scan stays linear.
  const closesNext = new Uint8Array(lines.length + 1);
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = lines[at]!;
    closesNext[at] = FENCE_OPEN.test(line)
      ? FENCE_CLOSE_TICKS.test(line)
        ? 1
        : 0
      : closesNext[at + 1]!;
  }
  const out: Array<string> = [];
  let open: { readonly char: string; readonly length: number } | null = null;
  lines.forEach((line, at) => {
    const mark = FENCE_OPEN.exec(line)?.[1] ?? null;
    if (open !== null) {
      if (
        mark !== null &&
        mark[0] === open.char &&
        mark.length >= open.length &&
        line.trim() === mark
      )
        open = null;
      out.push(line);
      return;
    }
    if (mark !== null) {
      open = { char: mark[0]!, length: mark.length };
      out.push(line);
      return;
    }
    const fence = MID_LINE_FENCE.exec(line);
    if (
      fence !== null &&
      !fence[1]!.includes("```") &&
      closesNext[at + 1] === 1 &&
      // A bare ``` ending a sentence is the words' own; one opening code sits on the next line.
      (fence[2]!.length > 3 || (lines[at + 1] ?? "").trim() !== "")
    ) {
      out.push(fence[1]!, fence[2]!);
      open = { char: "`", length: 3 };
      return;
    }
    const rule = lines[at + 1];
    const bar = line.indexOf("|");
    if (rule !== undefined && bar > 0 && rule.includes("|") && TABLE_RULE.test(rule)) {
      const before = line.substring(0, bar).trim();
      const header = line.substring(bar);
      if (
        before !== "" &&
        tableCells(line) !== tableCells(rule) &&
        tableCells(header) === tableCells(rule)
      ) {
        out.push(before, "", header);
        return;
      }
    }
    out.push(line);
  });
  return out.join("\n");
}

/**
 * The body a bubble renders. A picture from an outside web address stays, for the renderer to
 * load through our own server; any other picture (a file, inline bytes) becomes its words, since a
 * bubble has no file of its own to show.
 */
export const avalonBodyMarkdown = (body: string) =>
  replaceMarkdownImages(
    avalonDatesAsRead(avalonEvenTables(avalonThreadLinksAsWords(avalonBlocksOnOwnLines(body)))),
    (source, _alt, written) => (OUTSIDE_SOURCE.test(source) ? written : null),
  ).replace(HTML_IMAGE, (tag) => (HTML_OUTSIDE_SOURCE.test(tag) ? tag : "Image"));

const AVALON_DOC_FILE = new RegExp(`^${AVALON_VISUAL_FILE_SCHEME}([A-Za-z0-9_-]{1,200})$`, "i");

/** The file a doc's image source names (`kin-file:<id>`, as the host keeps it), or null. */
export function avalonDocFileId(src: string): string | null {
  const written = src.trim();
  const bare = /^<([^>]*)>/.exec(written)?.[1] ?? written.split(/\s/, 1)[0] ?? "";
  return AVALON_DOC_FILE.exec(bare)?.[1]?.toLowerCase() ?? null;
}

/**
 * The body a doc's reader renders: as a bubble's, except an inline image of a `kin-file:` keeps
 * its place, its source written by `src`. The host serves a doc's reader only the doc's own files.
 */
export const avalonDocMarkdown = (
  body: string,
  src: (id: string) => string = (id) => `${AVALON_VISUAL_FILE_SCHEME}${id}`,
) =>
  replaceMarkdownImages(avalonThreadLinksAsWords(body), (source, alt) => {
    const id = avalonDocFileId(source);
    return id === null ? null : `![${alt}](${src(id)})`;
  }).replace(HTML_IMAGE, "Image");

/** A standalone image block, drawn as text in its place. */
export const avalonImageText = (image: { readonly alt: string | null }) =>
  image.alt?.trim() ? `Image: ${image.alt.trim()}` : "Image";

/** Words as a folded bubble shows them, read aloud as plain text: its start and "Show more". */
export function avalonFoldedWords(words: string, resolve: M = mSource): string {
  const start = avalonFoldStart(words, AVALON_FOLD_MESSAGE);
  return start === null
    ? avalonPlainText(words)
    : `${avalonPlainText(start)}… ${resolve(msg("Show more"))}`;
}

/** The bubble's one VoiceOver label: "Tech lead, agent. Payments test fixed. 9:30." */
/** Structured badge text for a message sent through a coding agent key, e.g. `Claude Code via Rhea`. */
export function avalonViaCodingAgentBadge(
  row: Pick<MessageRow, "message" | "authorLabel" | "own">,
): string | null {
  const via = row.message.viaCodingAgent;
  if (via === undefined || row.message.status === "deleted") return null;
  const label = via.label.trim();
  if (label === "") return null;
  const person =
    row.authorLabel !== "" && row.authorLabel !== "Member" && row.authorLabel !== "Guest"
      ? row.authorLabel
      : row.own
        ? "you"
        : row.authorLabel;
  return `${label} via ${person}`;
}

export function avalonMessageLabel(row: MessageRow, time: string, whole = false): string {
  const { message } = row;
  const deleted = message.status === "deleted";
  const withdrawn = avalonWithdrawnLine(row);
  if (withdrawn !== null) return avalonSentences([withdrawn, time]);
  const via = avalonViaCodingAgentBadge(row);
  const parts = [
    via ??
      (row.own
        ? "You"
        : `${row.authorLabel}, ${row.authorKind}${message.progress === true ? ", update" : ""}`),
  ];
  if (deleted) parts.push("Message deleted");
  else {
    const words = avalonMessageText(message, (title) => title);
    parts.push(whole ? avalonPlainText(words) : avalonFoldedWords(words));
    if (message.attachments !== undefined) parts.push(avalonAttachmentSummary(message.attachments));
  }
  parts.push(time);
  if (message.status === "suggested") parts.push("Suggestion, not sent yet");
  else if (message.editedAt !== null && !deleted)
    parts.push(message.author._tag === "agent" ? "Updated" : "Edited");
  return avalonSentences(parts);
}

/** A message its agent took back, as the one line everyone sees; null for any other message. */
export function avalonWithdrawnLine(row: MessageRow): string | null {
  const { withdrawn } = row.message;
  if (withdrawn === undefined) return null;
  return `${row.own ? "You" : row.authorLabel} withdrew a message: ${withdrawn.why}`;
}

/** Under a message whose words its agent put in place after reading outside text (`afterReading`). */
export const avalonChangedAfterReading = (sources: string) =>
  msg`Changed after reading: ${{ source: readShort(sources) }}`;

/** Whether the viewer may edit or delete this message: their own posted plain human message only. */
export function avalonCanModifyOwnMessage(
  message: AvalonMessage,
  viewerPersonId: AvalonPersonId | null,
): boolean {
  return (
    viewerPersonId !== null &&
    message.status === "posted" &&
    message.kind === "text" &&
    message.widgetId === null &&
    message.askRef === undefined &&
    message.relay === undefined &&
    message.origin === undefined &&
    message.author._tag === "human" &&
    message.author.personId === viewerPersonId
  );
}

/** The mark under a changed message: an agent puts the current version in place, a person edits. */
export function avalonChangedMark(
  message: AvalonMessage,
  time: (iso: string) => string,
): string | null {
  if (message.editedAt === null || message.status !== "posted") return null;
  return message.author._tag === "agent" ? `Updated ${time(message.editedAt)}` : "Edited";
}

// Follow-the-end

/** The latest seq a feed row shows; day lines show none. */
export function avalonRowSeq(row: AvalonFeedRow): number {
  switch (row.type) {
    case "message":
    case "system":
    case "relay":
      return row.message.seq;
    case "day":
    case "draft":
    case "footer":
      return 0;
  }
}

/**
 * Messages from others past `seenSeq`, the latest seq the reader has had on screen. The
 * "New messages" pill shows while this is above zero and the reader is away from the end.
 */
export function avalonUnseenCount(
  messages: ReadonlyArray<AvalonMessage>,
  seenSeq: number,
  viewerPersonId: AvalonPersonId | null,
): number {
  let count = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.seq <= seenSeq) break;
    const own = message.author._tag === "human" && message.author.personId === viewerPersonId;
    // An update is shown without a notification, so it is never news to catch up on.
    if (!own && message.status !== "dismissed" && !isSystem(message) && message.progress !== true)
      count += 1;
  }
  return count;
}

/** The viewer's own seen mark: the stream's opening one, moved by their member's read events. */
export function avalonOwnReadSeq(
  state: Pick<AvalonChatState, "readSeq" | "reads">,
  viewerMemberId: string | null,
): number | null {
  if (state.readSeq === null) return null;
  const moved = viewerMemberId === null ? 0 : (state.reads[viewerMemberId] ?? 0);
  return Math.max(state.readSeq, moved);
}

/** The mark the "New" line was placed from, and the latest seq held then: later arrivals fall below it. */
export type AvalonNewLineHold = {
  readonly chatId: string;
  readonly mark: number;
  readonly upTo: number;
};

/**
 * The line is placed once, from the viewer's seen mark as the chat opens, and stays there while it
 * is open: opening moves that mark at once, and a later move never places it again.
 */
export function avalonNextNewLineHold(
  held: AvalonNewLineHold | null,
  chatId: string,
  mark: number | null,
  latestSeq: number,
): AvalonNewLineHold | null {
  if (held !== null && held.chatId === chatId) return held;
  if (mark === null) return null;
  return { chatId, mark, upTo: Math.max(latestSeq, mark) };
}

/**
 * The message the "New" line goes above: the first after the mark, up to `upTo`, that the viewer
 * did not write. Null when there is none, or when what has loaded starts after the mark.
 */
export function avalonNewLineSeq(
  messages: ReadonlyArray<AvalonMessage>,
  hold: AvalonNewLineHold | null,
  viewerPersonId: AvalonPersonId | null,
): number | null {
  if (hold === null || messages.length === 0 || messages[0]!.seq > hold.mark + 1) return null;
  for (const message of messages) {
    if (message.seq <= hold.mark) continue;
    if (message.seq > hold.upTo) return null;
    const own = message.author._tag === "human" && message.author.personId === viewerPersonId;
    if (!own && message.status === "posted") return message.seq;
  }
  return null;
}

export const latestAvalonSeq = (messages: ReadonlyArray<AvalonMessage>) =>
  messages[messages.length - 1]?.seq ?? 0;

/**
 * The seq to mark read, or null. Only while the reader sees the end, past the last seq marked or
 * already tried, and while the inbox counts anything unread (`null` while the inbox hasn't loaded).
 * A refused seq stays tried until the caller rearms it, so a failing host isn't asked on every render.
 */
export function avalonSeqToMarkRead(input: {
  readonly seesEnd: boolean;
  readonly latestSeq: number;
  readonly markedSeq: number;
  readonly attemptedSeq: number;
  readonly unread: number | null;
}): number | null {
  const sent = Math.max(input.markedSeq, input.attemptedSeq);
  if (!input.seesEnd || input.latestSeq <= sent || input.unread === 0) return null;
  return input.latestSeq;
}

/** What a chat has left to mark read. */
export const avalonUnreadToMark = (summary: { readonly unread: number } | undefined) =>
  summary === undefined ? null : summary.unread;

/** Whether a refused mark may be retried: the reader came back online, back to the chat, or back to its end. */
export const avalonMarkReadRearms = (
  was: { readonly connected: boolean; readonly focused: boolean; readonly seesEnd?: boolean },
  now: { readonly connected: boolean; readonly focused: boolean; readonly seesEnd?: boolean },
) =>
  (now.connected && !was.connected) ||
  (now.focused && !was.focused) ||
  (now.seesEnd === true && was.seesEnd === false);

// Header

const isTaskState = Schema.is(AvalonTaskCardState);

/** The header's live status, from task widgets only, never from message text (DESIGN 8.2). */
export function avalonChatStatusLine(widgets: ReadonlyArray<AvalonWidget>): string | null {
  let working = 0;
  for (const widget of widgets) {
    if (widget.type !== "task" || widget.closedAt !== null) continue;
    if (isTaskState(widget.state) && widget.state.status === "working") working += 1;
  }
  if (working === 0) return null;
  return working === 1 ? "Working on 1 task" : `Working on ${working} tasks`;
}

/** The viewer and agent names from the host's `avalon.orgs.list` answer. */
export function avalonFeedViewer(
  orgs: AvalonOrgsListResult | null,
  orgId: string | null,
): AvalonFeedViewer {
  if (orgs === null) return { personId: null, agentNames: new Map() };
  const org = orgs.orgs.find((candidate) => candidate.orgId === orgId) ?? orgs.orgs[0];
  const me = orgs.me.find((entry) => entry.orgId === org?.orgId) ?? orgs.me[0];
  return {
    personId: me?.personId ?? null,
    firstName: me?.displayName?.trim().split(/\s+/)[0] ?? null,
    agentNames: new Map(org?.agents.map((agent) => [agent.agentId, agent.displayName]) ?? []),
    retiredAgents: new Set(
      org?.agents.flatMap((agent) => (agent.retired ? [agent.agentId] : [])) ?? [],
    ),
  };
}

/** Words in an open chat and its rows. */
export const AVALON_CHAT_COPY = {
  muting: msg("Muting this chat"),
  nameAgent: msg("Name an agent with @ to get an answer"),
  back: "Back to chats",
  /** A wide window lists the chats beside one; its way back is the Chats home. */
  showWithdrawn: "Show what it said",
  hideWithdrawn: "Hide what it said",
  loadingEarlier: "Loading earlier messages…",
  none: "No messages yet",
  sayHello: (agentName: string) => `Say hello to ${agentName}`,
  stopAgain: "Try stopping again",
  stopAgent: (name: string) => `Stop ${name}`,
  stopAll: "Stop all",
  earlierFailed: "Couldn't load earlier messages.",
  landMissing: msg("That message isn’t available in this chat."),
  empty: "Everyone in this chat reads what you write here.",
  emptyDirect: "It reads every message here.",
  startTalking: "Say hello to get started",
  awayHolds: (away: string) => `${away}. Avalon Flow holds what can wait until then.`,
  unseen: (count: number) =>
    `${count} new ${count === 1 ? "message" : "messages"}. Scroll to the latest.`,
  suggestion: "Suggestion, not sent yet",
  openChatWith: (chatTitle: string) => `Open the chat with ${chatTitle}`,
  editMessage: msg("Edit message"),
  deleteMessage: msg("Delete message"),
  deleteMessageTitle: msg("Delete message?"),
  deleteMessageDetail: msg(
    "This removes your message from the chat. Any replies or approvals that already ran stay as they are.",
  ),
  editMessageFailed: msg("Couldn't save your edit."),
  deleteMessageFailed: msg("Couldn't delete that message."),
} as const;

/**
 * What a chat nobody has written in says. Only an agent's says who reads it: between two people
 * the header already does.
 */
export function avalonEmptyChat(chat: {
  readonly direct: boolean;
  /** Null between people, and until this device learns the agent's name. */
  readonly agentName: string | null;
  readonly about: string | null;
}): { readonly title: string; readonly detail: string | null } {
  if (chat.agentName !== null)
    return {
      title: AVALON_CHAT_COPY.sayHello(chat.agentName),
      detail: chat.about ?? AVALON_CHAT_COPY.emptyDirect,
    };
  return chat.direct
    ? { title: AVALON_CHAT_COPY.startTalking, detail: null }
    : { title: AVALON_CHAT_COPY.none, detail: AVALON_CHAT_COPY.empty };
}
