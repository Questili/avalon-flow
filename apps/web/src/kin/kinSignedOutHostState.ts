import { useAtomValue } from "@effect/atom-react";
import { connectionRoutes, routeHttpBaseUrl } from "@t3tools/client-runtime/connection";
import { kinHostSignedOut, type KinHost } from "@t3tools/client-runtime/kin/kinHost";
import * as Option from "effect/Option";

import { environmentPresentations } from "../state/presentation";
import { kinEndedEnvironmentsAtom } from "./kinPrimaryAccessEnded";

/** The team whose host signed this browser out, while Kin has nothing else to show; else null. */
export function useKinSignedOutHost(host: KinHost) {
  const ended = [...useAtomValue(kinEndedEnvironmentsAtom)];
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  if (!kinHostSignedOut(host, ended)) return null;
  const environmentId = host._tag === "host" ? host.environmentId : ended[0];
  const entry = environmentId === undefined ? undefined : presentations.get(environmentId)?.entry;
  const base = entry === undefined ? null : connectionRoutes(entry).map(routeHttpBaseUrl)[0];
  const address = base !== null && base !== undefined && URL.canParse(base) ? new URL(base) : null;
  const label = entry === undefined ? "" : (Option.getOrNull(entry.profile)?.label ?? "");
  return {
    name: label.trim() || address?.host || "Avalon Flow",
    address: address?.origin ?? null,
  };
}
