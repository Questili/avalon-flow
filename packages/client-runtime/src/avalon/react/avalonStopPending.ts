// oxlint-disable effecttsgo/global-timers -- A render clock for a React hook, outside an Effect runtime.

import { useMemo, useSyncExternalStore } from "react";

import { avalonStopsNow, type AvalonStopState } from "../avalonLive.ts";
import { avalonNowMs } from "../avalonNow.ts";

/**
 * Now, for one set of stops: read when made, on subscribe if a pending Stop ran out meanwhile, and
 * by a one-shot timer as each pending Stop runs out. Now is the snapshot so the composer's view
 * changes with it.
 */
export function avalonStopsClock(
  stops: ReadonlyMap<string, AvalonStopState>,
  pressedAt: ReadonlyMap<string, number>,
) {
  let now = avalonNowMs();
  return {
    getSnapshot: () => now,
    subscribe: (listener: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Armed from the time it runs, so a late subscribe never stretches the window.
      const arm = () => {
        const ends = avalonStopsNow(stops, pressedAt, now).ends;
        if (ends === null) return;
        timer = setTimeout(() => {
          now = Math.max(avalonNowMs(), ends);
          arm();
          listener();
        }, ends - avalonNowMs());
      };
      const ends = avalonStopsNow(stops, pressedAt, now).ends;
      if (ends !== null && avalonNowMs() >= ends) {
        now = avalonNowMs();
        listener();
      }
      arm();
      return () => clearTimeout(timer);
    },
  };
}

/** Per wake-up, only the latest Stop press's answer counts: an earlier press's refusal reads as sent. */
export function avalonLatestStop() {
  const latest = new Map<string, Promise<boolean>>();
  return (wakeupId: string, sent: Promise<boolean>) => {
    latest.set(wakeupId, sent);
    return sent.then((ok) => ok || latest.get(wakeupId) !== sent);
  };
}

/** `avalonStopsNow` for the composer, rendered again when each pending Stop runs out. */
export function useAvalonStopsNow(
  stops: ReadonlyMap<string, AvalonStopState>,
  pressedAt: ReadonlyMap<string, number>,
): ReadonlyMap<string, AvalonStopState> {
  const clock = useMemo(() => avalonStopsClock(stops, pressedAt), [stops, pressedAt]);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  return avalonStopsNow(stops, pressedAt, now).stops;
}
