import type { KinDocDetail } from "@t3tools/contracts";

import { useKinDocLabelAction } from "./useKinDocs";
import type { KinWorkTarget } from "./useKinWork";

/** Raising or lowering a doc's private label from its menu directly, and any refusal. */
export function useKinDocLabel(target: KinWorkTarget, doc: KinDocDetail) {
  const { action, problem, dismiss, apply } = useKinDocLabelAction(target, doc);
  return {
    action,
    problem,
    dismiss,
    ask: () => {
      if (action !== null) void apply();
    },
  };
}
