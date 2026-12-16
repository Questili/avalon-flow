import { useAtomValue } from "@effect/atom-react";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";

import { kinPlacesAtom } from "./kinPlacesAtom";
import { useKinOwnerLevel, useKinPlaceReach } from "./useKinOwnerLevel";

/** The destinations this person has, and whether the host has said which places they reach. */
export function useKinDestinations(target: KinScreenTarget) {
  const { destinations } = useAtomValue(kinPlacesAtom(target));
  const ownerLevel = useKinOwnerLevel(target.environmentId);
  const reaches = useKinPlaceReach(target.environmentId);
  return { destinations, known: ownerLevel || reaches !== null };
}
