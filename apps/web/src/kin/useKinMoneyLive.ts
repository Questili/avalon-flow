import type { KinMoneyPart } from "@t3tools/contracts";

import { kinReads } from "./kinClient";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import type { KinWorkTarget } from "./useKinWork";

/** `part` from Money's stream where this viewer reads it (`kinReads.moneyLive`). */
export function useKinMoneyLive<P extends KinMoneyPart>(target: KinWorkTarget, part: P) {
  return kinReads.moneyLive(target, part, useKinOwnerLevel(target.environmentId));
}
