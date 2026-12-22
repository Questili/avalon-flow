import { avalonOwnerLevelAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { makeAvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { avalonClient } from "./avalonClient";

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

/** The destinations this person has here, for the nav, the palette and the shortcuts. */
export const avalonPlacesAtom = makeAvalonPlaces({
  avalonClient,
  runtime: connectionAtomRuntime,
  ownerLevel: avalonOwnerLevelHereAtom,
});
