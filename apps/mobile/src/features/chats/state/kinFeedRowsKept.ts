import { kinChatFeedRows } from "@t3tools/client-runtime/kin/kinChatScreen";
import type { KinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import { useState } from "react";

type FeedInput = Parameters<typeof kinChatFeedRows>[0];
type Feed = ReturnType<typeof kinChatFeedRows>;

const sameEntries = <K, V>(
  a: ReadonlyMap<K, V> | ReadonlySet<K> | undefined,
  b: ReadonlyMap<K, V> | ReadonlySet<K> | undefined,
) => {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.size !== b.size) return false;
  for (const [key, value] of a.entries())
    if (!b.has(key) || (b instanceof Map && b.get(key) !== value)) return false;
  return true;
};

const sameViewer = (a: KinFeedViewer, b: KinFeedViewer) =>
  a === b ||
  (a.personId === b.personId &&
    a.firstName === b.firstName &&
    sameEntries(a.agentNames, b.agentNames) &&
    sameEntries(a.retiredAgents, b.retiredAgents) &&
    sameEntries(a.memberNames, b.memberNames));

export function kinSameFeedInput(a: FeedInput, b: FeedInput): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const x: unknown = Reflect.get(a, key);
    const y: unknown = Reflect.get(b, key);
    if (x === y) continue;
    if (key === "viewer" && sameViewer(a.viewer, b.viewer)) continue;
    if (x instanceof Date && y instanceof Date && x.getTime() === y.getTime()) continue;
    return false;
  }
  return true;
}

/**
 * `kinChatFeedRows`, kept while nothing it reads has changed. The compiler can't hold it across
 * the feed's hooks, and new rows redraw every message on screen; the chat's other news (its task,
 * its pins, the inbox) would otherwise redraw them all.
 */
export function useKinFeedRowsKept(input: FeedInput): Feed {
  const [kept, setKept] = useState<{ readonly input: FeedInput; readonly feed: Feed } | null>(null);
  if (kept !== null && kinSameFeedInput(kept.input, input)) return kept.feed;
  const feed = kinChatFeedRows(input);
  setKept({ input, feed });
  return feed;
}
