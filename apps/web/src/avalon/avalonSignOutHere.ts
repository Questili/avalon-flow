import { createAvalonSignOutHereCommand } from "@t3tools/client-runtime/avalon/avalonSignOutHere";

import { connectionAtomRuntime } from "../connection/runtime";

/** This browser's own session on a connected host, ended there before forgetting it. */
export const avalonSignOutHere = createAvalonSignOutHereCommand(connectionAtomRuntime);
