import { assert, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";

import { avalonConvert } from "./avalonCurrency.ts";

// Invented amounts and rates only.
const CURRENCIES = ["INR", "USD", "EUR", "JPY", "KWD"] as const;
const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const currency = Arbitrary.schema(Schema.Literals(CURRENCIES));
const money = Arbitrary.all({ minor: int(0, 10_000_000_000), currency });
const rate = Arbitrary.all([int(0, 9_999), int(0, 999_999), int(1, 28)]).pipe(
  Arbitrary.map(([whole, micros, date]) => ({
    rate: `${whole}.${String(Math.max(micros, whole === 0 ? 1 : 0)).padStart(6, "0")}`,
    asOf: `2026-${String((date % 12) + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`,
  })),
);

it.prop(
  "converting two amounts apart or together differs by at most one minor unit",
  [money, money, rate, currency],
  ([a, b, { rate: r }, home]) => {
    const together = avalonConvert({ minor: a.minor + b.minor, currency: a.currency }, r, home);
    const one = avalonConvert(a, r, home);
    const two = avalonConvert({ minor: b.minor, currency: a.currency }, r, home);
    if (together === null || one === null || two === null) return;
    assert.isAtMost(Math.abs(together.minor - one.minor - two.minor), 1);
  },
);
