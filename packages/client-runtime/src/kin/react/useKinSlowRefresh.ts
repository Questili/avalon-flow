import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect, useState } from "react";

import { KIN_SLOW_LOAD_MS } from "../kinScreenState.ts";

/** Whether a refresh has run so long that the screen should say it shows older data. */
export function useKinSlowRefresh(refreshing: boolean): boolean {
  const [slow, setSlow] = useState(false);
  if (slow && !refreshing) setSlow(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer is the external clock that calls a refresh slow
  useEffect(() => {
    if (!refreshing) return;
    return scheduleKinBounded({ delayMs: KIN_SLOW_LOAD_MS, maxRuns: 1 }, () => setSlow(true));
  }, [refreshing]);
  return refreshing && slow;
}
