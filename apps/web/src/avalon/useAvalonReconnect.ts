import {
  createAvalonReconnect,
  makeAvalonReconnectHooks,
} from "@t3tools/client-runtime/avalon/react/avalonReconnectHooks";

import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";

export const { useAvalonReconnect } = makeAvalonReconnectHooks({
  useAtomCommand,
  reconnect: createAvalonReconnect(connectionAtomRuntime),
});
