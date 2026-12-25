// oxlint-disable effecttsgo/global-date -- A chat's first view cuts at the reader's local midnight.
import {
  avalonComputerNoticeId,
  type AvalonChatId,
  type AvalonChatMembersResult,
  type AvalonChatSummary,
  type AvalonLeadsListResult,
  type AvalonMessage,
  type AvalonWaitingItem,
} from "@t3tools/contracts";

import {
  avalonAgentGroups,
  avalonRetiredDirectAgentId,
  avalonRetiredGroupAnswerer,
} from "./avalonAgentRetire.ts";
import {
  avalonGroupCardRows,
  avalonMailedPapers,
  type AvalonCardGroupRow,
} from "./avalonCardGroups.ts";
import { avalonFeedMessages } from "./avalonCardPresentation.ts";
import {
  buildAvalonFeedRows,
  avalonEarlierPage,
  avalonUnseenCount,
  latestAvalonSeq,
  mergeAvalonFeed,
  type AvalonFeedRow,
  type AvalonFeedViewer,
  avalonNewLineSeq,
  type AvalonNewLineHold,
} from "./avalonChatFeed.ts";
import { avalonFeedDisplay } from "./avalonFeedDisplay.ts";
import { avalonFollowsEnd, type AvalonFeedFollow } from "./avalonFeedFollow.ts";
import { avalonMentionCandidates } from "./avalonGroups.ts";
import { emptyAvalonChat, type AvalonChatState } from "./avalonInboxModel.ts";
import { avalonIntroVisible } from "./avalonIntro.ts";
import { avalonChatReadOnly, avalonNoticesOnlyChat } from "./avalonLeadPresentation.ts";
import { avalonHeldAskCards } from "./avalonLive.ts";
import { splitAvalonOutbox, type AvalonOutboxEntry } from "./avalonOutbox.ts";
import { avalonPeopleChatWith } from "./avalonPeopleChat.ts";
import {
  avalonAvatarView,
  avalonChatMuted,
  avalonChatTitle,
  avalonDirectAgentName,
  avalonOwnedLeadAgentId,
} from "./avalonScreenState.ts";

const NO_RETIRED_AGENTS: ReadonlySet<string> = new Set();

/** The round way down to a chat's newest message, on phone and web. */
export const AVALON_SCROLL_TO_END_LABEL = "Scroll to end";

/** A lead's charter as the empty chat's opening lines: whole when short, else cut at a word. */
/**
 * What a chat's screen reads besides the chat and the inbox: a direct chat's leads (the owner's
 * list, retired ones too, where they may restore), and a group's members. `orgId` is the chat's.
 */
/** How long the message a row on Home opened stays tinted. */
export const AVALON_LAND_MARK_MS = 1_600;

export function avalonChatReads(input: {
  readonly chatId: AvalonChatId | null;
  readonly chats: ReadonlyArray<AvalonChatSummary> | null;
  readonly canRestore: boolean;
}) {
  const summary = input.chats?.find((chat) => chat.chatId === input.chatId);
  return {
    orgId: summary?.orgId ?? null,
    leads:
      summary === undefined || summary.kind !== "direct"
        ? null
        : input.canRestore
          ? ("agents" as const)
          : ("leads" as const),
    group: summary !== undefined && summary.kind !== "direct",
  };
}

/** Who a chat is with and what its screen offers, from what the client has read so far. */
export function avalonChatScreen(input: {
  readonly chatId: AvalonChatId | null;
  readonly viewer: AvalonFeedViewer;
  /** The inbox's chats; null until it is read. */
  readonly chats: ReadonlyArray<AvalonChatSummary> | null;
  /** As `avalonChatReads` asks; null until read or when not asked. */
  readonly leads: AvalonLeadsListResult | null;
  readonly group: AvalonChatMembersResult | null;
  /** The viewer may restore a retired agent: their list then carries the retired ones too. */
  readonly canRestore: boolean;
  /** The host has said who the viewer is, so an untitled direct chat's name can be read. */
  readonly namesKnown: boolean;
  readonly nowMs: number;
}) {
  const { viewer, leads, group } = input;
  const summary = input.chats?.find((chat) => chat.chatId === input.chatId);
  const ownedAgentId =
    summary === undefined ? null : avalonOwnedLeadAgentId(summary, viewer.personId);
  const isGroup = summary !== undefined && summary.kind !== "direct";
  const lead =
    leads !== null && ownedAgentId !== null
      ? (leads.leads.find((held) => held.agentId === ownedAgentId) ?? null)
      : null;
  const contact =
    leads !== null && ownedAgentId === null
      ? (leads.contacts?.find((held) => held.chatId === input.chatId) ?? null)
      : null;
  const retiredAgents = viewer.retiredAgents ?? NO_RETIRED_AGENTS;
  // The profile is read after a retire or restore; the directory says it for everyone else.
  const retiredAgentId =
    lead !== null
      ? lead.retired === undefined
        ? null
        : lead.agentId
      : avalonRetiredDirectAgentId(summary, retiredAgents);
  const retiredName =
    retiredAgentId === null
      ? null
      : (lead?.name ?? viewer.agentNames.get(retiredAgentId) ?? "This agent");
  const pairWith =
    summary === undefined || viewer.personId === null
      ? null
      : avalonPeopleChatWith(summary, new Set([viewer.personId]));
  // Their access was removed: the chat keeps its history and takes nothing new until they're back.
  const pairGone =
    pairWith !== null &&
    summary !== undefined &&
    summary.members.some(
      (member) =>
        member.principal._tag === "person" &&
        member.principal.personId === pairWith &&
        member.leftAt !== null,
    );
  return {
    summary,
    isGroup,
    ownedAgentId,
    lead,
    contact,
    /** The lead's charter, which the empty chat's intro opens with. */
    /** What the owner of someone else's lead wrote for the people it talks to. */
    about: contact === null || contact.intro.trim() === "" ? null : contact.intro,
    activeAgents: leads === null ? 0 : avalonAgentGroups(leads.leads).active.length,
    /** A retired direct agent's name; Restore is offered only on the viewer's own, when allowed. */
    retired:
      retiredName === null
        ? null
        : {
            name: retiredName,
            restorable:
              lead !== null && lead.retired !== undefined && input.canRestore ? lead : null,
          },
    readOnly:
      avalonChatReadOnly(summary, viewer.personId) || avalonNoticesOnlyChat(summary) || pairGone,
    noticesOnly: avalonNoticesOnlyChat(summary),
    pairWith,
    pairGone,
    agentName: summary === undefined ? null : avalonDirectAgentName(summary, viewer.agentNames),
    title:
      summary === undefined
        ? "Chat"
        : !input.namesKnown && summary.title === null && summary.kind === "direct"
          ? null
          : avalonChatTitle(summary, viewer.agentNames),
    muted:
      summary !== undefined &&
      viewer.personId !== null &&
      avalonChatMuted(summary, new Set([viewer.personId]), input.nowMs),
    avatar:
      summary === undefined
        ? null
        : avalonAvatarView(
            summary,
            // A teammate whose access was removed keeps their face in the chat with them.
            summary.members.find(
              (member) =>
                (member.leftAt === null && member.principal._tag === "agent") ||
                (member.principal._tag === "person" && member.principal.personId === pairWith),
            ) ?? null,
          ),
    mentionable: avalonMentionCandidates(group?.members ?? null, viewer.retiredAgents),
    silentAnswerer: avalonRetiredGroupAnswerer(group, viewer.retiredAgents),
  };
}
export type AvalonChatScreen = ReturnType<typeof avalonChatScreen>;

/** One row of a chat's feed as drawn: a feed row, a group of cards, or a send not yet acked. */
export type AvalonChatRow =
  | AvalonFeedRow
  | AvalonCardGroupRow
  | {
      readonly type: "pending";
      readonly key: string;
      readonly entry: AvalonOutboxEntry;
      readonly continues: boolean;
    };

/**
 * Whether a row may hold the reader's place while a page lands above it. A day's divider moves up
 * to the top of an earlier page of the same day, so holding it would push the message being read
 * down the screen.
 */
export const avalonRowHoldsPlace = (row: AvalonChatRow) => row.type !== "day";

/** The list's place keeping while the reader is off the end: a page landing above stays put. */
export const AVALON_KEEP_READER_PLACE = {
  data: true,
  size: true,
  shouldRestorePosition: avalonRowHoldsPlace,
} as const;

/**
 * Reading up to the top brings the earlier page, as Load earlier does; only once the reader has
 * scrolled, so opening a chat never reads back on its own. Not while messages are held behind
 * Load earlier activity (a fetched page would land hidden behind them) or after a page failed.
 */
export const avalonReadsEarlierAtTop = (at: {
  readonly following: boolean;
  readonly hiddenEarlier: number;
  readonly pageFailed: boolean;
}) => !at.following && at.hiddenEarlier === 0 && !at.pageFailed;

/** Where a chat's writing area stands: a retired agent's Restore line, a read-only line, or open. */
export type AvalonComposerState = "retired" | "read-only" | "open";

/** How many earlier messages a chat reads looking for the one it was opened on. */
const AVALON_LAND_SEARCH_MAX = 1_000;

type AvalonChatFeedInput = {
  readonly chatId: AvalonChatId;
  readonly live: AvalonChatState;
  /** Pages read before the stream's window. */
  readonly earlier: AvalonChatState;
  /** No earlier page is left to read. */
  readonly exhausted: boolean;
  readonly outbox: ReadonlyArray<AvalonOutboxEntry>;
  readonly viewer: AvalonFeedViewer;
  /** The start of today, local time, for day dividers. */
  readonly dayStart: Date;
  readonly direct: boolean;
  readonly formatTime: (iso: string) => string;
  /** A message the chat was opened on (a notification's, a waiting row's, a task's card). */
  readonly landOn: string | null;
  /**
   * The stream has answered since the chat opened. Until then only the saved copy shows, which
   * can't hold what a push just named, so a `landOn` it lacks isn't read back for.
   */
  readonly caughtUp: boolean;
  readonly ownsLead: boolean;
  readonly agentName: string | null;
  readonly retired: boolean;
  readonly readOnly: boolean;
  /** Where the "New" line was placed; absent or null draws none. */
  readonly newLine?: AvalonNewLineHold | null;
  /**
   * @deprecated No client draws buttons under a reply any more, so this changes nothing; the
   * phone still passes it until its lane drops the line.
   */
  readonly buttonsInMenu?: boolean;
  /** The viewer's open waiting items from the inbox; absent or null until it is read. */
  readonly waiting?: ReadonlyArray<Pick<AvalonWaitingItem, "messageId">> | null;
  /**
   * Where the chat's first view starts (`avalonRecentSince`); older messages wait behind "Load
   * earlier activity". Absent or null shows everything held.
   */
  readonly recentSince?: number | null;
  /** The last seq held when the chat opened (`avalonRecentCut`): later messages never move the cut. */
  readonly recentUpTo?: number | null;
};

/** Where a chat's first view was cut when it opened. */
export type AvalonRecentCut = { readonly since: number; readonly upTo: number };

/**
 * The cut a chat keeps while it is open: taken once its first messages are held, so a reply in a
 * quiet chat, or midnight passing, never hides what the reader was looking at.
 */
export function avalonRecentCut(
  held: AvalonRecentCut | null,
  dayStart: Date,
  messages: ReadonlyArray<Pick<AvalonMessage, "seq">>,
): AvalonRecentCut | null {
  if (held !== null) return held;
  const last = messages.at(-1);
  return last === undefined ? null : { since: avalonRecentSince(dayStart), upTo: last.seq };
}

/** The start of yesterday, local time: a chat opens on today's and yesterday's messages. */
export function avalonRecentSince(dayStart: Date): number {
  const since = new Date(dayStart);
  since.setDate(since.getDate() - 1);
  return since.getTime();
}

/** A first view holds at least this many messages, so a chat shorter than that shows all of it. */
const FIRST_VIEW_LEAST = 20;

/**
 * How many of `messages` (oldest first) wait behind "Load earlier activity": those before
 * `since`, or, when none is that recent, before the last day that has any, so a quiet chat never
 * opens empty. The last day is read up to `upTo` (the last seq held at open), so newer messages
 * don't move it, nor the least a first view holds. The first unread message (`keepSeq`) always shows.
 */
export function avalonRecentHidden(
  messages: ReadonlyArray<Pick<AvalonMessage, "seq" | "createdAt">>,
  since: number,
  keepSeq: number | null,
  upTo: number | null = null,
): number {
  const lastAt = messages.findLastIndex((message) => upTo === null || message.seq <= upTo);
  const last = messages[lastAt];
  if (last === undefined) return 0;
  const lastDay = new Date(last.createdAt);
  lastDay.setHours(0, 0, 0, 0);
  const from = Math.min(since, lastDay.getTime());
  let start = messages.findIndex((message) => Date.parse(message.createdAt) >= from);
  if (start < 0) start = messages.length - 1;
  start = Math.min(start, Math.max(0, lastAt + 1 - FIRST_VIEW_LEAST));
  if (keepSeq !== null) {
    const kept = messages.findIndex((message) => message.seq >= keepSeq);
    if (kept >= 0 && kept < start) start = kept;
  }
  return start;
}

const NEW_LINE_KEY = "new-line";
const NEW_LINE_LABEL = "New";
const LAND_VIEW_POSITION = 0.3;
const NEW_LINE_VIEW_POSITION = 0.08;

/** Where a chat opens once its rows have loaded: a requested message, or its "New" line. */
export type AvalonChatOpenRow = {
  readonly kind: "land" | "new-line";
  /** Stable id for "opened once": the requested `landOn` id, or `"new-line"`. */
  readonly key: string;
  readonly index: number;
  readonly viewPosition: number;
};

/** Stable landing key for an opening row; distinguishes a fresh "New" line after uncovering. */
export function avalonOpenRowKey(
  openRow: AvalonChatOpenRow | null,
  newLineMark: number | null,
): string | null {
  if (openRow === null) return null;
  return openRow.kind === "new-line" ? `${openRow.key}:${newLineMark ?? 0}` : openRow.key;
}

/** Whether `landedKey` has already handled `openRow` for this chat session. */
export function avalonOpenRowLanded(
  openKind: AvalonChatOpenRow["kind"] | null,
  openRowKey: string | null,
  landedKey: string | null,
): boolean {
  if (openKind === null || openRowKey === null) return true;
  if (openKind === "new-line") {
    return (
      landedKey !== null && (!landedKey.startsWith(`${NEW_LINE_KEY}:`) || landedKey === openRowKey)
    );
  }
  return landedKey === openRowKey;
}

/**
 * True while the chat still intends to land on a requested message (including while paging back)
 * or an unread "New" divider; until that lands, the reader has not seen the end.
 */
export function avalonAwaitingOpen(input: {
  readonly landOn: string | null;
  readonly landMissing: boolean;
  readonly openRow: AvalonChatOpenRow | null;
  readonly openRowKey: string | null;
  readonly landedKey: string | null;
}): boolean {
  if (input.landOn !== null) {
    return !input.landMissing && input.landedKey !== input.landOn;
  }
  return !avalonOpenRowLanded(input.openRow?.kind ?? null, input.openRowKey, input.landedKey);
}

/** The highest seq a chat row shows; 0 for rows that show none. */
function avalonChatRowSeq(row: AvalonChatRow): number {
  switch (row.type) {
    case "message":
    case "system":
    case "relay":
      return row.message.seq;
    case "cards":
      return Math.max(
        row.first.message.seq,
        row.question?.message.seq ?? 0,
        ...row.cards.map((card) => card.message.seq),
      );
    case "day":
    case "draft":
    case "footer":
    case "pending":
      return 0;
  }
}

/** The "New" line, drawn as a divider before the row that holds `seq`, and its row index (-1 if none). */
function withNewLine(rows: ReadonlyArray<AvalonChatRow>, seq: number | null) {
  if (seq === null) return { rows, newLineIndex: -1 };
  const index = rows.findIndex((row) => avalonChatRowSeq(row) >= seq);
  if (index < 0) return { rows, newLineIndex: -1 };
  return {
    rows: [
      ...rows.slice(0, index),
      { type: "day" as const, key: NEW_LINE_KEY, label: NEW_LINE_LABEL },
      ...rows.slice(index),
    ],
    newLineIndex: index,
  };
}

/**
 * What a chat's feed shows and in what order, and whether the person may write; scrolling does
 * not change it. The stream's messages, then earlier pages, then the outbox: acked sends join the
 * messages, the rest follow them as pending rows. Repeated notices collapse to their last copy.
 */
export function avalonChatFeedRows(input: AvalonChatFeedInput) {
  const { live } = input;
  const streamed = mergeAvalonFeed(live, input.earlier);
  const { acked, pending, echoed } = splitAvalonOutbox(input.outbox, streamed.messages);
  const { messages } = mergeAvalonFeed(streamed, { ...emptyAvalonChat, messages: acked });
  const held = avalonHeldAskCards(messages, live.presence);
  const visibleMessages = messages.filter(
    (message) =>
      held?.ids.has(message.messageId) !== true &&
      !(message.author._tag === "system" && avalonComputerNoticeId(message.messageId)),
  );
  const widgets = new Map(streamed.widgets.map((widget) => [widget.widgetId, widget]));
  // A chat opened on a message shows everything, so paging back can reach it.
  const hiddenEarlier =
    input.recentSince == null || input.landOn !== null
      ? 0
      : avalonRecentHidden(
          visibleMessages,
          input.recentSince,
          avalonNewLineSeq(visibleMessages, input.newLine ?? null, input.viewer.personId),
          input.recentUpTo ?? null,
        );
  const recentMessages =
    hiddenEarlier === 0 ? visibleMessages : visibleMessages.slice(hiddenEarlier);
  const reacted = new Set(
    streamed.reactions.flatMap((reaction) =>
      reaction.removedAt === null ? [reaction.messageId] : [],
    ),
  );
  const { inside, papers } = avalonMailedPapers(recentMessages, widgets, reacted);
  const feedRows = buildAvalonFeedRows(
    avalonFeedMessages(
      inside.size === 0
        ? recentMessages
        : recentMessages.filter((message) => !inside.has(message.messageId)),
      widgets,
    ),
    input.viewer,
    input.dayStart,
    live.drafts,
    live.clearUpdates,
  );
  const display = avalonFeedDisplay({
    rows: feedRows,
    direct: input.direct,
    formatTime: input.formatTime,
  });
  const shownRows = feedRows.some((row) => display.get(row.key)?.hidden === true)
    ? feedRows.filter((row) => display.get(row.key)?.hidden !== true)
    : feedRows;
  const lastShownRow = shownRows.at(-1);
  const endsOnOwn = lastShownRow?.type === "message" && lastShownRow.own;
  const groupedRows = avalonGroupCardRows(shownRows, widgets, reacted);
  const newLineSeq = avalonNewLineSeq(
    visibleMessages,
    input.newLine ?? null,
    input.viewer.personId,
  );
  const { rows: linedRows, newLineIndex } = withNewLine(groupedRows, newLineSeq);
  const rows: ReadonlyArray<AvalonChatRow> =
    pending.length === 0
      ? linedRows
      : [
          ...linedRows,
          ...pending.map((entry, index) => ({
            type: "pending" as const,
            key: `pending:${entry.clientMessageId}`,
            entry,
            continues: index > 0 || endsOnOwn,
          })),
        ];
  const landOn = input.landOn === null ? null : (inside.get(input.landOn) ?? input.landOn);
  const landIndex =
    landOn === null
      ? -1
      : rows.findIndex((row) =>
          row.type === "message" || row.type === "relay" || row.type === "system"
            ? row.message.messageId === landOn
            : row.type === "cards" &&
              [row.question, ...row.cards].some((card) => card?.message.messageId === landOn),
        );
  const openRow: AvalonChatOpenRow | null =
    landOn !== null
      ? landIndex >= 0
        ? {
            kind: "land",
            key: input.landOn ?? landOn,
            index: landIndex,
            viewPosition: LAND_VIEW_POSITION,
          }
        : null
      : newLineIndex >= 0
        ? {
            kind: "new-line",
            key: NEW_LINE_KEY,
            index: newLineIndex,
            viewPosition: NEW_LINE_VIEW_POSITION,
          }
        : null;
  const earlierPage = avalonEarlierPage(input.chatId, messages, input.exhausted, live.clearedSeq);
  // Older than what has loaded: page back to it rather than open at the end. A deleted one is
  // never found, so the search stops at the chat's start or after so many messages.
  const landUnheld =
    landOn !== null &&
    landIndex < 0 &&
    held?.ids.has(landOn) !== true &&
    !messages.some((message) => message.messageId === landOn);
  const seeksLand = landUnheld && input.caughtUp;
  const landPage =
    seeksLand && input.earlier.messages.length < AVALON_LAND_SEARCH_MAX ? earlierPage : null;
  const landMissing = seeksLand && landPage === null && !live.needsHistoryReload;
  const showIntro = avalonIntroVisible({
    // Nobody is there to greet in a retired agent's chat.
    ownsLead: input.ownsLead && !input.retired,
    agentName: input.agentName,
    viewerPersonId: input.viewer.personId,
    messages,
    pendingCount: pending.length,
    historyIncomplete: earlierPage !== null || live.needsHistoryReload || hiddenEarlier > 0,
  });
  const composer: AvalonComposerState = input.retired
    ? "retired"
    : input.readOnly
      ? "read-only"
      : "open";
  return {
    streamed,
    messages,
    visibleMessages,
    widgets,
    /** The files a mail card opens itself, by its widget id (`avalonMailedPapers`). */
    papers,
    /** Outbox entries the stream now carries, for the outbox to forget. */
    echoed,
    pending,
    /** Before notices collapse and cards group: every message row the feed draws. */
    feedRows,
    rows,
    display,
    /** The row to bring into view for `landOn`; -1 until it has loaded. */
    landIndex,
    /** Messages held but waiting behind "Load earlier activity". */
    hiddenEarlier,
    /** The page to read next to reach `landOn`; null once it has loaded or nothing is left. */
    landPage,
    /** `landOn` wasn't found, and the search is over. */
    landMissing,
    /** `landOn` isn't here yet, and the chat will still look for it. */
    landPending: landUnheld && !landMissing,
    /** The row to open the feed on, or null to open at its end. */
    openRow,
    // A monotone read mark cannot skip the hidden row, even if later rows are visible.
    latestSeq: held?.readThroughSeq ?? latestAvalonSeq(messages),
    earlierPage,
    showIntro,
    // After a reset the feed is empty until the latest page reloads; that's not an empty chat.
    empty: rows.length === 0 && earlierPage === null && !live.needsHistoryReload,
    composer,
  };
}

/**
 * Whether the feed is about to move to where it was opened: a message still being read back for,
 * or a row it hasn't scrolled to (`landed`: the last it did). Until then the end on screen is not
 * where the reader will be, so it counts nothing as read. A search whose page failed has stopped.
 */
export function avalonFeedOpening(
  feed: Pick<ReturnType<typeof avalonChatFeedRows>, "landPending" | "openRow">,
  at: {
    readonly landOn: string | null;
    readonly landed: string | null;
    readonly pageFailed: boolean;
  },
): boolean {
  if (feed.landPending) return at.landed !== at.landOn && !at.pageFailed;
  if (feed.openRow === null) return false;
  // The New line opens a chat once, and never after a message it was opened on.
  return feed.openRow.kind === "new-line" ? at.landed === null : at.landed !== feed.openRow.key;
}

/** Where the feed scrolls, apart from its rows, so a scroll recomputes only this. */
export function avalonChatFeedFollow(
  messages: ReadonlyArray<AvalonMessage>,
  follow: AvalonFeedFollow,
  viewerPersonId: AvalonFeedViewer["personId"],
) {
  const followsEnd = avalonFollowsEnd(follow);
  return {
    /** The list keeps to its end as rows arrive; otherwise it holds what is in view. */
    followsEnd,
    unseen: followsEnd ? 0 : avalonUnseenCount(messages, follow.seenSeq, viewerPersonId),
  };
}

/** A chat's feed rows and where it scrolls, as one view. */
export function avalonChatFeedView(
  input: AvalonChatFeedInput & { readonly follow: AvalonFeedFollow },
) {
  const rows = avalonChatFeedRows(input);
  return {
    ...rows,
    ...avalonChatFeedFollow(rows.visibleMessages, input.follow, input.viewer.personId),
  };
}
export type AvalonChatFeedView = ReturnType<typeof avalonChatFeedView>;
