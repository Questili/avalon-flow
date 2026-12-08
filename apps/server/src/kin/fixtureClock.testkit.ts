import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

// Start services at the fixture date so recurring work does not replay from 1970.
export const withFixtureClock =
  (time: number) =>
  <A, E, R>(layer: Layer.Layer<A, E, R>) =>
    Layer.unwrap(TestClock.setTime(time).pipe(Effect.as(layer)));

/**
 * For a live test (real git, real sleeps): wall time starts at the fixture date and runs on from
 * there, so dated fixtures don't age with the calendar. Sleeps and monotonic time stay real.
 */
export const shiftedClock = (start: number) =>
  Effect.map(Effect.clockWith(Effect.succeed), (real): Clock.Clock => {
    const offset = BigInt(start - real.currentTimeMillisUnsafe());
    const millis = () => real.currentTimeMillisUnsafe() + Number(offset);
    const nanos = () => real.currentTimeNanosUnsafe() + offset * 1_000_000n;
    return {
      currentTimeMillisUnsafe: millis,
      currentTimeMillis: Effect.sync(millis),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: real.monotonicTimeNanos,
      sleep: (duration) => real.sleep(duration),
    };
  });
