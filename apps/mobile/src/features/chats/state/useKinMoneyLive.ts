import { useAtomValue } from "@effect/atom-react";
import { kinOwnerLevelAtom } from "@t3tools/client-runtime/kin/kinAccess";
import type { KinMoneyPart } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { kinReads } from "./kinClient";
import type { KinWorkTarget } from "./useKinWork";

/** `part` from Money's stream where this viewer reads it (`kinReads.moneyLive`). */
export function useKinMoneyLive<P extends KinMoneyPart>(target: KinWorkTarget, part: P) {
  const ownerLevel = useAtomValue(kinOwnerLevelAtom(connectionAtomRuntime, target.environmentId));
  return kinReads.moneyLive(target, part, ownerLevel);
}
