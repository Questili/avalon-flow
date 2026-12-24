import { assert, it } from "@effect/vitest";

import { sheetCells } from "./tables.ts";

// Invented values only.
const sheet = (field: string) => ({
  name: "Invented ledger",
  input: "ledger",
  file: "ledger.csv",
  totalsBy: field,
  columns: [
    { header: "Direction", field },
    { header: "Amount", field: "amount" },
  ],
});
const inr = (minor: number) => ({ minor, currency: "INR" });

it("a sheet groups a column as written", () => {
  const rows = [{ field_direction: "Domestic", amount: inr(10000) }];
  assert.deepStrictEqual(sheetCells(rows, sheet("field_direction")).slice(2), [
    [{ text: "Total Domestic" }, { number: "100.00", currency: "INR" }],
  ]);
});

it("a column named like an object's own property groups as any other", () => {
  const rows = [{ constructor: "Invented value", amount: inr(10000) }];
  assert.deepStrictEqual(sheetCells(rows, sheet("constructor")).slice(2), [
    [{ text: "Total Invented value" }, { number: "100.00", currency: "INR" }],
  ]);
});
