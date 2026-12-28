import { assert, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";

import { formatMoney, parseAmount } from "./money.ts";

// Invented amounts only.
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "JPY", "KWD", "AED"] as const;
const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const currency = Arbitrary.schema(Schema.Literals(CURRENCIES));
const money = Arbitrary.all({ minor: int(0, 1_000_000_000_000), currency });

it.prop(
  "an amount Avalon writes reads back as the same amount in the same currency",
  [money, currency],
  ([amount, fallback]) => {
    const read = parseAmount(formatMoney(amount), fallback, false, { decimalMark: "." });
    assert.deepStrictEqual(read, { money: amount }, formatMoney(amount));
  },
);
