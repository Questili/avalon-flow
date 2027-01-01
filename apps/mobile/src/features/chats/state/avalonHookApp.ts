import { useIsFocused } from "@react-navigation/native";
import type { AvalonHookApp } from "@t3tools/client-runtime/avalon/react/avalonHookApp";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { useAppForeground } from "../../../lib/appState";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { sayAvalonProblem } from "../avalonTaps";
import { avalonClient, avalonReads } from "./avalonClient";
import { avalonHostConnected } from "./useAvalonHost";

function useAvalonMobileLiveActive() {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  return focused && foreground;
}

/** This phone's client, registry and runtime, for Avalon's shared data hooks. */
export const avalonHookApp = {
  avalonClient,
  avalonReads,
  registry: appAtomRegistry,
  runtime: connectionAtomRuntime,
  useAtomCommand,
  avalonHostConnected,
  sayProblem: sayAvalonProblem,
  newId: uuidv4,
  useLiveActive: useAvalonMobileLiveActive,
} satisfies AvalonHookApp<never, unknown>;
