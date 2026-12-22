import { createAvalonSignOutHereCommand } from "@t3tools/client-runtime/avalon/avalonSignOutHere";

import { connectionAtomRuntime } from "../../../connection/runtime";

/** This phone's own session on a computer, ended there before the phone forgets it. */
export const avalonSignOutHere = createAvalonSignOutHereCommand(connectionAtomRuntime);
