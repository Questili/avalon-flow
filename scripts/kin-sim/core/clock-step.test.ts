import { assert, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { SimClock } from "./clock.ts";

it.effect("steps exactly one paused wait when two items share a deadline", () =>
  Effect.gen(function* () {
    const clockService = yield* Clock.Clock;
    const clock = new SimClock(clockService.currentTimeMillisUnsafe);
    clock.setScale(0);
    const finished: number[] = [];
    const one = yield* Effect.forkChild(
      clock.wait(10).pipe(Effect.tap(() => Effect.sync(() => finished.push(1)))),
    );
    const two = yield* Effect.forkChild(
      clock.wait(10).pipe(Effect.tap(() => Effect.sync(() => finished.push(2)))),
    );
    yield* TestClock.adjust(100);
    assert.deepEqual(finished, []);
    assert.isTrue(clock.step());
    yield* Fiber.join(one);
    assert.deepEqual(finished, [1]);
    assert.isTrue(clock.step());
    yield* Fiber.join(two);
    assert.deepEqual(finished, [1, 2]);
    assert.isFalse(clock.step());
  }),
);
