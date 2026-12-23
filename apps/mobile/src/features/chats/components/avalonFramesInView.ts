import type { ViewAmountToken } from "@legendapp/list/react-native";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

type FramesToken = Pick<ViewAmountToken, "scrollSize" | "size" | "sizeVisible">;

/** Long enough for a fling's bounce or overscroll to bring the row back without a blank flash. */
export const AVALON_FRAMES_LEAVE_MS = 700;

/**
 * LegendList reports a row while on screen and once more as it leaves (`sizeVisible` below zero),
 * then never again however far it scrolls. So frames load when the row shows and unload a moment
 * after that leaving token unless it shows again; an unplaced row or unmeasured list says nothing.
 */
export function avalonFramesInView(setInView: (inView: boolean) => void) {
  let cancelLeave: (() => void) | null = null;
  const stopLeaving = () => {
    cancelLeave?.();
    cancelLeave = null;
  };
  return {
    onToken: (token: FramesToken) => {
      if (token.scrollSize <= 0 || token.size <= 0) return;
      if (token.sizeVisible > 0) {
        stopLeaving();
        setInView(true);
        return;
      }
      if (cancelLeave !== null) return;
      cancelLeave = scheduleAvalonBounded({ delayMs: AVALON_FRAMES_LEAVE_MS, maxRuns: 1 }, () => {
        cancelLeave = null;
        setInView(false);
      });
    },
    dispose: stopLeaving,
  };
}
