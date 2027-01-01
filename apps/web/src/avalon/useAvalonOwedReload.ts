import { useEffect, useState } from "react";

import { isReloadOwed, takeOwedReload } from "../lib/chunkReloadGuard.avalon";
import { avalonBusySince } from "./AvalonUpdatedLine";

/**
 * True while a page whose code didn't arrive earlier, such as during a short drop with the pointer
 * on its link, is being loaded again. False once it has to say that it couldn't open.
 */
export function useAvalonOwedReload(error: unknown): boolean {
  const [opening, setOpening] = useState(() => isReloadOwed(error));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the network whether the app is there, and reloads the document
  useEffect(() => {
    if (!opening) return;
    let shown = true;
    const wentOn = avalonBusySince();
    void takeOwedReload(error, () => shown && !wentOn()).then((reloads) => {
      if (shown && !reloads) setOpening(false);
    });
    return () => {
      shown = false;
    };
  }, [error, opening]);
  return opening;
}
