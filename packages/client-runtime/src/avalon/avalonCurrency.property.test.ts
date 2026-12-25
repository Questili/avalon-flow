import { assert, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";

import { avalonConvert } from "./avalonCurrency.ts";

// Invented amounts and rates only.
const CURRENCIES = ["INR", "USD", "EUR", "JPY", "KWD"] as const;
const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const currency = Arbitrary.schema(Schema.Literals(CURRENCIES));
// Even two amounts scaled by 10,000 at three more decimal places stay safe integers.
const minor = int(0, 400_000_000);
const rate = Arbitrary.all([int(0, 9_999), int(0, 999_999)]).pipe(
  Arbitrary.map(
    ([whole, micros]) =>
      `${whole}.${String(Math.max(micros, whole === 0 ? 1 : 0)).padStart(6, "0")}`,
  ),
);

it.prop(
  "converting two amounts apart or together differs by at most one minor unit",
  [minor, minor, currency, rate, currency],
  ([a, b, from, r, home]) => {
    const convert = (amount: number) => {
      const result = avalonConvert({ minor: amount, currency: from }, r, home);
      assert.isNotNull(result);
      assert.strictEqual(result.currency, home);
      return result.minor;
    };
    assert.isAtMost(Math.abs(convert(a + b) - convert(a) - convert(b)), 1);
  },
);
