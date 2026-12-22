import type { AvalonDocDetail } from "@t3tools/contracts";

import * as Dialog from "../../../components/ui/Dialog";
import { useAvalonDocLabelAction } from "./useAvalonDocs";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Raising a doc's private label runs directly; lowering it asks first, and reports any refusal. */
export function useAvalonDocLabel(target: AvalonWorkTarget, doc: AvalonDocDetail) {
  const { action, problem, dismiss, apply } = useAvalonDocLabelAction(target, doc);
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
