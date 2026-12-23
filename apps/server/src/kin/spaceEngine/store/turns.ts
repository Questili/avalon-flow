import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** How long one large request may hold the thread that answers everyone, before the others get in. */
const TURN_MS = 5;

/**
 * Runs a long calculation to its end, a little at a time. Each `yield` in it is a place where it can
 * wait: opening a page takes dozens of steps, and each would otherwise stand behind all of this.
 */
export const inTurns = Effect.fnUntraced(function* <A>(steps: Generator<void, A>) {
  const clock = yield* Clock.Clock;
  let since = clock.currentTimeMillisUnsafe();
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    if (clock.currentTimeMillisUnsafe() - since < TURN_MS) continue;
    yield* Effect.yieldNow;
    since = clock.currentTimeMillisUnsafe();
  }
});
