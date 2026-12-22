import { avalonChatFeedRows } from "@t3tools/client-runtime/avalon/avalonChatScreen";
import type { AvalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { useState } from "react";

type FeedInput = Parameters<typeof avalonChatFeedRows>[0];
type Feed = ReturnType<typeof avalonChatFeedRows>;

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

const sameViewer = (a: AvalonFeedViewer, b: AvalonFeedViewer) =>
  a === b ||
  (a.personId === b.personId &&
    a.firstName === b.firstName &&
    sameEntries(a.agentNames, b.agentNames) &&
    sameEntries(a.retiredAgents, b.retiredAgents) &&
    sameEntries(a.memberNames, b.memberNames));

export function avalonSameFeedInput(a: FeedInput, b: FeedInput): boolean {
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
 * `avalonChatFeedRows`, kept while nothing it reads has changed. The compiler can't hold it across
 * the feed's hooks, and new rows redraw every message on screen; the chat's other news (its task,
 * its pins, the inbox) would otherwise redraw them all.
 */
export function useAvalonFeedRowsKept(input: FeedInput): Feed {
  const [kept, setKept] = useState<{ readonly input: FeedInput; readonly feed: Feed } | null>(null);
  if (kept !== null && avalonSameFeedInput(kept.input, input)) return kept.feed;
  const feed = avalonChatFeedRows(input);
  setKept({ input, feed });
  return feed;
}
