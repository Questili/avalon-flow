// Two rows, so there is always one to use and a hint of the next.
const LEAST = 80;
const SHARE = 0.2;

/**
 * How tall a list that opens over the composer may stand before it scrolls: a fifth of what the
 * keyboard leaves. The work trail and the queue can both be open, and the box, their own headers
 * and the chat's bar stay on screen.
 */
export const avalonOverlayRoom = (windowHeight: number, keyboardHeight: number) =>
  Math.max(LEAST, (windowHeight - keyboardHeight) * SHARE);
