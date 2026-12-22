import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom, avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonPlaceReach, type AvalonPlaceReach } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  AVALON_CLIENTS_DEFAULT_FILTER,
  avalonClientsStartFilter,
  avalonSeesClients,
} from "@t3tools/client-runtime/avalon/avalonSeesClients";
import type { AvalonClientsFilter } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_SCOPE_ALL,
  avalonViewerScope,
  type AvalonViewerScope,
} from "@t3tools/client-runtime/avalon/avalonViewerScope";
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

/** What part of the company the viewer sees, for words that must not overclaim. */
export function useAvalonViewerScope(environmentId: EnvironmentId): AvalonViewerScope {
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  return isChatOnlySession() ? avalonViewerScope(me) : AVALON_SCOPE_ALL;
}

const noMeAtom: ReturnType<typeof avalonAccessMeAtom> = Atom.make(null);

/** What the host says of the viewer here; null with no host, and until it answers. */
export function useAvalonAccessMeAt(environmentId: EnvironmentId | null) {
  return useAtomValue(
    environmentId === null ? noMeAtom : avalonAccessMeAtom(connectionAtomRuntime, environmentId),
  );
}

/** Whether a client's name opens its page for this viewer: owner level, Clients on, or a lead. */
export function useAvalonOpensClients(environmentId: EnvironmentId): boolean {
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  return useAvalonPlaceReach(environmentId)?.clients === true || ownerLevel;
}

/** A redirect must distinguish a pending access read from a project-only teammate. */
export function useAvalonSeesClientsKnown(environmentId: EnvironmentId): boolean | null {
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const me = useAvalonAccessMeAt(environmentId);
  return ownerLevel ? true : me === null ? null : avalonSeesClients(me);
}

/** Whether this viewer sees every client and may add a prospect: owner level, or Clients on. */
export function useAvalonSeesClients(environmentId: EnvironmentId): boolean {
  return useAvalonSeesClientsKnown(environmentId) === true;
}

/** Where the clients list starts: a teammate with Clients on, on their own. */
export function useAvalonClientsStart(environmentId: EnvironmentId): AvalonClientsFilter {
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  return isChatOnlySession() ? avalonClientsStartFilter(me) : AVALON_CLIENTS_DEFAULT_FILTER;
}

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
