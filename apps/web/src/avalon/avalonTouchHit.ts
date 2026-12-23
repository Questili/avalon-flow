/**
 * A small control's touch hit area: at least 44×44 px around its centre on a coarse pointer, with
 * no change to how it looks or lays out. The control must not clip its own overflow.
 */
export const AVALON_TOUCH_HIT =
  "relative pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-1/2";
