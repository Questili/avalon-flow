import { useState } from "react";
import { Platform, useWindowDimensions } from "react-native";

import { useComposerTextRole } from "../../settings/appearance/useScaledTextRole";
import { useAvalonTextStacks } from "./avalonTextGrows";

// The native editor has no intrinsic height: it grows with its text from one line to four.
// iOS reports at most four lines of content, so a taller cap would never turn scrolling on.
const EDITOR_MIN_HEIGHT = 36;
const EDITOR_MAX_LINES = 4;
const EDITOR_INSET = 6;

/**
 * The sizing props of a chat's text box, for its `ComposerEditor`. At large text it takes fewer
 * lines when `room`, what is left for them, is short.
 */
export function useAvalonEditorSize(room?: number) {
  const [contentHeight, setContentHeight] = useState(0);
  const { lineHeight } = useComposerTextRole();
  const window = useWindowDimensions();
  const stacks = useAvalonTextStacks();
  // Four of the largest lines and the keyboard would leave nothing of the chat.
  const most = Math.max(2, Math.floor((window.height * 0.25) / lineHeight));
  const fits = room === undefined ? most : Math.max(1, Math.floor(room / lineHeight));
  const lines = stacks ? Math.min(EDITOR_MAX_LINES, most, fits) : EDITOR_MAX_LINES;
  const maxContentHeight = lineHeight * lines;
  const height = Math.max(
    EDITOR_MIN_HEIGHT,
    Math.ceil(Math.min(maxContentHeight, contentHeight)) + 2 * EDITOR_INSET,
  );
  return {
    contentInsetVertical: EDITOR_INSET,
    singleLineCentered: contentHeight <= Math.max(EDITOR_MIN_HEIGHT - 2 * EDITOR_INSET, lineHeight),
    scrollEnabled: Platform.OS === "android" || contentHeight >= maxContentHeight,
    onContentSizeChange: (size: { readonly height: number }) => setContentHeight(size.height),
    style: { height },
  };
}
