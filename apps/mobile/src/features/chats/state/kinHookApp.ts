import { useIsFocused } from "@react-navigation/native";
import type { KinHookApp } from "@t3tools/client-runtime/kin/react/kinHookApp";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { useAppForeground } from "../../../lib/appState";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient, kinReads } from "./kinClient";
import { kinHostConnected } from "./useKinHost";

function useKinMobileLiveActive() {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  return focused && foreground;
}

/** This phone's client, registry and runtime, for Kin's shared data hooks. */
export const kinHookApp = {
  kinClient,
  kinReads,
  registry: appAtomRegistry,
  runtime: connectionAtomRuntime,
  useAtomCommand,
  kinHostConnected,
  newId: uuidv4,
  useLiveActive: useKinMobileLiveActive,
} satisfies KinHookApp<never, unknown>;
