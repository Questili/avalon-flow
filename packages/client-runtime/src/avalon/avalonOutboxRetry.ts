import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

const AVALON_RETRY_BASE_MS = 5_000;
const AVALON_RETRY_MAX_MS = 60_000;

/**
 * Retries sends that failed while the host still reads as connected: 5 s, doubling, capped at a
 * minute. Only a failed retry grows the wait, so queuing more sends doesn't. A new connected
 * session sends at once and starts over at 5 s; nothing is scheduled in the background.
 */
export function createAvalonOutboxRetry(options: {
  /**
   * Delivers what's waiting; resolves true while a connected environment still has sends left.
   * `fresh`: a new session or the app's return, where sends that stopped trying get another go.
   */
  readonly deliver: (fresh: boolean) => Promise<boolean>;
  readonly isForeground: () => boolean;
}) {
  let delay = AVALON_RETRY_BASE_MS;
  let timer: (() => void) | null = null;
  let sessions: ReadonlySet<string> = new Set();

  const cancel = () => {
    if (timer === null) return;
    timer();
    timer = null;
  };

  const attempt = async (retrying: boolean, fresh = false): Promise<void> => {
    cancel();
    const stillWaiting = await options.deliver(fresh);
    if (!stillWaiting) {
      delay = AVALON_RETRY_BASE_MS;
      return;
    }
    if (retrying) delay = Math.min(delay * 2, AVALON_RETRY_MAX_MS);
    if (timer !== null || !options.isForeground()) return;
    timer = scheduleAvalonBounded({ delayMs: delay, maxRuns: 1 }, () => {
      timer = null;
      void attempt(true);
    });
  };

  const restart = () => {
    delay = AVALON_RETRY_BASE_MS;
    return attempt(false, true);
  };

  return {
    /** Sends now, then retries with the current wait if anything is left. */
    run: () => attempt(false),
    /** A newly connected session or available identity restarts delivery immediately. */
    sessionsChanged: (next: ReadonlySet<string>): Promise<void> => {
      const fresh = [...next].some((key) => !sessions.has(key));
      sessions = next;
      return fresh ? restart() : Promise.resolve();
    },
    /** The app came back to the foreground. */
    resume: restart,
    /** The app left the foreground. `resume` when it returns. */
    pause: cancel,
  };
}
