import type { AvalonPendingRef } from "@t3tools/client-runtime/avalon/avalonPendingRef";
import {
  avalonRestorePlan,
  type AvalonComposerDraftState,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import type { AvalonReplyTarget } from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";

export { avalonRestorePlan, type AvalonComposerDraftState };

/** Put the unsent words back in front of the current draft, without trimming either. */
export const avalonRestoredDraft = (body: string, typed: string) =>
  typed.length === 0 ? body : `${body}\n\n${typed}`;

/** Structured context carried back into the composer by Edit or Undo. */
export interface AvalonRestorableContext {
  readonly replyTarget: AvalonReplyTarget | null;
  readonly pendingRef: AvalonPendingRef | null;
}

export interface AvalonRestorableDraft extends AvalonRestorableContext {
  readonly body: string;
}

/** What the last send took from the chat's box, when, and the field's text still holding it. */
export interface AvalonSentWords {
  readonly text: string;
  /** The Send tap; the watch ends `AVALON_SENT_CLEAR_MS` after it, however often it trims. */
  readonly at: number;
  /** What the field last reported with the sent words still in it. */
  readonly seen: string;
}

/** How soon after a send Android's field still reports the words whose clearing it dropped. */
export const AVALON_SENT_CLEAR_MS = 500;

/** The words a send just took from the box, stamped now. */
export const avalonSentWords = (text: string): AvalonSentWords => ({
  text,
  at: performance.now(),
  seen: text,
});

/**
 * One change in the box after a send: what it keeps, and what to watch for next. Only Android's
 * field drops a clearing, and only just after the send: a change that extends what the field last
 * reported with the sent words in it is that, and loses the sent words. Anything else, later, or
 * on iOS, is typing anew (a paste or suggested word that starts like the sent words included).
 */
export function avalonUnsentChange(
  text: string,
  sent: AvalonSentWords | null,
  android: boolean,
  now = performance.now(),
): { readonly text: string; readonly sent: AvalonSentWords | null } {
  const dropped =
    android &&
    sent !== null &&
    now - sent.at < AVALON_SENT_CLEAR_MS &&
    text.length > sent.seen.length &&
    text.startsWith(sent.seen);
  if (!dropped) return { text, sent: null };
  // The field may drop this trimmed value as well, so its next report is watched in turn.
  return { text: text.slice(sent.text.length), sent: { ...sent, seen: text } };
}
