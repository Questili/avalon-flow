import { useAtomValue } from "@effect/atom-react";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";

import { avalonPlacesAtom } from "./avalonPlacesAtom";
import { useAvalonOwnerLevel, useAvalonPlaceReach } from "./useAvalonOwnerLevel";

/** The destinations this person has, and whether the host has said which places they reach. */
export function useAvalonDestinations(target: AvalonScreenTarget) {
  const { destinations } = useAtomValue(avalonPlacesAtom(target));
  const ownerLevel = useAvalonOwnerLevel(target.environmentId);
  const reaches = useAvalonPlaceReach(target.environmentId);
  return { destinations, known: ownerLevel || reaches !== null };
}
