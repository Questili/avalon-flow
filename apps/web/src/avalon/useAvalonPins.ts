import { makeAvalonPinsHooks } from "@t3tools/client-runtime/avalon/react/avalonPinsHooks";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonPinZones, useAvalonPins, useAvalonPinActions, useAvalonRecordPins } =
  makeAvalonPinsHooks(avalonHookApp);

/** Recomputes day counts when this browser tab becomes visible or focused again. */
export function subscribeAvalonPinsForeground(update: () => void): () => void {
  const onVisible = () => {
    if (document.visibilityState === "visible") update();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
  };
}
