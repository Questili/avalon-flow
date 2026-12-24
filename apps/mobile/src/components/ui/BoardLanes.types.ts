import type { ReactNode } from "react";

export interface BoardLane {
  readonly id: string;
  readonly title: string;
  /** How many it holds and, where there is one, their total: "4 · ₹1,20,000". */
  readonly detail: string;
  readonly accessibilityLabel: string;
  readonly children: ReactNode;
}

export interface BoardLanesProps {
  readonly lanes: ReadonlyArray<BoardLane>;
  /** The lane it opens on; the reader's own scrolling is never moved after that. */
  readonly startAt?: number | undefined;
  readonly accessibilityLabel: string;
}

/** Room each side of a lane, matching a page's own margin. */
export const LANE_MARGIN = 16;
export const LANE_GAP = 12;
/** The next lane peeks in, so it reads as something to swipe to. */
const PEEK = 28;
const LANE_WIDEST = 340;

/** Large text gets one whole lane at a time; otherwise the next one shows its edge. */
export const laneWidth = (window: number, fontScale: number) =>
  Math.min(window - LANE_MARGIN * 2 - (fontScale >= 1.3 ? 0 : PEEK), LANE_WIDEST);
