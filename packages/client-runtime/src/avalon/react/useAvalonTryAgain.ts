import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { useContext, useEffect, useRef, useState } from "react";

import { askAvalonAgain } from "../avalonAccess.ts";

/**
 * Try again on a page that broke while drawing: asks the host again for what it may have broken
 * on, then draws it. The press does nothing to a page the person has left meanwhile.
 */
export function useAvalonTryAgain(redraw: () => void) {
  const registry = useContext(RegistryContext);
  const [asking, setAsking] = useState(false);
  const shown = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host can answer after the page is gone
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const tryAgain = () => {
    if (asking) return;
    setAsking(true);
    void Effect.runPromise(askAvalonAgain(registry)).then(() => {
      setAsking(false);
      if (shown.current) redraw();
    });
  };
  return { asking, tryAgain };
}
