import {
  type AvalonChatId,
  type AvalonChatSummary,
  type AvalonChatTaskRef,
  type AvalonWaitingItem,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";

import type { AvalonChatState, AvalonInboxState } from "./avalonInboxModel.ts";
import type { AvalonHeldDraft } from "./avalonLive.ts";
import type { AvalonSynced } from "./avalonStreams.ts";

type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;
type InboxResult = AsyncResult.AsyncResult<AvalonSynced<AvalonInboxState>, unknown> | null;

/** Who is typing and who has read, live; null until the chat's stream has answered. */
export interface AvalonChatPeers {
  readonly typing: Readonly<Record<string, number>> | undefined;
  readonly seen: Readonly<Record<string, number>> | undefined;
}

/** What one open chat reads from the org-wide inbox, isolated from other chats' updates. */
export interface AvalonChatInboxSlice {
  readonly loaded: boolean;
  readonly summary: AvalonChatSummary | undefined;
  readonly waiting: ReadonlyArray<AvalonWaitingItem> | null;
}

// Typing and other people's reads arrive every few seconds in a busy group; nothing else in the
// feed depends on them, so these keys never wake the message list.
const PEER_KEYS: ReadonlySet<string> = new Set(["typing", "seen"]);

/** Same active drafts in the same order and metadata; streaming `text` deltas stay out of the feed. */
function sameDraftStructure(
  a: ReadonlyArray<AvalonHeldDraft>,
  b: ReadonlyArray<AvalonHeldDraft>,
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
function avalonChatSameApartFromPeers(a: AvalonChatState, b: AvalonChatState): boolean {
  if (a === b) return true;
  const record = (state: AvalonChatState) => state as unknown as Readonly<Record<string, unknown>>;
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
function avalonChatFeedSame(a: ChatResult, b: ChatResult): boolean {
  if (a === b) return true;
  if (a === null || b === null || !AsyncResult.isSuccess(a) || !AsyncResult.isSuccess(b))
    return false;
  return (
    a.waiting === b.waiting &&
    a.value.live === b.value.live &&
    a.value.access === b.value.access &&
    avalonChatSameApartFromPeers(a.value.value, b.value.value)
  );
}

const peersOf = (result: ChatResult): AvalonChatPeers | null =>
  result === null || !AsyncResult.isSuccess(result) || !result.value.live
    ? null
    : { typing: result.value.value.typing, seen: result.value.value.seen };

const samePeers = (a: AvalonChatPeers | null, b: AvalonChatPeers | null) =>
  a === b || (a !== null && b !== null && a.typing === b.typing && a.seen === b.seen);

const draftTextOf = (result: ChatResult, draftId: string): string | null =>
  result === null
    ? null
    : (Option.getOrNull(AsyncResult.value(result))?.value.drafts.find(
        (draft) => draft.draftId === draftId,
      )?.text ?? null);

const sameTask = (a: AvalonChatTaskRef | undefined, b: AvalonChatTaskRef | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.key === b.key &&
    a.title === b.title &&
    a.state === b.state &&
    a.stage === b.stage &&
    a.dueAt === b.dueAt &&
    a.dueAllDay === b.dueAllDay &&
    a.late === b.late &&
    a.closedAt === b.closedAt &&
    a.steps?.done === b.steps?.done &&
    a.steps?.total === b.steps?.total &&
    a.holderName === b.holderName &&
    a.nextStep === b.nextStep);

const taskOf = (result: ChatResult): AvalonChatTaskRef | undefined =>
  result === null ? undefined : Option.getOrNull(AsyncResult.value(result))?.value.task;

/** The task a chat's stream carries, blind to messages, typing, reads, and streaming draft text. */
export const avalonChatTask = Atom.family((source: Atom.Atom<ChatResult>) =>
  Atom.make((get) => taskOf(get(source))).pipe(Atom.withEquality(sameTask)),
);

/**
 * A chat atom split in three: `feed` ignores typing, reads, and streaming draft text so the
 * message list never redraws for them; `peers` tracks typing and reads; `draftText` tracks one
 * draft's live text so only that draft bubble updates on each token delta.
 */
export const avalonChatQuiet = Atom.family((source: Atom.Atom<ChatResult>) => ({
  feed: Atom.make((get) => get(source)).pipe(Atom.withEquality(avalonChatFeedSame)),
  peers: Atom.make((get) => peersOf(get(source))).pipe(Atom.withEquality(samePeers)),
  draftText: Atom.family((draftId: string) =>
    Atom.make((get) => draftTextOf(get(source), draftId)),
  ),
}));

const EMPTY_INBOX_SLICE: AvalonChatInboxSlice = {
  loaded: false,
  summary: undefined,
  waiting: null,
};

const chatInboxOf = (result: InboxResult, chatId: AvalonChatId | null): AvalonChatInboxSlice => {
  if (result === null || !AsyncResult.isSuccess(result)) return EMPTY_INBOX_SLICE;
  const chats = result.value.value.chats ?? [];
  const waiting = result.value.value.waiting;
  return {
    loaded: true,
    summary: chatId === null ? undefined : chats.find((chat) => chat.chatId === chatId),
    waiting:
      waiting === undefined
        ? null
        : chatId === null
          ? []
          : waiting.filter((item) => item.chatId === chatId),
  };
};

const sameWaiting = (
  a: ReadonlyArray<AvalonWaitingItem> | null,
  b: ReadonlyArray<AvalonWaitingItem> | null,
): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.length === b.length &&
    a.every((item, index) => item === b[index]));

const sameChatInbox = (a: AvalonChatInboxSlice, b: AvalonChatInboxSlice): boolean =>
  a === b ||
  (a.loaded === b.loaded && a.summary === b.summary && sameWaiting(a.waiting, b.waiting));

const avalonChatInboxFamily = Atom.family((source: Atom.Atom<InboxResult>) =>
  Atom.family((chatId: AvalonChatId | null) =>
    Atom.make((get) => chatInboxOf(get(source), chatId)).pipe(Atom.withEquality(sameChatInbox)),
  ),
);

/** One chat's slice of the inbox stream, blind to other chats' summaries and waiting items. */
export const avalonChatInbox = (
  source: Atom.Atom<InboxResult>,
  chatId: AvalonChatId | null,
): Atom.Atom<AvalonChatInboxSlice> => avalonChatInboxFamily(source)(chatId);

const NO_WORKING_CHATS: ReadonlyArray<AvalonChatId> = [];

const workingChatsOf = (result: InboxResult): ReadonlyArray<AvalonChatId> =>
  result === null || !AsyncResult.isSuccess(result)
    ? NO_WORKING_CHATS
    : (result.value.value.chats ?? [])
        .flatMap((chat) => (chat.working === true ? [chat.chatId] : []))
        .sort();

const sameIds = (a: ReadonlyArray<AvalonChatId>, b: ReadonlyArray<AvalonChatId>): boolean =>
  a === b || (a.length === b.length && a.every((id, index) => id === b[index]));

/** The chats with an agent at work, the same list until one starts or stops. */
export const avalonInboxWorkingChats = Atom.family((source: Atom.Atom<InboxResult>) =>
  Atom.make((get) => workingChatsOf(get(source))).pipe(Atom.withEquality(sameIds)),
);
