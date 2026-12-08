import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect, useState, useSyncExternalStore } from "react";

/** How long a control a page can raise must sit still before a tap on it counts. */
export const KIN_SETTLE_MS = 700;

/**
 * False on the first render and whenever `place` changes, true once it has held for
 * `KIN_SETTLE_MS`, as a browser arms its own permission prompts. `place` names what the control
 * shows and where it sits, so a page that raises it or moves it under a tap gets no tap.
 */
function useKinSettled(place: string): boolean {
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

// One client shows many visuals at once (two in a message, several in a doc), and any of them
// sits above some other visual's host ask: so the freeze and the moves are shared by all of them.
let openAsks = 0;
let visualMoves = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const anyAskOpen = () => openAsks > 0;
const readMoves = () => visualMoves;
// Every new height counts, whatever it is: the rows below moved by the difference.
const moved = (_height: number) => {
  visualMoves += 1;
  emit();
};

/** While any host ask is open, every visual on this client keeps its frame height. */
export function useKinVisualsFrozen(): boolean {
  return useSyncExternalStore(subscribe, anyAskOpen, anyAskOpen);
}

/** A visual's frame took a new height on screen, or appeared or left: rows below it moved. */
export function useKinVisualMoved(height: number): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells every open host ask, outside React, that the page moved
  useEffect(() => {
    moved(height);
    return () => moved(height);
  }, [height]);
}

/**
 * A host ask's tap: open for as long as it is mounted (freezing every visual), and armed only once
 * neither its address, its own frame nor any visual's frame has changed for `KIN_SETTLE_MS`.
 */
export function useKinHostAskArmed(host: string, frameHeight: number): boolean {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts this ask in the shared freeze, released on unmount
  useEffect(() => {
    openAsks += 1;
    emit();
    return () => {
      openAsks -= 1;
      emit();
    };
  }, []);
  const moves = useSyncExternalStore(subscribe, readMoves, readMoves);
  return useKinSettled(`${host}@${frameHeight}@${moves}`);
}
