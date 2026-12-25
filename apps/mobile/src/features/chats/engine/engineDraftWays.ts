import { AVALON_READ_COPY, avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AVALON_DRAFT_DISCARD } from "@t3tools/client-runtime/avalon/engine/drafts";
import { msg, type M } from "gt-react-native";

interface Screen {
  readonly isFocused: () => boolean;
  readonly canGoBack: () => boolean;
  readonly goBack: () => void;
}

/**
 * Leaves a draft whose publish or discard has just gone through. False when its reader is already
 * somewhere else: a stack action then would replace or close the screen they went to.
 */
export function engineDraftLeave(screen: Screen, go: () => void): boolean {
  if (!screen.isFocused()) return false;
  go();
  return true;
}

/** Back to wherever the draft was opened from; `instead` when a link opened it with nothing under. */
export const engineDraftBack = (screen: Screen, instead: () => void): boolean =>
  engineDraftLeave(screen, () => (screen.canGoBack() ? screen.goBack() : instead()));

/** What an opened change says while it isn't here to read, and whether reading it again can help. */
export function engineChangeGap(
  m: M,
  state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>,
): { readonly say: string; readonly retry: boolean } {
  switch (state._tag) {
    case "loading":
      return { say: m(AVALON_READ_COPY.loading), retry: false };
    case "failed": {
      const { text, retry } = avalonFailure(
        state.cause,
        m(msg("Couldn't load this change.")),
        undefined,
        m,
      );
      return { say: text, retry };
    }
    case "gone":
      return { say: m(AVALON_DRAFT_DISCARD.gone), retry: false };
    case "refused":
      return {
        say: m(state.device === true ? AVALON_READ_COPY.device : AVALON_READ_COPY.refused),
        retry: false,
      };
  }
}
