import type { AvalonChatState } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import type { AvalonChatTaskRef } from "@t3tools/contracts/avalonChat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import type { AvalonSynced } from "./avalonClient";

type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;

const sameExcept = (a: object, b: object, ...skip: ReadonlyArray<string>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys)
    if (!skip.includes(key) && Reflect.get(a, key) !== Reflect.get(b, key)) return false;
  return true;
};

/**
 * The chat as it was when the only change is its task's (a step ticked, the due date moved):
 * the messages stay the same object, so the list under the pinned task doesn't draw again.
 */
export function avalonChatTaskApart(kept: ChatResult, next: ChatResult): ChatResult {
  if (kept === next || kept === null || next === null) return next;
  if (!AsyncResult.isSuccess(kept) || !AsyncResult.isSuccess(next)) return next;
  if (kept.waiting !== next.waiting) return next;
  const a = kept.value;
  const b = next.value;
  // Each event saves the chat again; an earlier saved time only matters offline, with no events.
  if (!sameExcept(a, b, "value", "savedAt")) return next;
  if (a.value.task === b.value.task || !sameExcept(a.value, b.value, "task")) return next;
  return kept;
}

/** The task a chat's own stream carries, newest first; undefined until it says. */
export const avalonChatStreamTask = (result: ChatResult): AvalonChatTaskRef | undefined =>
  result !== null && AsyncResult.isSuccess(result) ? result.value.value.task : undefined;

/** `avalonChatTaskApart` across renders: the chat to draw messages from. */
export function useAvalonChatTaskApart(next: ChatResult): ChatResult {
  const [kept, setKept] = useState(next);
  const chosen = avalonChatTaskApart(kept, next);
  if (chosen !== kept) setKept(chosen);
  return chosen;
}
