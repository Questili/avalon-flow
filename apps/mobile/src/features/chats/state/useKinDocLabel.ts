import type { KinDocDetail } from "@t3tools/contracts";

import * as Dialog from "../../../components/ui/Dialog";
import { useKinDocLabelAction } from "./useKinDocs";
import type { KinWorkTarget } from "./useKinWork";

/** Raising a doc's private label runs directly; lowering it asks first, and reports any refusal. */
export function useKinDocLabel(target: KinWorkTarget, doc: KinDocDetail) {
  const { action, problem, dismiss, apply } = useKinDocLabelAction(target, doc);
  return {
    action,
    problem,
    dismiss,
    ask: () => {
      if (action === null) return undefined;
      if (action.sensitive) {
        void apply();
        return undefined;
      }
      return Dialog.confirm({
        title: action.title,
        message: action.detail,
        confirmText: action.label,
        onConfirm: () => void apply(),
      });
    },
  };
}
