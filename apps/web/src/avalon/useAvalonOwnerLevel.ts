import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom, avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonViewerOwnerLevel } from "@t3tools/client-runtime/avalon/avalonJoin";
import { avalonOwnerLevel } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { isHostedStaticApp } from "../hostedPairing";
import { useEnvironmentSessionState } from "../state/session";
import { refreshAvalonAccessMe } from "./avalonClient";
import { avalonOwnerLevelHereAtom, isEnvironmentChatOnly } from "./avalonPlacesAtom";

/** Whether the viewer runs the company here (`avalonOwnerLevelHereAtom`). */
export function useAvalonOwnerLevel(environmentId: EnvironmentId): boolean {
  return useAtomValue(avalonOwnerLevelHereAtom(environmentId));
}

/** As `useAvalonOwnerLevel`, but undefined while a chat-only or hosted session waits for the host to say. */
export function useAvalonOwnerLevelKnown(environmentId: EnvironmentId): boolean | undefined {
  const access = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const session = useEnvironmentSessionState(environmentId).data;
  if (access !== null) return avalonOwnerLevel(access);
  if (isEnvironmentChatOnly(session)) return undefined;
  if (session !== null) return avalonViewerOwnerLevel(null, session);
  return isHostedStaticApp() ? undefined : true;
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
