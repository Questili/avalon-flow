import { useAtomValue } from "@effect/atom-react";
import { kinAccessAtom, kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinPlaceReach, type KinPlaceReach } from "@t3tools/client-runtime/kin/kinJoin";
import {
  KIN_CLIENTS_DEFAULT_FILTER,
  kinClientsStartFilter,
  kinSeesClients,
} from "@t3tools/client-runtime/kin/kinSeesClients";
import type { KinClientsFilter } from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  KIN_SCOPE_ALL,
  kinViewerScope,
  type KinViewerScope,
} from "@t3tools/client-runtime/kin/kinViewerScope";
import { kinOwnerLevel, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { isChatOnlySession } from "./kinChatOnlySession";
import { refreshKinAccessMe } from "./kinClient";
import { kinOwnerLevelHereAtom } from "./kinPlacesAtom";

/** Whether the viewer runs the company here (`kinOwnerLevelHereAtom`). */
export function useKinOwnerLevel(environmentId: EnvironmentId): boolean {
  return useAtomValue(kinOwnerLevelHereAtom(environmentId));
}

/** As `useKinOwnerLevel`, but undefined while a chat-only session waits for the host to say. */
export function useKinOwnerLevelKnown(environmentId: EnvironmentId): boolean | undefined {
  const access = useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId));
  if (!isChatOnlySession()) return true;
  return access === null ? undefined : kinOwnerLevel(access);
}

/** The places a member reaches here (switched on, or a project they lead); null until known. */
export function useKinPlaceReach(environmentId: EnvironmentId): KinPlaceReach | null {
  return kinPlaceReach(useAtomValue(kinAccessMeAtom(connectionAtomRuntime, environmentId)));
}

/** What part of the company the viewer sees, for words that must not overclaim. */
export function useKinViewerScope(environmentId: EnvironmentId): KinViewerScope {
  const me = useAtomValue(kinAccessMeAtom(connectionAtomRuntime, environmentId));
  return isChatOnlySession() ? kinViewerScope(me) : KIN_SCOPE_ALL;
}

const noMeAtom: ReturnType<typeof kinAccessMeAtom> = Atom.make(null);

/** What the host says of the viewer here; null with no host, and until it answers. */
export function useKinAccessMeAt(environmentId: EnvironmentId | null) {
  return useAtomValue(
    environmentId === null ? noMeAtom : kinAccessMeAtom(connectionAtomRuntime, environmentId),
  );
}

/** Whether a client's name opens its page for this viewer: owner level, Clients on, or a lead. */
export function useKinOpensClients(environmentId: EnvironmentId): boolean {
  const ownerLevel = useKinOwnerLevel(environmentId);
  return useKinPlaceReach(environmentId)?.clients === true || ownerLevel;
}

/** A redirect must distinguish a pending access read from a project-only teammate. */
export function useKinSeesClientsKnown(environmentId: EnvironmentId): boolean | null {
  const ownerLevel = useKinOwnerLevel(environmentId);
  const me = useKinAccessMeAt(environmentId);
  return ownerLevel ? true : me === null ? null : kinSeesClients(me);
}

/** Whether this viewer sees every client and may add a prospect: owner level, or Clients on. */
export function useKinSeesClients(environmentId: EnvironmentId): boolean {
  return useKinSeesClientsKnown(environmentId) === true;
}

/** Where the clients list starts: a teammate with Clients on, on their own. */
export function useKinClientsStart(environmentId: EnvironmentId): KinClientsFilter {
  const me = useAtomValue(kinAccessMeAtom(connectionAtomRuntime, environmentId));
  return isChatOnlySession() ? kinClientsStartFilter(me) : KIN_CLIENTS_DEFAULT_FILTER;
}

/**
 * The host's public address, for a link shown to another device; undefined when it has none or
 * is older. Read again as the link shows: the address follows the host's tunnel.
 */
export function useKinPublicUrl(environmentId: EnvironmentId | null): string | undefined {
  const publicUrl = useAtomValue(
    environmentId === null ? noMeAtom : kinAccessMeAtom(connectionAtomRuntime, environmentId),
  )?.publicUrl;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- nothing announces a tunnel coming up or going down, so a shown link reads the host again.
  useEffect(() => {
    if (environmentId !== null) refreshKinAccessMe(environmentId);
  }, [environmentId]);
  return publicUrl;
}
