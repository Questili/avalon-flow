/** How long the app may take to open before it says it is slow. */
const LINE_AFTER_MS = 4_000;
/** A wait that starts this soon after the page did is still the same opening. */
const SAME_OPENING_MS = 30_000;

/**
 * How long until an opening screen that shows now says it is slow. The page's own splash and each
 * screen after it count from one start, so the line, once said, stays.
 */
export const avalonOpeningLineIn = (sincePageStartMs: number) =>
  sincePageStartMs < SAME_OPENING_MS
    ? Math.max(0, Math.ceil(LINE_AFTER_MS - sincePageStartMs))
    : LINE_AFTER_MS;
