import { makeAvalonScheduledClient } from "@t3tools/client-runtime/avalon/avalonScheduledClient";

import { connectionAtomRuntime } from "../../../connection/runtime";

/** Scheduled's reads and changes on this phone's connection. */
export const avalonScheduled = makeAvalonScheduledClient(connectionAtomRuntime);
