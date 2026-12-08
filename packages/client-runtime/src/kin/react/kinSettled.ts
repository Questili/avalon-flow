import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect, useState } from "react";

/** How long a control a page can raise must sit still before a tap on it counts. */
export const KIN_SETTLE_MS = 700;

/**
 * False on the first render and whenever `place` changes, true once it has held for
 * `KIN_SETTLE_MS`, as a browser arms its own permission prompts. `place` names what the control
 * shows and where it sits, so a page that raises it or moves it under a tap gets no tap.
 */
export function useKinSettled(place: string): boolean {
  const [seen, setSeen] = useState(place);
  const [moves, setMoves] = useState(0);
  const [settled, setSettled] = useState(-1);
  if (place !== seen) {
    setSeen(place);
    setMoves(moves + 1);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer is the external clock that arms the control
  useEffect(
    () => scheduleKinBounded({ delayMs: KIN_SETTLE_MS, maxRuns: 1 }, () => setSettled(moves)),
    [moves],
  );
  return place === seen && settled === moves;
}
