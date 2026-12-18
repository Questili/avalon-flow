export interface ComposerDraftHistoryClearBridge {
  readonly clearComposerDraftHistory: (draftKey: string) => void;
  readonly clearComposerDraftHistoryWhere: (matches: (draftKey: string) => boolean) => void;
  readonly forgetComposerDraftEditorState: (draftKey: string) => void;
}

let activeBridge: ComposerDraftHistoryClearBridge | null = null;

/** Connects the draft store's cleanup hooks once the rich-text composer history module loads. */
export function registerComposerDraftHistoryClearBridge(
  bridge: ComposerDraftHistoryClearBridge,
): void {
  activeBridge = bridge;
}

export function clearComposerDraftHistory(draftKey: string): void {
  activeBridge?.clearComposerDraftHistory(draftKey);
}

export function clearComposerDraftHistoryWhere(matches: (draftKey: string) => boolean): void {
  activeBridge?.clearComposerDraftHistoryWhere(matches);
}

export function forgetComposerDraftEditorState(draftKey: string): void {
  activeBridge?.forgetComposerDraftEditorState(draftKey);
}
