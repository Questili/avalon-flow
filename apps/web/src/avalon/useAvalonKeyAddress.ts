import {
  AVALON_KEY_CLEARED,
  avalonKeyAddress,
  avalonKeyAddressLeft,
} from "@t3tools/client-runtime/avalon/avalonKeyAddress";
import { useMessages } from "gt-react";
import { useRef } from "react";

/** Clears a form's key, and says so, once its address names another server. */
export function useAvalonKeyAddress(first: string, clear: (why: string) => void) {
  const m = useMessages();
  const at = useRef(avalonKeyAddress(first));
  return {
    /** Another service was picked: its form starts empty. */
    reset: () => {
      at.current = avalonKeyAddress();
    },
    /** The address was left, or Connect pressed. False when Connect should stop this once. */
    left: (url: string, hasKey: boolean, connecting = false) => {
      const next = avalonKeyAddressLeft(at.current, url, hasKey);
      if (next.cleared && (hasKey || connecting)) clear(m(AVALON_KEY_CLEARED));
      at.current = connecting ? { ...next, cleared: false } : next;
      return !next.cleared;
    },
  };
}
