import { useAtomValue } from "@effect/atom-react";
import { kinAccessAtom, kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinPlaceReach, type KinPlaceReach } from "@t3tools/client-runtime/kin/kinJoin";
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

const noMeAtom: ReturnType<typeof kinAccessMeAtom> = Atom.make(null);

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
