import type { AvalonHookApp } from "@t3tools/client-runtime/avalon/react/avalonHookApp";

import { randomUUID } from "../lib/utils";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient, avalonReads } from "./avalonClient";
import { useAvalonPageVisible } from "./AvalonSinceLookedLine";
import { toastAvalonProblem } from "./avalonUndoToast";
import { avalonHostConnected } from "./useAvalonHost";

/** This browser's client, registry and runtime, for Avalon's shared data hooks. */
export const avalonHookApp = {
  avalonClient,
  avalonReads,
  registry: appAtomRegistry,
  runtime: connectionAtomRuntime,
  useAtomCommand,
  avalonHostConnected,
  sayProblem: toastAvalonProblem,
  newId: randomUUID,
  useLiveActive: useAvalonPageVisible,
} satisfies AvalonHookApp<never, unknown>;
