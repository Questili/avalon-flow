import { Atom, AsyncResult } from "effect/reactivity";

import type { KinChatState } from "./kinInboxModel.ts";
import type { KinSynced } from "./kinStreams.ts";

type ChatResult = AsyncResult.AsyncResult<KinSynced<KinChatState>, unknown> | null;

/** Who is typing and who has read, live; null until the chat's stream has answered. */
export interface KinChatPeers {
  readonly typing: Readonly<Record<string, number>> | undefined;
  readonly seen: Readonly<Record<string, number>> | undefined;
}

// Typing and other people's reads arrive every few seconds in a busy group; nothing else in the
// feed depends on them, so these keys never wake the message list.
const PEER_KEYS: ReadonlySet<string> = new Set(["typing", "seen"]);

/** The same chat state apart from who is typing and who has read. */
function kinChatSameApartFromPeers(a: KinChatState, b: KinChatState): boolean {
  if (a === b) return true;
  const record = (state: KinChatState) => state as unknown as Readonly<Record<string, unknown>>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (PEER_KEYS.has(key)) continue;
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

/**
 * A chat atom split in two: `feed` changes with everything but typing and reads, so the message
 * list never redraws for them, and `peers` changes only with those. Both read the one stream.
 */
export const kinChatQuiet = Atom.family((source: Atom.Atom<ChatResult>) => ({
  feed: Atom.make((get) => get(source)).pipe(Atom.withEquality(kinChatFeedSame)),
  peers: Atom.make((get) => peersOf(get(source))).pipe(Atom.withEquality(samePeers)),
}));
