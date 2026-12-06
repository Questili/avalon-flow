import { makeKinScheduledClient } from "@t3tools/client-runtime/kin/kinScheduledClient";

import { connectionAtomRuntime } from "../../../connection/runtime";

/** Scheduled's reads and changes on this phone's connection. */
export const kinScheduled = makeKinScheduledClient(connectionAtomRuntime);
