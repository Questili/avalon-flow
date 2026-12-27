import type { ViewAmountToken } from "@legendapp/list/react-native";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

type FramesToken = Pick<ViewAmountToken, "scrollSize" | "size" | "sizeVisible">;

/** Long enough for a fling's bounce or overscroll to bring the row back without a blank flash. */
export const AVALON_FRAMES_LEAVE_MS = 700;

/** On Android: how long a row stays on screen before its frames load, so a scroll past loads none. */
export const AVALON_FRAMES_SETTLE_MS = 250;
/** Making a WebView holds Android's UI thread, so rows that settle together load one after another. */
export const AVALON_FRAMES_APART_MS = 300;

const waiting: Array<() => void> = [];
let resting = false;

function nextFrames() {
  if (resting) return;
  const load = waiting.shift();
  if (load === undefined) return;
  resting = true;
  scheduleAvalonBounded({ delayMs: AVALON_FRAMES_APART_MS, maxRuns: 1 }, () => {
    resting = false;
    nextFrames();
  });
  load();
}

function takeTurn(load: () => void) {
  waiting.push(load);
  nextFrames();
  return () => {
    const at = waiting.indexOf(load);
    if (at >= 0) waiting.splice(at, 1);
  };
}

/**
 * LegendList reports a row while on screen and once more as it leaves (`sizeVisible` below zero),
 * then never again however far it scrolls. So frames load when the row shows (once it has
 * settled, where `settles`) and unload a moment after that leaving token unless it shows again; an
 * unplaced row or unmeasured list says nothing.
 */
export function avalonFramesInView(setInView: (inView: boolean) => void, settles = false) {
  let inView = false;
  let cancelEnter: (() => void) | null = null;
  let cancelLeave: (() => void) | null = null;
  const stopLeaving = () => {
    cancelLeave?.();
    cancelLeave = null;
  };
  const stopEntering = () => {
    cancelEnter?.();
    cancelEnter = null;
  };
  const show = (next: boolean) => {
    inView = next;
    setInView(next);
  };
  const enter = () => {
    // Its frames are still there, so a row coming back takes no other row's turn.
    if (inView) return;
    if (!settles) {
      show(true);
      return;
    }
    cancelEnter ??= scheduleAvalonBounded({ delayMs: AVALON_FRAMES_SETTLE_MS, maxRuns: 1 }, () => {
      cancelEnter = takeTurn(() => {
        cancelEnter = null;
        show(true);
      });
    });
  };
  return {
    onToken: (token: FramesToken) => {
      if (token.scrollSize <= 0 || token.size <= 0) return;
      if (token.sizeVisible > 0) {
        stopLeaving();
        enter();
        return;
      }
      stopEntering();
      if (!inView || cancelLeave !== null) return;
      cancelLeave = scheduleAvalonBounded({ delayMs: AVALON_FRAMES_LEAVE_MS, maxRuns: 1 }, () => {
        cancelLeave = null;
        show(false);
      });
    },
    dispose: () => {
      stopEntering();
      stopLeaving();
    },
  };
}
