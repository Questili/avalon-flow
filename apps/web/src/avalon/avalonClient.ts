import { makeAvalonClient } from "@t3tools/client-runtime/avalon/avalonClient";
import { avalonOutboxIdentity } from "@t3tools/client-runtime/avalon/avalonOutbox";
import { makeAvalonScreenReads } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";

/** Avalon's shared reads and commands on this browser's connection. */
const avalon = makeAvalonClient(connectionAtomRuntime, appAtomRegistry, {
  // Lazy: the outbox sends through this client.
  onOrgs: (environmentId, result) =>
    Effect.promise(() =>
      import("./avalonSessionEnd").then((ends) =>
        ends.syncAvalonOutboxIdentity(environmentId, avalonOutboxIdentity(result) ?? null),
      ),
    ),
});

export const avalonClient = avalon.avalonClient;
export const refreshAvalonAgents = avalon.refreshAvalonAgents;
export const refreshAvalonBriefs = avalon.refreshAvalonBriefs;
export const refreshAvalonHost = avalon.refreshAvalonHost;
export const refreshAvalonCacheDays = avalon.refreshAvalonCacheDays;
export const retryAvalonAccess = avalon.retryAccess;
export const refreshAvalonAccessMe = avalon.refreshAccessMe;
export const markAvalonHostKnown = avalon.markAvalonHostKnown;
/** Which atom each data hook reads, and what a change reads again. */
export const avalonReads = makeAvalonScreenReads(avalonClient, appAtomRegistry);
