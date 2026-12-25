import { useLayoutEffect, useRef, useState } from "react";

/**
 * A read can also start from typing or a live update. Only a pull should move the list, which it
 * holds down until what it asked for is there: `busy` says so, or the promise `refresh` returns.
 */
export function useAvalonListPull(busy: boolean, refresh: () => void | Promise<unknown>) {
  const [pulled, setPulled] = useState(false);
  const [reading, setReading] = useState(false);
  const waits = busy || reading;
  if (pulled && !waits) setPulled(false);

  const pending = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- block duplicate native refresh events until the list commits its new busy state
  useLayoutEffect(() => {
    pending.current = false;
  });
  return {
    refreshing: pulled && waits,
    onRefresh: () => {
      if (waits || pending.current) return;
      pending.current = true;
      setPulled(true);
      // What failed is the list's own to say; the pull only has to let go of it.
      const lost = (problem: unknown) =>
        console.warn("[avalon] a list pulled to refresh wasn't read", problem);
      try {
        const read = refresh();
        if (read === undefined) return;
        setReading(true);
        void read.catch(lost).finally(() => setReading(false));
      } catch (problem) {
        lost(problem);
      }
    },
  };
}
