import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { withRetryWaits } from "./pushClock.testkit.ts";
import { retryPush } from "./retryPush.ts";

type Answer = { readonly status: number; readonly retryAfter?: Duration.Duration };

/** A gateway that gives `answers` in order, and the recovery path that notes it ran. */
const gateway = (answers: ReadonlyArray<Answer>, wanted?: Effect.Effect<boolean>) => {
  const left = [...answers];
  const tries: Array<number> = [];
  const recovered: Array<number> = [];
  const attempt = Effect.sync(() => {
    const answer = left.shift() ?? { status: 200 };
    tries.push(answer.status);
    return answer;
  });
  const send = retryPush(
    attempt,
    (answer) =>
      Effect.sync(() => {
        recovered.push(answer.status);
        return answer;
      }),
    wanted,
  );
  return { send, tries, recovered };
};

it.effect(
  "a push that met no answer, throttling or the gateway's trouble is tried twice more",
  () =>
    Effect.gen(function* () {
      for (const status of [0, 429, 500, 502, 503, 504]) {
        const { send, tries, recovered } = gateway([{ status }, { status }, { status }]);
        const { result, waits } = yield* withRetryWaits(send, 2);
        assert.deepStrictEqual(result, { status }, `${status}`);
        assert.deepStrictEqual(waits, [1000, 4000], `${status}`);
        assert.deepStrictEqual(tries, [status, status, status], `${status}`);
        assert.deepStrictEqual(recovered, [], `${status}`);
      }
      const { send, tries } = gateway([{ status: 0 }, { status: 200 }]);
      assert.deepStrictEqual(yield* withRetryWaits(send, 1), {
        result: { status: 200 },
        waits: [1000],
      });
      assert.deepStrictEqual(tries, [0, 200]);
    }),
);

it.effect("the gateway's Retry-After is the wait, up to ten seconds", () =>
  Effect.gen(function* () {
    const { send } = gateway([
      { status: 429, retryAfter: Duration.seconds(3) },
      { status: 503, retryAfter: Duration.minutes(5) },
    ]);
    // No request timeout here, so no sleep is left alone.
    assert.deepStrictEqual((yield* withRetryWaits(send, 2, -1)).waits, [3000, 10_000]);
  }),
);

it.effect("a refusal is never tried again; only a first one may renew credentials", () =>
  Effect.gen(function* () {
    // 501 and 505 say the gateway will never do it, so a retry would only repeat them.
    for (const status of [400, 401, 403, 404, 410, 501, 505]) {
      const { send, tries, recovered } = gateway([{ status }]);
      assert.deepStrictEqual(yield* send, { status });
      assert.deepStrictEqual(tries, [status]);
      assert.deepStrictEqual(recovered, [status]);
    }
    const { send, recovered } = gateway([{ status: 503 }, { status: 401 }]);
    assert.deepStrictEqual((yield* withRetryWaits(send, 1)).result, { status: 401 });
    assert.deepStrictEqual(recovered, []);
  }),
);

it.effect("a push no longer wanted after its wait isn't tried again", () =>
  Effect.gen(function* () {
    let asked = 0;
    const wanted = Effect.sync(() => (asked += 1) < 2);
    const { send, tries } = gateway([{ status: 503 }, { status: 503 }, { status: 200 }], wanted);
    const { result, waits } = yield* withRetryWaits(send, 2);
    // Wanted at the first wait, signed out by the second: the last answer stands.
    assert.deepStrictEqual(result, { status: 503 });
    assert.deepStrictEqual(waits, [1000, 4000]);
    assert.deepStrictEqual(tries, [503, 503]);
  }),
);
