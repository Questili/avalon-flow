// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { avalonNow } from "./avalonNow.ts";
import {
  AvalonChatHistoryResult,
  AvalonChatSummary,
  AvalonChatTaskRef,
  AvalonMessage,
  AvalonPresence,
  AvalonReaction,
  AvalonWaitingItem,
  AvalonWidget,
  avalonInboxGroupFaces,
  avalonChatWaiting,
  avalonComputerNoticeId,
  avalonNoticesOnlyChat,
  avalonPreviewText,
  type AvalonChatId,
  type AvalonChatListEvent,
  type AvalonInboxGroup,
  type AvalonChatStreamEvent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { formatCompactRelativeElapsed } from "../relativeTime.ts";

import {
  applyAvalonDraft,
  applyAvalonLiveBacklog,
  applyAvalonPresence,
  avalonHeldAskCards,
  avalonWaitingAskHeld,
  AvalonHeldDraft,
  settleAvalonDrafts,
} from "./avalonLive.ts";
import { applyAvalonReaction, mergeAvalonReactions } from "./avalonReactions.ts";
import { avalonJumpWindow } from "./avalonChatJump.ts";
import { AVALON_TYPING_TTL_MS } from "./avalonSeenBy.ts";

export const AVALON_CACHED_MESSAGE_LIMIT = 50;

// Chat list + Home

export const AvalonInboxState = Schema.Struct({
  chats: Schema.Array(AvalonChatSummary),
  /** Unresolved rows only. */
  waiting: Schema.Array(AvalonWaitingItem),
});
export type AvalonInboxState = typeof AvalonInboxState.Type;

/** `left` is local: the viewer's own chat stream reported a non-null `leftAt`. */
export type AvalonInboxEvent =
  | AvalonChatListEvent
  | { readonly _tag: "left"; readonly chatId: AvalonChatId };

export const emptyAvalonInbox: AvalonInboxState = { chats: [], waiting: [] };

/**
 * The app badge: the Chats list's unread total, which the host sends with every push. Waiting on
 * you has its own place in the list and isn't unread.
 */
export const avalonBadgeCount = (state: AvalonInboxState) =>
  state.chats.reduce(
    (total, chat) =>
      total + (chat.archivedAt === null && !avalonNoticesOnlyChat(chat) ? chat.unread : 0),
    0,
  );

/** Nothing in this chat is unread for the viewer, or they left it: its banners can go. */
export const avalonChatSettled = (state: AvalonInboxState, chatId: AvalonChatId) =>
  (state.chats.find((chat) => chat.chatId === chatId)?.unread ?? 0) === 0;

/**
 * Something the viewer had was settled between two inbox states: a chat's unread went down or it
 * left the list, or a waiting row was resolved. Its notifications may be settled on the host now.
 */
export function avalonInboxSettledSince(
  before: AvalonInboxState,
  after: AvalonInboxState,
): boolean {
  const unread = new Map(after.chats.map((chat) => [chat.chatId, chat.unread]));
  const waiting = new Set(after.waiting.map((item) => item.waitingId));
  return (
    before.chats.some((chat) => chat.unread > (unread.get(chat.chatId) ?? 0)) ||
    before.waiting.some((item) => !waiting.has(item.waitingId))
  );
}

function inboxGroupRows(group: AvalonInboxGroup) {
  const { orgId, kind, role, personId, agentId, agentRole, leadAgentId, since, rows } = group;
  return rows.map(
    (
      [
        chatId,
        memberId,
        title,
        created,
        activity,
        lastSeq,
        unread,
        text,
        author,
        otherMemberId,
        brief,
      ],
      index,
    ): AvalonChatSummary => {
      const createdAt = new Date(since + created).toISOString();
      const lastMessageAt = new Date(since + activity).toISOString();
      const faces = avalonInboxGroupFaces(group, index);
      const lastPreview = brief === undefined ? undefined : { gist: text, brief };
      const lineText = lastPreview === undefined ? text : avalonPreviewText(lastPreview.gist);
      const lineAuthor =
        author === undefined || author === null
          ? { personId }
          : typeof author === "object"
            ? { personId: author[0] }
            : author === 0
              ? agentId === undefined
                ? {}
                : { agentId }
              : { agentId: author };
      const authorName = author != null && typeof author === "object" ? author[1] : null;
      const viewerMember = {
        orgId,
        chatId,
        memberId,
        role,
        principal: { _tag: "person" as const, personId },
        joinedAt: createdAt,
        leftAt: null,
        mutedUntil: null,
      };
      const members =
        kind === "direct" && agentId !== undefined && otherMemberId != null
          ? [
              viewerMember,
              {
                orgId,
                chatId,
                memberId: otherMemberId,
                role: agentRole ?? "member",
                principal: { _tag: "agent" as const, agentId },
                joinedAt: createdAt,
                leftAt: null,
                mutedUntil: null,
              },
            ]
          : [viewerMember];
      return {
        chatId,
        orgId,
        title,
        kind,
        createdAt,
        lastMessageAt,
        lastSeq,
        unread,
        archivedAt: null,
        teamId: null,
        ...(leadAgentId === undefined ? {} : { leadAgentId }),
        lastMessage: null,
        lastLine: { text: lineText, ...lineAuthor },
        ...(lastPreview === undefined ? {} : { lastPreview }),
        ...(authorName == null ? {} : { lastAuthorName: authorName }),
        ...(faces === undefined ? {} : { faces }),
        members,
      };
    },
  );
}

export function applyAvalonInboxEvent(
  state: AvalonInboxState,
  event: AvalonInboxEvent,
): AvalonInboxState {
  switch (event._tag) {
    case "snapshot":
      return {
        chats: [
          ...event.chats.map((chat) =>
            withoutUpdateLine(
              chat,
              chat.lastMessage?.progress === true
                ? state.chats.find((held) => held.chatId === chat.chatId)
                : undefined,
            ),
          ),
          ...(event.groups?.flatMap(inboxGroupRows) ?? []),
        ],
        waiting: event.waiting.filter((item) => item.resolvedAt === null),
      };
    case "resumed": {
      if (
        event.chats.length === 0 &&
        (event.groups?.length ?? 0) === 0 &&
        event.waiting.length === 0 &&
        event.removedWaiting.length === 0
      )
        return state;
      const chats = new Map(state.chats.map((chat) => [chat.chatId, chat]));
      for (const chat of [...event.chats, ...(event.groups?.flatMap(inboxGroupRows) ?? [])]) {
        if (avalonChatGone(chat)) chats.delete(chat.chatId);
        else chats.set(chat.chatId, withoutUpdateLine(chat, chats.get(chat.chatId)));
      }
      const waiting = new Map(state.waiting.map((item) => [item.waitingId, item]));
      for (const id of event.removedWaiting) waiting.delete(id);
      for (const item of event.waiting) waiting.set(item.waitingId, item);
      return { chats: [...chats.values()], waiting: [...waiting.values()] };
    }
    case "chat": {
      // The host's last word on a chat the viewer was taken out of, or one that ended.
      if (avalonChatGone(event.chat))
        return applyAvalonInboxEvent(state, { _tag: "left", chatId: event.chat.chatId });
      const index = state.chats.findIndex((chat) => chat.chatId === event.chat.chatId);
      if (index === -1) return { ...state, chats: [...state.chats, event.chat] };
      // An upsert read before a newer one can arrive after it; never move a chat backwards.
      if (event.chat.lastSeq < state.chats[index]!.lastSeq) return state;
      const chats = state.chats.slice();
      chats[index] = withoutUpdateLine(event.chat, state.chats[index]);
      return { ...state, chats };
    }
    case "waiting": {
      const rest = state.waiting.filter((item) => item.waitingId !== event.item.waitingId);
      return {
        ...state,
        waiting: event.item.resolvedAt === null ? [...rest, event.item] : rest,
      };
    }
    case "left":
      return {
        chats: state.chats.filter((chat) => chat.chatId !== event.chatId),
        waiting: state.waiting.filter((item) => item.chatId !== event.chatId),
      };
  }
}

// A progress update is never a chat's last line: the row keeps the line it had until the reply.
function withoutUpdateLine(chat: AvalonChatSummary, held: AvalonChatSummary | undefined) {
  if (chat.lastMessage?.progress !== true || held === undefined) return chat;
  return {
    ...chat,
    lastMessage: held.lastMessage,
    lastLine: held.lastLine,
    lastMessageAt: held.lastMessageAt,
    lastPreview: held.lastPreview,
    lastAuthorName: held.lastAuthorName,
  };
}

/** The viewer is no longer in this chat: every member the row carries has left, or it ended. */
const avalonChatGone = (chat: AvalonChatSummary) =>
  chat.archivedAt !== null ||
  (chat.members.length > 0 && chat.members.every((member) => member.leftAt !== null));

/** Where a chat sits in the list: something waits on the viewer, an agent is on it, or neither. */
export type AvalonInboxFold = "needsYou" | "working" | "rest";

const FOLD_ORDER: Record<AvalonInboxFold, number> = { needsYou: 0, working: 1, rest: 2 };

export interface AvalonInboxRow {
  readonly chat: AvalonChatSummary;
  readonly waitingCount: number;
  /** Its number in the list: unread messages. What is asked of the viewer there is the bell's. */
  readonly mark: number;
  readonly fold: AvalonInboxFold;
}

/** What waits on someone else that the viewer may look at but not answer, oldest first. */
export interface AvalonWaitsForGroup {
  readonly personId: string;
  readonly name: string;
  readonly items: ReadonlyArray<AvalonWaitingItem>;
}

export interface AvalonInboxView {
  /** Needs you, then Working, then the rest; most recent activity first within each. */
  readonly rows: ReadonlyArray<AvalonInboxRow>;
  /** Chats per fold. */
  readonly folds: Readonly<Record<AvalonInboxFold, number>>;
  /** What needs the viewer on Home, oldest first: the viewer's own, never someone else's. */
  readonly waiting: ReadonlyArray<AvalonWaitingItem>;
  /** What waits on others the viewer may see, one group per person (`waitsFor`). */
  readonly waitsFor: ReadonlyArray<AvalonWaitsForGroup>;
  readonly unreadCount: number;
  /** The rows' marks together: the number on the way to Chats. */
  readonly chatsMark: number;
  /** `avalonWaitingCount` of `waiting`. */
  readonly waitingCount: number;
}

export const avalonWaitingChat = (
  item: AvalonWaitingItem,
  chats: ReadonlyArray<AvalonChatSummary>,
) => chats.find((chat) => chat.orgId === item.orgId && chat.chatId === item.chatId);

const avalonCountedWaiting = (
  waiting: ReadonlyArray<AvalonWaitingItem>,
  chats: ReadonlyArray<AvalonChatSummary>,
) =>
  waiting.filter(
    (item) =>
      avalonChatWaiting(item) &&
      item.waitsFor === undefined &&
      (item.ordinaryTurnAsk === undefined ||
        !avalonWaitingAskHeld(item, avalonWaitingChat(item, chats)?.activeWakeups)),
  );

/** The questions and decisions waiting on the viewer, not the ask still being raised. */
export const avalonWaitingCount = (
  waiting: ReadonlyArray<AvalonWaitingItem>,
  chats: ReadonlyArray<AvalonChatSummary> = [],
) => avalonCountedWaiting(waiting, chats).length;

/**
 * Where a chat that needs the viewer opens: on the oldest card waiting on them there, as from
 * Waiting; null when nothing there waits on a message.
 */
export function avalonChatWaitingMessage(
  waiting: ReadonlyArray<AvalonWaitingItem>,
  chat: Pick<AvalonChatSummary, "orgId" | "chatId">,
) {
  let oldest: AvalonWaitingItem | null = null;
  for (const item of waiting) {
    // The host only sets `waitsFor` when a card waits on someone other than the viewer.
    if (
      !avalonChatWaiting(item) ||
      item.waitsFor !== undefined ||
      item.resolvedAt !== null ||
      item.messageId === null
    )
      continue;
    if (item.orgId !== chat.orgId || item.chatId !== chat.chatId) continue;
    if (
      oldest === null ||
      (item.createdAt.localeCompare(oldest.createdAt) ||
        item.waitingId.localeCompare(oldest.waitingId)) < 0
    )
      oldest = item;
  }
  return oldest?.messageId ?? null;
}

const activityAt = (chat: AvalonChatSummary) => chat.lastMessageAt ?? chat.createdAt;

/**
 * Waiting items already cover every way a chat asks the viewer: an open choice card (decision),
 * an approval, a deferral or a lead's question (question), a mention or a suggestion.
 */
function avalonInboxFold(chat: AvalonChatSummary, waitingCount: number): AvalonInboxFold {
  if (waitingCount > 0) return "needsYou";
  return chat.working === true ? "working" : "rest";
}

export function selectAvalonInboxView(state: AvalonInboxState): AvalonInboxView {
  const byAge = (a: AvalonWaitingItem, b: AvalonWaitingItem) =>
    a.createdAt.localeCompare(b.createdAt) || a.waitingId.localeCompare(b.waitingId);
  const waiting = state.waiting.filter(
    (item) => avalonChatWaiting(item) && item.waitsFor === undefined,
  );
  const groups = new Map<string, { name: string; items: Array<AvalonWaitingItem> }>();
  for (const item of state.waiting) {
    if (item.waitsFor === undefined || !avalonChatWaiting(item)) continue;
    const group = groups.get(item.waitsFor.personId) ?? { name: item.waitsFor.name, items: [] };
    group.items.push(item);
    groups.set(item.waitsFor.personId, group);
  }
  const waitingByChat = new Map<AvalonChatId, number>();
  for (const item of waiting) {
    waitingByChat.set(item.chatId, (waitingByChat.get(item.chatId) ?? 0) + 1);
  }
  const folds = { needsYou: 0, working: 0, rest: 0 };
  const rows = state.chats
    .filter((chat) => chat.archivedAt === null && !avalonNoticesOnlyChat(chat))
    .map((source) => {
      // An old host or offline snapshot may still have a computer event as its preview.
      const chat =
        source.lastMessage?.author._tag === "system" &&
        avalonComputerNoticeId(source.lastMessage.messageId)
          ? { ...source, lastMessage: null, lastMessageAt: null }
          : source;
      const waitingCount = waitingByChat.get(chat.chatId) ?? 0;
      const fold = avalonInboxFold(chat, waitingCount);
      folds[fold] += 1;
      return { chat, waitingCount, mark: chat.unread, fold };
    })
    .sort((a, b) => {
      const fold = FOLD_ORDER[a.fold] - FOLD_ORDER[b.fold];
      if (fold !== 0) return fold;
      const activity = activityAt(b.chat).localeCompare(activityAt(a.chat));
      return activity !== 0 ? activity : a.chat.chatId.localeCompare(b.chat.chatId);
    });
  return {
    rows,
    folds,
    waiting: [...waiting].sort(byAge),
    waitsFor: [...groups].map(([personId, group]) => ({
      personId,
      name: group.name,
      items: [...group.items].sort(byAge),
    })),
    unreadCount: avalonBadgeCount(state),
    chatsMark: rows.reduce((total, row) => total + row.mark, 0),
    waitingCount: avalonWaitingCount(waiting, state.chats),
  };
}

// Who a chat waits on: the viewer, someone else who is on it, or someone else gone quiet.

/**
 * `needsYou`: something waits on the viewer. `stalled`: it waits on someone else (a teammate's
 * answer, an agent's run) and nothing has moved for too long. `covered`: someone else has it and
 * it is moving. `quiet`: nothing waits.
 */
export type AvalonThreadStatus = "needsYou" | "stalled" | "covered" | "quiet";

/** A teammate's answer unanswered this long is stalled. */
export const AVALON_WAITS_FOR_STALLED_MS = 24 * 60 * 60_000;
/** The host marks a run quiet after two minutes; a long command is often that quiet, so lists wait. */
const WORK_STALLED_MS = 10 * 60_000;

/** Why a chat or waiting group is stalled: a run with no progress, or someone's unanswered ask. */
export type AvalonStalledReason =
  | { readonly kind: "work"; readonly sinceMs: number }
  | { readonly kind: "waitsFor"; readonly who: string; readonly sinceMs: number };

const STATUS_ORDER: Record<AvalonThreadStatus, number> = {
  needsYou: 0,
  stalled: 1,
  covered: 2,
  quiet: 3,
};

/** Higher first: needs you, then stalled above covered, then quiet. */
const avalonThreadStatusOrder = (a: AvalonThreadStatus, b: AvalonThreadStatus) =>
  STATUS_ORDER[a] - STATUS_ORDER[b];

/** The oldest unanswered ask in a `waitsFor` group that has sat at least `AVALON_WAITS_FOR_STALLED_MS`. */
export function avalonWaitsForStalledReason(
  group: AvalonWaitsForGroup,
  now: number,
): Extract<AvalonStalledReason, { readonly kind: "waitsFor" }> | null {
  let oldest: number | null = null;
  for (const item of group.items) {
    if (item.resolvedAt !== null) continue;
    const at = Date.parse(item.createdAt);
    if (!Number.isNaN(at) && (oldest === null || at < oldest)) oldest = at;
  }
  return oldest !== null && now - oldest >= AVALON_WAITS_FOR_STALLED_MS
    ? { kind: "waitsFor", who: group.name, sinceMs: oldest }
    : null;
}

/**
 * Why a chat is stalled, or null while moving, quiet, or waiting on the viewer. Never guesses a
 * run is stalled without the host's `stalledSince`.
 */
export function avalonThreadStalledReason(input: {
  readonly chat: Pick<AvalonChatSummary, "chatId" | "orgId" | "stalledSince">;
  readonly waitingCount: number;
  readonly working: boolean;
  readonly waitsFor: ReadonlyArray<AvalonWaitsForGroup>;
  readonly now: number;
}): AvalonStalledReason | null {
  if (input.waitingCount > 0) return null;
  const { chat, now } = input;
  let oldestAsk: { readonly who: string; readonly sinceMs: number } | null = null;
  for (const group of input.waitsFor)
    for (const item of group.items) {
      if (item.chatId !== chat.chatId || item.orgId !== chat.orgId || item.resolvedAt !== null)
        continue;
      const at = Date.parse(item.createdAt);
      if (!Number.isNaN(at) && (oldestAsk === null || at < oldestAsk.sinceMs))
        oldestAsk = { who: group.name, sinceMs: at };
    }
  if (oldestAsk !== null && now - oldestAsk.sinceMs >= AVALON_WAITS_FOR_STALLED_MS)
    return { kind: "waitsFor", ...oldestAsk };
  if (input.working && chat.stalledSince !== undefined) {
    const sinceMs = Date.parse(chat.stalledSince);
    if (now - sinceMs >= WORK_STALLED_MS) return { kind: "work", sinceMs };
  }
  return null;
}

/** Short, plain reason a chat or waiting group is stalled, reusing compact elapsed formatting. */
export function formatAvalonStalledReason(
  reason: AvalonStalledReason,
  nowMs: number,
  resolve: M = mSource,
): string {
  const elapsed = formatCompactRelativeElapsed(Math.max(60_000, nowMs - reason.sinceMs), resolve);
  return reason.kind === "work"
    ? resolve(msg`No progress for ${{ elapsed }}`)
    : resolve(msg`${{ who: reason.who }} hasn't answered for ${{ elapsed }}`);
}

export function avalonThreadStatus(input: {
  readonly chat: Pick<AvalonChatSummary, "chatId" | "orgId" | "stalledSince">;
  /** The viewer's own waiting count here (`AvalonInboxRow.waitingCount`). */
  readonly waitingCount: number;
  /** An agent is on it now; pass the paused-aware value where the list has one. */
  readonly working: boolean;
  /** What waits on others (`AvalonInboxView.waitsFor`), any chat's. */
  readonly waitsFor: ReadonlyArray<AvalonWaitsForGroup>;
  readonly now: number;
}): AvalonThreadStatus {
  if (input.waitingCount > 0) return "needsYou";
  if (avalonThreadStalledReason(input) !== null) return "stalled";
  const hasWaitsFor = input.waitsFor.some((group) =>
    group.items.some(
      (item) =>
        item.chatId === input.chat.chatId &&
        item.orgId === input.chat.orgId &&
        item.resolvedAt === null,
    ),
  );
  return hasWaitsFor || input.working ? "covered" : "quiet";
}

export const AVALON_THREAD_GROUP_COPY = {
  needsYou: "Needs you",
  waitingOnOthers: "Waiting on others",
  stalled: "Stalled",
  covered: "No action needed",
} as const;

/**
 * The Needs you and Waiting on others groups, each in the list's own order: stalled chats lead
 * Waiting on others, so what went quiet is seen before what is in hand.
 */
export function avalonThreadGroups<Row>(
  rows: ReadonlyArray<Row>,
  statusOf: (row: Row) => AvalonThreadStatus,
): {
  readonly needsYou: ReadonlyArray<Row>;
  readonly waitingOnOthers: ReadonlyArray<Row>;
  readonly rest: ReadonlyArray<Row>;
} {
  const tagged = rows.map((row, index) => ({ row, index, status: statusOf(row) }));
  const others = tagged
    .filter((one) => one.status === "stalled" || one.status === "covered")
    .sort((a, b) => avalonThreadStatusOrder(a.status, b.status) || a.index - b.index);
  return {
    needsYou: tagged.filter((one) => one.status === "needsYou").map((one) => one.row),
    waitingOnOthers: others.map((one) => one.row),
    rest: tagged.filter((one) => one.status === "quiet").map((one) => one.row),
  };
}

// One chat's feed

export const AvalonChatState = Schema.Struct({
  /** Ascending by seq, one per message. */
  messages: Schema.Array(AvalonMessage),
  /** Highest revision per widget. */
  widgets: Schema.Array(AvalonWidget),
  /** Highest seq up to which nothing is missing; the `afterSeq` to resume the stream with. */
  contiguousSeq: Schema.Number,
  /** The last backlog's `lastChangeSeq`; the `afterChangeSeq` that replays edits made offline. */
  changeSeq: Schema.Number,
  reads: Schema.Record(Schema.String, Schema.Number),
  /** The viewer's own read mark from the stream's backlog; null from a host without it. Never cached. */
  readSeq: Schema.NullOr(Schema.Number).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The server reported a gap of more than 200; reload the latest page with history. */
  needsHistoryReload: Schema.Boolean,
  /** The chat's seq when it was last cleared; nothing older than the next one exists. */
  clearedSeq: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  /** The viewer left; the stream has ended. Never cached. */
  left: Schema.Boolean,
  /** The host refused the chat stream for good; it has ended. Never cached. */
  closed: Schema.NullOr(
    Schema.Literals([
      "not_found",
      "not_allowed",
      "disabled",
      "widget_changed",
      "use_approvals",
      "invalid_state",
      "limit",
      "floor_not_granted",
      "floor_closed",
    ]),
  ),
  /** Streaming replies, oldest first; hub-only, never cached. */
  drafts: Schema.Array(AvalonHeldDraft).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** What each working agent is doing; hub-only, never cached. */
  presence: Schema.Array(AvalonPresence).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Live reactions on held messages; a backlog that carries them replaces the set. */
  reactions: Schema.Array(AvalonReaction).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Counts changes to who is in the chat, its name or its lead, so its details reread them. */
  memberChanges: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  /** Ephemeral typing marks (memberId -> expiresAt ms); hub-only, never cached. */
  typing: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
  /** Other people's read marks for "Seen by", from the backlog and batched `reads`; hub-only, never cached. */
  seen: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
  /** The host's setting, from its latest backlog: a turn's updates go once its reply is posted. */
  clearUpdates: Schema.optional(Schema.Boolean),
  /** Live task reference when this chat is a task discussion chat. */
  task: Schema.optional(AvalonChatTaskRef),
  /** Transient jump window cursor for direct target-message history loads; never cached. */
  jump: AvalonChatHistoryResult.fields.jump,
});
export type AvalonChatState = typeof AvalonChatState.Type;

export const emptyAvalonChat: AvalonChatState = {
  messages: [],
  widgets: [],
  contiguousSeq: 0,
  changeSeq: 0,
  reads: {},
  readSeq: null,
  needsHistoryReload: false,
  clearedSeq: 0,
  left: false,
  closed: null,
  drafts: [],
  presence: [],
  reactions: [],
  memberChanges: 0,
  clearUpdates: false,
};

const NO_SEEN: Readonly<Record<string, number>> = {};

function mergeReads(
  current: Readonly<Record<string, number>>,
  incoming: ReadonlyArray<{ readonly memberId: string; readonly seq: number }> | undefined,
): Readonly<Record<string, number>> {
  if (incoming === undefined || incoming.length === 0) return current;
  let next: Record<string, number> | null = null;
  for (const mark of incoming) {
    const held = (next ?? current)[mark.memberId] ?? 0;
    if (mark.seq !== held) {
      next ??= { ...current };
      next[mark.memberId] = mark.seq;
    }
  }
  return next ?? current;
}

// Mark unread can rewind the committed mark. Checkpoints omit these opening snapshots.
function openingMarks(
  state: AvalonChatState,
  event: Extract<AvalonChatStreamEvent, { _tag: "backlog" | "reset" }>,
) {
  const seen = event.reads === undefined ? state.seen : mergeReads(NO_SEEN, event.reads);
  const same =
    Object.keys(seen ?? NO_SEEN).length === Object.keys(state.seen ?? NO_SEEN).length &&
    mergeReads(state.seen ?? NO_SEEN, event.reads) === (state.seen ?? NO_SEEN);
  return {
    readSeq: event.readSeq ?? state.readSeq,
    reads:
      event.readSeq === undefined || Object.keys(state.reads).length === 0 ? state.reads : NO_SEEN,
    seen: same ? state.seen : seen,
  };
}

function omitKey(
  record: Readonly<Record<string, number>>,
  key: string,
): Readonly<Record<string, number>> {
  const next: Record<string, number> = {};
  for (const [entryKey, value] of Object.entries(record)) {
    if (entryKey !== key) next[entryKey] = value;
  }
  return next;
}

/** Every Avalon refusal but `unavailable`, which the stream retries. */
export type AvalonChatClosedReason = NonNullable<AvalonChatState["closed"]>;

function mergeMessages(
  current: ReadonlyArray<AvalonMessage>,
  incoming: ReadonlyArray<AvalonMessage>,
  /** Unheld messages below this seq are dropped; history pages pass none to prepend. */
  floorSeq = Number.NEGATIVE_INFINITY,
): ReadonlyArray<AvalonMessage> {
  if (incoming.length === 0) return current;
  // Live messages arrive in order past the last held one. Anything else, such as a backlog's
  // changed older messages, replaces the held copy of that message.
  if (
    (current.length === 0
      ? incoming[0]!.seq >= floorSeq
      : incoming[0]!.seq > current[current.length - 1]!.seq) &&
    incoming.every((message, index) => index === 0 || message.seq > incoming[index - 1]!.seq)
  ) {
    return [...current, ...incoming];
  }
  const byId = new Map(current.map((message) => [message.messageId, message]));
  let changed = false;
  for (const message of incoming) {
    // Inserting a changed message below the window would strand the seqs between it and the
    // window: "Load earlier" pages from the oldest held seq.
    const held = byId.get(message.messageId);
    if (message.seq < floorSeq && held === undefined) continue;
    // Never overwrite a newer revision with an older replay or stale history page.
    if (
      held !== undefined &&
      held.changeSeq !== undefined &&
      message.changeSeq !== undefined &&
      message.changeSeq < held.changeSeq
    ) {
      continue;
    }
    // A later copy of the same message carries its newest status or edit.
    byId.set(message.messageId, message);
    changed = true;
  }
  return changed ? [...byId.values()].sort((a, b) => a.seq - b.seq) : current;
}

/** The lowest seq a stream event may insert: the oldest held, or past a reset's cursor. */
const streamFloor = (state: AvalonChatState) =>
  state.messages[0]?.seq ?? (state.needsHistoryReload ? state.contiguousSeq + 1 : 0);

function mergeWidgets(
  current: ReadonlyArray<AvalonWidget>,
  incoming: ReadonlyArray<AvalonWidget>,
): ReadonlyArray<AvalonWidget> {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((widget) => [widget.widgetId, widget]));
  let changed = false;
  for (const widget of incoming) {
    const held = byId.get(widget.widgetId);
    if (held !== undefined && widget.revision <= held.revision) continue;
    byId.set(widget.widgetId, widget);
    changed = true;
  }
  return changed ? [...byId.values()] : current;
}

/** Walks forward from `from` over held seqs. Gaps stay open until a backlog fills them. */
function advanceContiguous(messages: ReadonlyArray<AvalonMessage>, from: number): number {
  let seq = from;
  for (const message of messages) {
    if (message.seq === seq + 1) seq = message.seq;
    else if (message.seq > seq + 1) break;
  }
  return seq;
}

export function applyAvalonChatEvent(
  state: AvalonChatState,
  event: AvalonChatStreamEvent,
  now: string = avalonNow().toISOString(),
): AvalonChatState {
  switch (event._tag) {
    case "backlog": {
      const messages = mergeMessages(state.messages, event.messages, streamFloor(state));
      // The server sent everything visible to this viewer through `lastSeq`, so seqs it skipped
      // (suggestions shown to others) are not gaps.
      const filled = Math.max(state.contiguousSeq, event.lastSeq);
      const widgets = mergeWidgets(state.widgets, event.widgets);
      const contiguousSeq = advanceContiguous(messages, filled);
      // Only a fully applied backlog moves it; live events keep this snapshot cursor.
      const changeSeq = event.lastChangeSeq ?? state.changeSeq;
      const live = applyAvalonLiveBacklog(state, event, messages, now);
      // The host sends the chat's live reactions in full; a backlog without them keeps ours.
      const reactions = event.reactions ?? state.reactions;
      const clearedSeq = event.clearedSeq ?? state.clearedSeq;
      const marks = openingMarks(state, event);
      const clearUpdates = event.clearUpdates ?? state.clearUpdates;
      if (
        state.typing === undefined &&
        marks.readSeq === state.readSeq &&
        marks.reads === state.reads &&
        marks.seen === state.seen &&
        clearUpdates === state.clearUpdates &&
        clearedSeq === state.clearedSeq &&
        reactions === state.reactions &&
        messages === state.messages &&
        widgets === state.widgets &&
        contiguousSeq === state.contiguousSeq &&
        changeSeq === state.changeSeq &&
        (live.drafts === state.drafts || (live.drafts.length === 0 && state.drafts.length === 0)) &&
        (live.presence === state.presence ||
          (live.presence.length === 0 && state.presence.length === 0))
      ) {
        return state;
      }
      return {
        ...state,
        messages,
        widgets,
        contiguousSeq,
        changeSeq,
        clearedSeq,
        ...marks,
        reactions,
        clearUpdates,
        ...live,
        // A stream that comes back starts with nobody typing; a typer's next mark says so again.
        typing: undefined,
      };
    }
    case "reset":
      return {
        ...state,
        ...openingMarks(state, event),
        typing: undefined,
        messages: [],
        widgets: [],
        contiguousSeq: event.lastSeq,
        changeSeq: event.lastChangeSeq ?? 0,
        needsHistoryReload: true,
        clearedSeq: event.clearedSeq ?? state.clearedSeq,
        presence: event.presence ?? state.presence,
        // A cleared chat keeps nothing that hung on its messages; a draft's later deltas no
        // longer line up, so its reply shows when it lands.
        reactions: event.reactions ?? (event.cleared === true ? [] : state.reactions),
        ...(event.cleared === true ? { drafts: [] } : {}),
      };
    case "message": {
      const messages = mergeMessages(state.messages, [event.message], streamFloor(state));
      const authorMemberId =
        event.message.author._tag === "human" ? event.message.author.memberId : undefined;
      const typing =
        authorMemberId !== undefined && state.typing !== undefined && authorMemberId in state.typing
          ? omitKey(state.typing, authorMemberId)
          : state.typing;
      if (messages === state.messages && typing === state.typing) return state;
      return {
        ...state,
        messages,
        ...(typing === undefined ? {} : { typing }),
        contiguousSeq: advanceContiguous(messages, state.contiguousSeq),
        drafts: settleAvalonDrafts(state.drafts, [event.message]),
      };
    }
    case "widget": {
      const widgets = mergeWidgets(state.widgets, [event.widget]);
      if (widgets === state.widgets) return state;
      // A host card's notice is sent before its card exists; the host then names the card on
      // the stored row, as here, so the row shows the card without a reread.
      const { messageId, widgetId } = event.widget;
      const bare = (message: AvalonMessage) =>
        message.messageId === messageId && message.widgetId === null;
      return state.messages.some(bare)
        ? {
            ...state,
            widgets,
            messages: state.messages.map((m) => (bare(m) ? { ...m, widgetId } : m)),
          }
        : { ...state, widgets };
    }
    case "member":
      // The host sends a departure only to the one who left; anything else is a change to reread.
      return event.member.leftAt === null
        ? { ...state, memberChanges: state.memberChanges + 1 }
        : { ...state, left: true };
    case "read": {
      if (state.reads[event.memberId] === event.seq) return state;
      return { ...state, reads: { ...state.reads, [event.memberId]: event.seq } };
    }
    case "reads": {
      const held = state.seen ?? NO_SEEN;
      const seen = mergeReads(held, event.marks);
      return seen === held ? state : { ...state, seen };
    }
    case "typing": {
      const current = state.typing ?? {};
      if (!event.typing) {
        if (!(event.memberId in current)) return state;
        return { ...state, typing: omitKey(current, event.memberId) };
      }
      const nowMs = Number.isNaN(Date.parse(now)) ? 0 : Date.parse(now);
      // Lapsed marks go as the next one comes, so the record never outgrows who is typing now.
      const typing: Record<string, number> = {};
      for (const [memberId, expiresAt] of Object.entries(current))
        if (expiresAt > nowMs) typing[memberId] = expiresAt;
      typing[event.memberId] = nowMs + AVALON_TYPING_TTL_MS;
      return { ...state, typing };
    }
    case "draft": {
      const drafts = applyAvalonDraft(state.drafts, state.messages, event, now);
      return drafts === state.drafts ? state : { ...state, drafts };
    }
    case "presence": {
      const presence = applyAvalonPresence(state.presence, event);
      // A run that ended without its durable message can't finish its draft.
      const drafts =
        event.presence === null
          ? state.drafts.filter((draft) => draft.agentId !== event.agentId)
          : state.drafts;
      if (presence === state.presence && drafts.length === state.drafts.length) return state;
      return {
        ...state,
        presence,
        drafts: drafts.length === state.drafts.length ? state.drafts : drafts,
      };
    }
    case "reaction": {
      const reactions = applyAvalonReaction(state.reactions, event.reaction);
      return reactions === state.reactions ? state : { ...state, reactions };
    }
    case "task":
      return { ...state, task: event.task };
  }
}

/** An older page from `avalon.chat.history`. */
export function applyAvalonChatHistory(
  state: AvalonChatState,
  page: AvalonChatHistoryResult,
): AvalonChatState {
  return {
    ...state,
    ...avalonJumpWindow(state, page),
    messages: mergeMessages(state.messages, page.messages),
    widgets: mergeWidgets(state.widgets, page.widgets),
    reactions: mergeAvalonReactions(state.reactions, page.reactions ?? []),
    needsHistoryReload: false,
  };
}

/** The latest messages and the widgets they anchor, for the device cache. */
export function trimAvalonChatForCache(state: AvalonChatState): AvalonChatState {
  // Presence isn't cached: replay from the first hidden card instead of painting it on boot.
  const held = avalonHeldAskCards(state.messages, state.presence);
  const messages = (
    held === null
      ? state.messages
      : state.messages.filter((message) => message.seq <= held.readThroughSeq)
  ).slice(-AVALON_CACHED_MESSAGE_LIMIT);
  const kept = new Set(messages.map((message) => message.messageId));
  return {
    ...state,
    messages,
    contiguousSeq:
      held === null ? state.contiguousSeq : Math.min(state.contiguousSeq, held.readThroughSeq),
    widgets: state.widgets.filter((widget) => kept.has(widget.messageId)),
    reactions: state.reactions.filter((reaction) => kept.has(reaction.messageId)),
    left: false,
    closed: null,
    readSeq: null,
    drafts: [],
    presence: [],
    memberChanges: 0,
    typing: undefined,
    seen: undefined,
    jump: undefined,
  };
}
