import type { KinChatState } from "@t3tools/client-runtime/kin/kinInboxModel";
import type { KinChatTaskRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import type { KinSynced } from "./kinClient";

type ChatResult = AsyncResult.AsyncResult<KinSynced<KinChatState>, unknown> | null;

const sameExcept = (a: object, b: object, skip: string) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys)
    if (key !== skip && Reflect.get(a, key) !== Reflect.get(b, key)) return false;
  return true;
};

/**
 * The chat as it was when the only change is its task's (a step ticked, the due date moved):
 * the messages stay the same object, so the list under the pinned task doesn't draw again.
 */
export function kinChatTaskApart(kept: ChatResult, next: ChatResult): ChatResult {
  if (kept === next || kept === null || next === null) return next;
  if (!AsyncResult.isSuccess(kept) || !AsyncResult.isSuccess(next)) return next;
  if (kept.waiting !== next.waiting) return next;
  const a = kept.value;
  const b = next.value;
  if (!sameExcept(a, b, "value")) return next;
  if (a.value.task === b.value.task || !sameExcept(a.value, b.value, "task")) return next;
  return kept;
}

/** The task a chat's own stream carries, newest first; undefined until it says. */
export const kinChatStreamTask = (result: ChatResult): KinChatTaskRef | undefined =>
  result !== null && AsyncResult.isSuccess(result) ? result.value.value.task : undefined;

/** `kinChatTaskApart` across renders: the chat to draw messages from. */
export function useKinChatTaskApart(next: ChatResult): ChatResult {
  const [kept, setKept] = useState(next);
  const chosen = kinChatTaskApart(kept, next);
  if (chosen !== kept) setKept(chosen);
  return chosen;
}
