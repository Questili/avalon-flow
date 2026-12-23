import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useEffect, useState } from "react";

/** How long a control a page can raise must sit still before a tap on it counts. */
export const AVALON_SETTLE_MS = 700;

/**
 * False on the first render and whenever `place` changes, true once it has held for
 * `AVALON_SETTLE_MS`, as a browser arms its own permission prompts. `place` names what the control
 * shows and where it sits, so a page that raises it or moves it under a tap gets no tap.
 */
function useAvalonSettled(place: string): boolean {
  const [seen, setSeen] = useState(place);
  const [moves, setMoves] = useState(0);
  const [settled, setSettled] = useState(-1);
  if (place !== seen) {
    setSeen(place);
    setMoves(moves + 1);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer is the external clock that arms the control
  useEffect(
    () => scheduleAvalonBounded({ delayMs: AVALON_SETTLE_MS, maxRuns: 1 }, () => setSettled(moves)),
    [moves],
  );
  return place === seen && settled === moves;
}

// Any visual that takes a new height, appears or leaves may have moved an open host ask; each
// ask then looks at where it sits itself, so only a move of its own row makes it wait again.
let visualMoves = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
// Every new height counts, whatever it is: the rows near it may have moved by the difference.
const moved = (_height: number) => {
  visualMoves += 1;
  for (const listener of listeners) listener();
};

/** A visual's frame took a new height on screen, or appeared or left: rows near it may have moved. */
export function useAvalonVisualMoved(height: number): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells every open host ask, outside React, that a visual moved
  useEffect(() => {
    moved(height);
    return () => moved(height);
  }, [height]);
}

/** Where a row sits on screen now, in pixels from the top; null while it can't be measured. */
export type AvalonRowTop<T> = (row: T) => number | null | Promise<number | null>;

/**
 * A host ask's tap: armed only once its address, its own frame's height and its own row's place on
 * screen have held for `AVALON_SETTLE_MS`. A visual elsewhere that moves without moving this row
 * changes nothing here, and no other visual is held still while the ask is open.
 */
export function useAvalonHostAskArmed<T>(
  host: string,
  frameHeight: number,
  row: { readonly current: T | null },
  top: AvalonRowTop<T>,
): boolean {
  const [at, setAt] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures this row, outside React, whenever any visual moves
  useEffect(() => {
    let live = true;
    let seen = -1;
    const measure = () => {
      const node = row.current;
      if (node === null) return;
      const asked = visualMoves;
      const place = (next: number | null) => {
        // A later move measures again; an answer to an older one could only be stale.
        if (!live || next === null || asked < seen) return;
        seen = asked;
        setAt(Math.round(next));
      };
      const measured = top(node);
      if (measured instanceof Promise) void measured.then(place);
      else place(measured);
    };
    measure();
    const unsubscribe = subscribe(measure);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [row, top]);
  return useAvalonSettled(`${host}@${frameHeight}@${at ?? "unmeasured"}`);
}
