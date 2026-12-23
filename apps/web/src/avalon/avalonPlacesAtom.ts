import { avalonOwnerLevelAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { isChatOnlySession } from "./avalonChatOnlySession";

/**
 * Whether the viewer runs the company here: the owner's own session always does; a chat-only
 * session does once the host says its person is the owner or a co-owner.
 */
export const avalonOwnerLevelHereAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      !isChatOnlySession() || get(avalonOwnerLevelAtom(connectionAtomRuntime, environmentId)),
  ),
);
