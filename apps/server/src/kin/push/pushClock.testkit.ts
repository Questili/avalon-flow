import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

/** A push request's own timeout, which a transport's backoff wait is told apart from. */
export const PUSH_REQUEST_TIMEOUT_MS = 10_000;

/**
 * The test clock, saying each sleep asked of it on a queue first, so a test runs `effect`, lets
 * each of its `retries` waits pass as it starts, and gets the waits back in order. Sleeps of
 * `ignoredMs` (a request's own timeout) are left alone.
 */
export const withRetryWaits = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  retries: number,
  ignoredMs = PUSH_REQUEST_TIMEOUT_MS,
) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const asked = yield* Queue.unbounded<number>();
    const watched: Clock.Clock = {
      ...clock,
      sleep: (duration) =>
        Queue.offer(asked, Duration.toMillis(duration)).pipe(Effect.andThen(clock.sleep(duration))),
    };
    const fiber = yield* Effect.forkChild(Effect.provideService(effect, Clock.Clock, watched));
    const waits: Array<number> = [];
    const nextWait: Effect.Effect<number> = Queue.take(asked).pipe(
      Effect.filterOrElse(
        (wait) => wait !== ignoredMs,
        () => nextWait,
      ),
    );
    for (let retry = 0; retry < retries; retry++) {
      const wait = yield* nextWait;
      waits.push(wait);
      yield* TestClock.adjust(wait);
    }
    return { result: yield* Fiber.join(fiber), waits };
  });
