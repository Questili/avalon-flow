import { useAtomValue } from "@effect/atom-react";
import { connectionRoutes, routeHttpBaseUrl } from "@t3tools/client-runtime/connection";
import { avalonHostSignedOut, type AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import * as Option from "effect/Option";

import { environmentPresentations } from "../state/presentation";
import { avalonEndedEnvironmentsAtom } from "./avalonPrimaryAccessEnded";

/** The team whose host signed this browser out, while Avalon has nothing else to show; else null. */
export function useAvalonSignedOutHost(host: AvalonHost) {
  const ended = [...useAtomValue(avalonEndedEnvironmentsAtom)];
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  if (!avalonHostSignedOut(host, ended)) return null;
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
