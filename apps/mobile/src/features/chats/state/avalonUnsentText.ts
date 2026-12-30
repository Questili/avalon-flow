import type { AvalonPendingRef } from "@t3tools/client-runtime/avalon/avalonPendingRef";
import {
  avalonRestorePlan,
  type AvalonComposerDraftState,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import type { AvalonReplyTarget } from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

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

const PASTE_WAIT_MS = 10_000;
const PASTE_CHECK_MS = 100;

/** The pastes on their way into one chat's box, which its Send waits for. */
export function makeAvalonPastes() {
  // iOS counts the pictures it is reading before it has them; one it can't read never comes.
  let reading = 0;
  let unread = 0;
  let attaching = 0;
  let lost = 0;
  return {
    reading: (delta: number) => {
      reading = Math.max(0, reading + delta);
      unread += Math.max(0, delta);
      if (reading > 0) return;
      if (unread > 0) lost += 1;
      unread = 0;
    },
    attach: async (count: number, attached: Promise<boolean>) => {
      unread = Math.max(0, unread - count);
      attaching += 1;
      if (!(await attached.catch(() => false))) lost += 1;
      attaching = Math.max(0, attaching - 1);
    },
    /**
     * Whether everything pasted is in the draft. False once one is lost, or none came in time:
     * that one is no longer waited for, so the next Send goes without it.
     */
    arrived: async (flush: () => Promise<boolean>, onWait: () => void): Promise<boolean> => {
      const before = lost;
      for (let waited = 0; waited <= PASTE_WAIT_MS; waited += PASTE_CHECK_MS) {
        if (reading + attaching === 0 && lost === before && (await flush())) {
          // Reading the field takes a moment, in which another paste may have begun.
          if (reading + attaching === 0) return lost === before;
        }
        if (lost !== before) return false;
        if (waited === 0) onWait();
        await new Promise<void>((next) => {
          scheduleAvalonBounded({ delayMs: PASTE_CHECK_MS, maxRuns: 1 }, () => next());
        });
      }
      reading = unread = attaching = 0;
      return false;
    },
  };
}
