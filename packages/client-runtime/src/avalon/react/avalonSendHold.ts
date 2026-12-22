import { useSyncExternalStore } from "react";

import { deadlineStore } from "../../clock.ts";
import { AVALON_SEND_HOLD_MS } from "../avalonLive.ts";
import { avalonClockOffsetMs, avalonNowMs } from "../avalonNow.ts";

export function useAvalonSendHoldNow(sentAt: number | null): number {
  const ends = sentAt === null ? null : sentAt + AVALON_SEND_HOLD_MS;
  const store = deadlineStore(ends === null ? null : ends - avalonClockOffsetMs());
  const passed = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  // The composer only compares this value to the end of the hold.
  return sentAt === null ? avalonNowMs() : sentAt + (passed ? AVALON_SEND_HOLD_MS : 0);
}
