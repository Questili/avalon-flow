import { minuteTick } from "@t3tools/client-runtime/clock";
import { AVALON_PRESENCE_TICK_MS } from "@t3tools/client-runtime/avalon/avalonLive";
import {
  avalonClockOffsetMs,
  avalonNowMs,
  setAvalonDevClockOffset,
} from "@t3tools/client-runtime/avalon/avalonNow";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useEffect, useState, useSyncExternalStore } from "react";

/** `kv clock` keeps its dev server's offset here (whole minutes); a built client never reads it. */
export const AVALON_DEV_CLOCK_KEY = "avalon-dev-clock-offset";
if (import.meta.env.DEV)
  setAvalonDevClockOffset(Number(globalThis.localStorage?.getItem(AVALON_DEV_CLOCK_KEY) ?? 0));

/** Epoch ms floored to the minute, from the shared minute tick (UTC `YYYY-MM-DDTHH:mm`). */
export function useNowMinuteMs(): number {
  const minute = useSyncExternalStore(
    minuteTick.subscribe,
    minuteTick.getSnapshot,
    minuteTick.getSnapshot,
  );
  return Date.parse(`${minute}:00Z`) + avalonClockOffsetMs();
}

/**
 * The presence line's clock: wakes on the 15 s boundary only while `active`, so every reader of
 * one presence changes text on the same tick. Static in between; nothing repaints.
 */
export function useAvalonPresenceNow(active: boolean): number {
  const [now, setNow] = useState(() => avalonNowMs());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer for the presence line's elapsed text
  useEffect(() => {
    if (!active) return;
    let cancel: (() => void) | undefined;
    const schedule = () => {
      const wait = AVALON_PRESENCE_TICK_MS - (Date.now() % AVALON_PRESENCE_TICK_MS);
      cancel = scheduleAvalonBounded({ delayMs: wait, maxRuns: 1 }, () => {
        setNow(avalonNowMs());
        schedule();
      });
    };
    schedule();
    return () => cancel?.();
  }, [active]);
  return now;
}
