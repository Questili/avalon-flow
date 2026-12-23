import { useLayoutEffect, useRef, useState } from "react";

/** A read can also start from typing or a live update. Only a pull should move the list. */
export function useAvalonListPull(busy: boolean, refresh: () => void) {
  const [pulled, setPulled] = useState(false);
  if (pulled && !busy) setPulled(false);

  const pending = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- block duplicate native refresh events until the list commits its new busy state
  useLayoutEffect(() => {
    pending.current = false;
  });
  return {
    refreshing: pulled && busy,
    onRefresh: () => {
      if (busy || pending.current) return;
      pending.current = true;
      setPulled(true);
      refresh();
    },
  };
}
