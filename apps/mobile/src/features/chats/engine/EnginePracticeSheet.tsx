import type { ReactNode } from "react";
import { Platform } from "react-native";

import { PaneSheet } from "../../../components/ui/PaneSheet";
import { AvalonSheetGround, useAvalonSheetCover } from "../../../lib/avalonSheetCover";

/** Holds a draft's practice form over the page it changes. The form draws its own bar. */
export function EnginePracticeSheet(props: {
  /** A save is on its way: the sheet can't be swiped away from it. */
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  useAvalonSheetCover(true);
  return (
    <PaneSheet
      isOpen
      detents={[Platform.OS === "ios" ? 1 : 0.95]}
      prefersHorizontalBars
      preventNativeDismiss={props.busy}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      <AvalonSheetGround>{props.children}</AvalonSheetGround>
    </PaneSheet>
  );
}
