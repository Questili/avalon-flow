export type EngineImportExitGuard = "none" | "discard" | "importing";

export interface EngineImportGuardInput {
  readonly pastedText: string;
  readonly hasReview: boolean;
  readonly hasBook: boolean;
  readonly hasApplied: boolean;
  readonly isLocked: boolean;
  readonly busy: "checking" | "importing" | "undoing" | null;
}

/** Whether leaving the import screen should confirm discarding unsaved work or warn about an active import. */
export function engineImportExitGuard(input: EngineImportGuardInput): EngineImportExitGuard {
  if (input.busy === "importing") return "importing";
  if (input.hasReview) return "discard";
  if (!input.hasApplied && !input.isLocked && input.pastedText.trim() !== "") {
    return "discard";
  }
  return "none";
}

export function engineImportConfirmChooseAnother(input: {
  readonly hasReview: boolean;
  readonly pastedText?: string;
  readonly onDiscard: () => void;
  readonly confirm: (onConfirm: () => void) => void;
}): void {
  if (!input.hasReview && (input.pastedText?.trim() ?? "") === "") {
    input.onDiscard();
    return;
  }
  input.confirm(input.onDiscard);
}

export function engineImportHandleBeforeRemove(input: {
  readonly guard: EngineImportExitGuard;
  readonly onDispatch: () => void;
  readonly onAlertDiscard: (onConfirmLeave: () => void) => void;
  readonly onAlertImporting: (onConfirmLeave: () => void) => void;
}): void {
  if (input.guard === "none") {
    input.onDispatch();
    return;
  }
  if (input.guard === "importing") {
    input.onAlertImporting(input.onDispatch);
    return;
  }
  input.onAlertDiscard(input.onDispatch);
}
