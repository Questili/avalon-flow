import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect, useState } from "react";

export function useDebouncedValue<A>(value: A, delayMs: number): A {
  const [debounced, setDebounced] = useState(value);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounce timer that publishes the value after delayMs
  useEffect(() => {
    const clampedDelayMs = Number.isFinite(delayMs)
      ? Math.min(2_147_483_647, Math.max(0, Math.trunc(delayMs)))
      : 0;
    return scheduleKinBounded({ delayMs: clampedDelayMs, maxRuns: 1 }, () => {
      setDebounced(value);
    });
  }, [delayMs, value]);

  return debounced;
}
