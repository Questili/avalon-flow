/** How long a card's buttons stand before a press on them counts: a slow double press takes up to half a second. */
const AVALON_PRESS_SETTLE_MS = 500;

/** When a card someone pressed last changed or left: the cards beside it slide under the finger then. */
let slid = Number.NEGATIVE_INFINITY;

/**
 * Keeps a second press from a button the person hasn't had time to see: one guard over each row of
 * card buttons. A refusal starts the wait again, so a run of fast presses ends first. `stands` asks
 * as a finger comes down, when it may still be a scroll. Times are `performance.now()`'s.
 */
export function createAvalonPressGuard() {
  let row: string | null = null;
  let since = Number.NEGATIVE_INFINITY;
  let pressed = false;
  const change = (next: string | null, at: number) => {
    if (next === row) return;
    row = next;
    since = at;
    if (pressed) slid = at;
    pressed = false;
  };
  const stands = (began: number): boolean => {
    if (!(began - Math.max(since, slid) < AVALON_PRESS_SETTLE_MS)) return true;
    since = Math.max(since, began);
    return false;
  };
  return {
    shows: (next: string, at: number) => change(next, at),
    leaves: (at: number) => change(null, at),
    stands,
    takes: (began: number): boolean => {
      if (!stands(began)) return false;
      pressed = true;
      return true;
    },
  };
}
