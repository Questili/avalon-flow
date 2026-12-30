import { assert, describe, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ActionGateway from "./ActionGateway.ts";

const hashOf = ActionGateway.payloadHashOf;

describe("payloadHashOf", () => {
  it.effect("canonical hashing keeps what JSON keeps and refuses what it would lose", () =>
    Effect.gen(function* () {
      // oxlint-disable-next-line effecttsgo/global-date-in-effect -- a payload may carry a plain Date
      const at = new Date("2026-12-01T09:00:00.000Z");
      assert.strictEqual(yield* hashOf({ at }), yield* hashOf({ at: "2026-12-01T09:00:00.000Z" }));
      assert.notStrictEqual(yield* hashOf({ at }), yield* hashOf({ at: {} }));
      const url = new URL("https://example.test/a");
      assert.strictEqual(yield* hashOf({ url }), yield* hashOf({ url: url.href }));
      assert.strictEqual(
        yield* hashOf({ a: { c: 1, b: [1, { y: 2, x: 1 }] }, z: undefined }),
        yield* hashOf({ a: { b: [1, { x: 1, y: 2 }], c: 1 } }),
      );
      assert.notStrictEqual(yield* hashOf([null]), yield* hashOf([0]));
      const shared = { k: 1 };
      assert.strictEqual(yield* hashOf([shared, shared]), yield* hashOf([{ k: 1 }, { k: 1 }]));
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      for (const bad of [
        new Map([["a", 1]]),
        new Set([1]),
        /x/,
        10n,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        circular,
        [undefined],
        { f: () => 1 },
        { s: Symbol("s") },
        { nested: [new Map()] },
        undefined,
      ]) {
        const failed = yield* ActionGateway.payloadHashOf(bad).pipe(Effect.flip);
        assert.strictEqual(failed.reason, "invalid_state");
      }
    }),
  );

  it.effect.prop(
    "a payload's hash ignores key order and changes with any value",
    [
      Arbitrary.schema(
        Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
      ),
      Arbitrary.schema(Schema.String),
    ],
    ([payload, extra]) =>
      Effect.gen(function* () {
        const reversed = Object.fromEntries(Object.entries(payload).toReversed());
        const hash = yield* hashOf(payload);
        assert.strictEqual(yield* hashOf(reversed), hash);
        for (const key of Object.keys(payload)) {
          if (payload[key] === extra) continue;
          assert.notStrictEqual(yield* hashOf({ ...payload, [key]: extra }), hash);
        }
      }),
  );
});
