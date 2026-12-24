import { makeAvalonPinsHooks } from "@t3tools/client-runtime/avalon/react/avalonPinsHooks";
import { AppState } from "react-native";

import { avalonHookApp } from "./avalonHookApp";

export const { useAvalonPinZones, useAvalonPins, useAvalonPinActions, useAvalonRecordPins } =
  makeAvalonPinsHooks(avalonHookApp);

/** Recomputes day counts when the app returns to the foreground. */
export function subscribeAvalonPinsForeground(update: () => void): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") update();
  });
  return () => subscription.remove();
}
