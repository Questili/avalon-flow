import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom, avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonPlaceReach, type AvalonPlaceReach } from "@t3tools/client-runtime/avalon/avalonJoin";
import { avalonOwnerLevel, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { refreshAvalonAccessMe } from "./avalonClient";
import { avalonOwnerLevelHereAtom } from "./avalonPlacesAtom";

/** Whether the viewer runs the company here (`avalonOwnerLevelHereAtom`). */
export function useAvalonOwnerLevel(environmentId: EnvironmentId): boolean {
  return useAtomValue(avalonOwnerLevelHereAtom(environmentId));
}

/** As `useAvalonOwnerLevel`, but undefined while a chat-only session waits for the host to say. */
export function useAvalonOwnerLevelKnown(environmentId: EnvironmentId): boolean | undefined {
  const access = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  if (!isChatOnlySession()) return true;
  return access === null ? undefined : avalonOwnerLevel(access);
}

/** The places a member reaches here (switched on, or a project they lead); null until known. */
export function useAvalonPlaceReach(environmentId: EnvironmentId): AvalonPlaceReach | null {
  return avalonPlaceReach(useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId)));
}

const noMeAtom: ReturnType<typeof avalonAccessMeAtom> = Atom.make(null);

/**
 * The host's public address, for a link shown to another device; undefined when it has none or
 * is older. Read again as the link shows: the address follows the host's tunnel.
 */
export function useAvalonPublicUrl(environmentId: EnvironmentId | null): string | undefined {
  const publicUrl = useAtomValue(
    environmentId === null ? noMeAtom : avalonAccessMeAtom(connectionAtomRuntime, environmentId),
  )?.publicUrl;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- nothing announces a tunnel coming up or going down, so a shown link reads the host again.
  useEffect(() => {
    if (environmentId !== null) refreshAvalonAccessMe(environmentId);
  }, [environmentId]);
  return publicUrl;
}
