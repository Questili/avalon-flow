import { useState } from "react";
import { Platform } from "react-native";

import { useComposerTextRole } from "../../settings/appearance/useScaledTextRole";

// The native editor has no intrinsic height: it grows with its text from one line to four.
// iOS reports at most four lines of content, so a taller cap would never turn scrolling on.
const EDITOR_MIN_HEIGHT = 36;
const EDITOR_MAX_LINES = 4;
const EDITOR_INSET = 6;

/** The sizing props of a chat's text box, for its `ComposerEditor`. */
export function useAvalonEditorSize() {
  const [contentHeight, setContentHeight] = useState(0);
  const { lineHeight } = useComposerTextRole();
  const maxContentHeight = lineHeight * EDITOR_MAX_LINES;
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
