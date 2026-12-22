import * as Schema from "effect/Schema";
import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonAgentId, AvalonPersonId, AvalonTrimmedText } from "./avalonChat.ts";
import { AvalonDay, AvalonMoneyTotals } from "./avalonMoney.ts";
import { AvalonRecordKey } from "./avalonWork.ts";

export const AvalonNumberDecimal = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^-?[0-9]+(?:\.[0-9]+)?$/),
);
export const AvalonNumberSource = AvalonTrimmedText.check(
  Schema.isMaxLength(240),
  Schema.isPattern(/^[^\r\n]+$/),
);
export const AvalonNumberDirection = Schema.Literals(["up", "down"]);
export const AvalonNumberCadence = Schema.Literals(["day", "week", "month"]);

export const AvalonNumber = Schema.Struct({
  key: AvalonRecordKey,
  name: Schema.String,
  unit: Schema.optional(Schema.String),
  value: Schema.NullOr(Schema.Union([AvalonNumberDecimal, AvalonMoneyTotals])),
  asOf: Schema.NullOr(AvalonDay),
  direction: Schema.optional(AvalonNumberDirection),
  above: Schema.optional(AvalonNumberDecimal),
  below: Schema.optional(AvalonNumberDecimal),
  off: Schema.Boolean,
  stale: Schema.Boolean,
  source: Schema.optional(AvalonNumberSource),
  canType: Schema.Boolean,
});
export type AvalonNumber = typeof AvalonNumber.Type;
export const AvalonNumbersListResult = Schema.Struct({ numbers: Schema.Array(AvalonNumber) });
export type AvalonNumbersListResult = typeof AvalonNumbersListResult.Type;

export const AvalonNumberValueInput = Schema.Struct({
  number: AvalonRecordKey,
  value: AvalonNumberDecimal,
  asOf: AvalonDay,
  source: Schema.optional(AvalonNumberSource),
});
export type AvalonNumberValueInput = typeof AvalonNumberValueInput.Type;
export const AvalonNumberValue = AvalonNumberValueInput.mapFields(({ number: _, ...fields }) => ({
  ...fields,
  by: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("person"), id: AvalonPersonId, name: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("agent"), id: AvalonAgentId, name: Schema.String }),
  ]),
}));
export const AvalonNumbersValuesResult = Schema.Struct({
  number: AvalonRecordKey,
  values: Schema.Array(AvalonNumberValue),
});
export type AvalonNumbersValuesResult = typeof AvalonNumbersValuesResult.Type;
export const AvalonNumbersRecordResult = Schema.Struct({ recorded: NonNegativeInt });
