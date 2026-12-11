import {
  KIN_TEAM_ROOM_TEAM_ID,
  type KinChatId,
  type KinChatSummary,
  type KinChatTaskRef,
  type KinWaitingItem,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";

import type { KinChatState, KinInboxState } from "./kinInboxModel.ts";
import type { KinHeldDraft } from "./kinLive.ts";
import type { KinSynced } from "./kinStreams.ts";

type ChatResult = AsyncResult.AsyncResult<KinSynced<KinChatState>, unknown> | null;
type InboxResult = AsyncResult.AsyncResult<KinSynced<KinInboxState>, unknown> | null;

/** Who is typing and who has read, live; null until the chat's stream has answered. */
export interface KinChatPeers {
  readonly typing: Readonly<Record<string, number>> | undefined;
  readonly seen: Readonly<Record<string, number>> | undefined;
}

/** What one open chat reads from the org-wide inbox, isolated from other chats' updates. */
export interface KinChatInboxSlice {
  readonly loaded: boolean;
  readonly summary: KinChatSummary | undefined;
  readonly teamRoomId: KinChatId | null;
  readonly waiting: ReadonlyArray<KinWaitingItem> | null;
}

// Typing and other people's reads arrive every few seconds in a busy group; nothing else in the
// feed depends on them, so these keys never wake the message list.
const PEER_KEYS: ReadonlySet<string> = new Set(["typing", "seen"]);

/** Same active drafts in the same order and metadata; streaming `text` deltas stay out of the feed. */
function sameDraftStructure(
  a: ReadonlyArray<KinHeldDraft>,
  b: ReadonlyArray<KinHeldDraft>,
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x !== y &&
      (x.draftId !== y.draftId ||
        x.sourceWakeupId !== y.sourceWakeupId ||
        x.agentId !== y.agentId ||
        x.startedAt !== y.startedAt)
    )
      return false;
  }
  return true;
}

/** The same chat state apart from who is typing, who has read, and streaming draft text. */
function kinChatSameApartFromPeers(a: KinChatState, b: KinChatState): boolean {
  if (a === b) return true;
  const record = (state: KinChatState) => state as unknown as Readonly<Record<string, unknown>>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (PEER_KEYS.has(key)) continue;
    if (key === "drafts") {
      if (!sameDraftStructure(a.drafts, b.drafts)) return false;
      continue;
    }
    if (record(a)[key] !== record(b)[key]) return false;
  }
  return true;
}

/** Whether the feed would draw the two results alike; `savedAt` alone moving draws nothing new. */
function kinChatFeedSame(a: ChatResult, b: ChatResult): boolean {
  if (a === b) return true;
  if (a === null || b === null || !AsyncResult.isSuccess(a) || !AsyncResult.isSuccess(b))
    return false;
  return (
    a.waiting === b.waiting &&
    a.value.live === b.value.live &&
    a.value.access === b.value.access &&
    kinChatSameApartFromPeers(a.value.value, b.value.value)
  );
}

const peersOf = (result: ChatResult): KinChatPeers | null =>
  result === null || !AsyncResult.isSuccess(result) || !result.value.live
    ? null
    : { typing: result.value.value.typing, seen: result.value.value.seen };

const samePeers = (a: KinChatPeers | null, b: KinChatPeers | null) =>
  a === b || (a !== null && b !== null && a.typing === b.typing && a.seen === b.seen);

const draftTextOf = (result: ChatResult, draftId: string): string | null =>
  result === null
    ? null
    : (Option.getOrNull(AsyncResult.value(result))?.value.drafts.find(
        (draft) => draft.draftId === draftId,
      )?.text ?? null);

const sameTask = (a: KinChatTaskRef | undefined, b: KinChatTaskRef | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.key === b.key &&
    a.title === b.title &&
    a.state === b.state &&
    a.dueAt === b.dueAt &&
    a.dueAllDay === b.dueAllDay &&
    a.late === b.late &&
    a.closedAt === b.closedAt &&
    a.steps?.done === b.steps?.done &&
    a.steps?.total === b.steps?.total &&
    a.holderName === b.holderName &&
    a.nextStep === b.nextStep);

const taskOf = (result: ChatResult): KinChatTaskRef | undefined =>
  result === null ? undefined : Option.getOrNull(AsyncResult.value(result))?.value.task;

/** The task a chat's stream carries, blind to messages, typing, reads, and streaming draft text. */
export const kinChatTask = Atom.family((source: Atom.Atom<ChatResult>) =>
  Atom.make((get) => taskOf(get(source))).pipe(Atom.withEquality(sameTask)),
);

/**
 * A chat atom split in three: `feed` ignores typing, reads, and streaming draft text so the
 * message list never redraws for them; `peers` tracks typing and reads; `draftText` tracks one
 * draft's live text so only that draft bubble updates on each token delta.
 */
export const kinChatQuiet = Atom.family((source: Atom.Atom<ChatResult>) => ({
  feed: Atom.make((get) => get(source)).pipe(Atom.withEquality(kinChatFeedSame)),
  peers: Atom.make((get) => peersOf(get(source))).pipe(Atom.withEquality(samePeers)),
  draftText: Atom.family((draftId: string) =>
    Atom.make((get) => draftTextOf(get(source), draftId)),
  ),
}));

const EMPTY_INBOX_SLICE: KinChatInboxSlice = {
  loaded: false,
  summary: undefined,
  teamRoomId: null,
  waiting: null,
};

const chatInboxOf = (
  result: InboxResult,
  chatId: KinChatId | null,
  orgId: string,
): KinChatInboxSlice => {
  if (result === null || !AsyncResult.isSuccess(result)) return EMPTY_INBOX_SLICE;
  const chats = result.value.value.chats ?? [];
  const waiting = result.value.value.waiting;
  return {
    loaded: true,
    summary: chatId === null ? undefined : chats.find((chat) => chat.chatId === chatId),
    teamRoomId:
      chats.find((chat) => chat.orgId === orgId && chat.teamId === KIN_TEAM_ROOM_TEAM_ID)?.chatId ??
      null,
    waiting:
      waiting === undefined
        ? null
        : chatId === null
          ? []
          : waiting.filter((item) => item.chatId === chatId),
  };
};

const sameWaiting = (
  a: ReadonlyArray<KinWaitingItem> | null,
  b: ReadonlyArray<KinWaitingItem> | null,
): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.length === b.length &&
    a.every((item, index) => item === b[index]));

const sameChatInbox = (a: KinChatInboxSlice, b: KinChatInboxSlice): boolean =>
  a === b ||
  (a.loaded === b.loaded &&
    a.summary === b.summary &&
    a.teamRoomId === b.teamRoomId &&
    sameWaiting(a.waiting, b.waiting));

const kinChatInboxFamily = Atom.family((source: Atom.Atom<InboxResult>) =>
  Atom.family((key: string) => {
    const sep = key.indexOf("\0");
    const orgId = key.slice(0, sep);
    const rawChatId = key.slice(sep + 1);
    const chatId = rawChatId === "" ? null : (rawChatId as KinChatId);
    return Atom.make((get) => chatInboxOf(get(source), chatId, orgId)).pipe(
      Atom.withEquality(sameChatInbox),
    );
  }),
);

/** One chat's slice of the inbox stream, blind to other chats' summaries and waiting items. */
export const kinChatInbox = (
  source: Atom.Atom<InboxResult>,
  chatId: KinChatId | null,
  orgId: string,
): Atom.Atom<KinChatInboxSlice> => kinChatInboxFamily(source)(`${orgId}\0${chatId ?? ""}`);

const NO_WORKING_CHATS: ReadonlyArray<KinChatId> = [];

const workingChatsOf = (result: InboxResult): ReadonlyArray<KinChatId> =>
  result === null || !AsyncResult.isSuccess(result)
    ? NO_WORKING_CHATS
    : (result.value.value.chats ?? [])
        .flatMap((chat) => (chat.working === true ? [chat.chatId] : []))
        .sort();

const sameIds = (a: ReadonlyArray<KinChatId>, b: ReadonlyArray<KinChatId>): boolean =>
  a === b || (a.length === b.length && a.every((id, index) => id === b[index]));

/** The chats with an agent at work, the same list until one starts or stops. */
export const kinInboxWorkingChats = Atom.family((source: Atom.Atom<InboxResult>) =>
  Atom.make((get) => workingChatsOf(get(source))).pipe(Atom.withEquality(sameIds)),
);
