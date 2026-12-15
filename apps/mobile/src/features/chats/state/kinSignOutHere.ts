import { createKinSignOutHereCommand } from "@t3tools/client-runtime/kin/kinSignOutHere";

import { connectionAtomRuntime } from "../../../connection/runtime";

/** This phone's own session on a computer, ended there before the phone forgets it. */
export const kinSignOutHere = createKinSignOutHereCommand(connectionAtomRuntime);
