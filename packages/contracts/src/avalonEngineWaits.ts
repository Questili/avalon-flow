import * as Schema from "effect/Schema";

import { AvalonSignedMoney } from "./avalonMoney.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** One unfinished record in a live Space that is waiting on someone. */
export const AvalonEngineWaitItem = Schema.Struct({
  space: Name,
  spaceName: Words,
  kind: Name,
  kindLabel: Words,
  recordId: RecordId,
  wait: Name,
  title: Schema.String,
  /** What it is for or part of, by name: an invoice's client, a step's task. */
  of: Schema.optional(Schema.String),
  say: Schema.optional(Words),
  /** How much it waits for, when it is about money: what is still to pay, or owed. */
  amount: Schema.optional(AvalonSignedMoney),
  /** Day ("2026-12-22") or moment ("2026-12-22T09:30") on the company's clock, when visible. */
  by: Schema.optional(Schema.String),
  /** The company's time zone, with a moment: named to a reader whose clock is another. */
  zone: Schema.optional(Schema.String),
  late: Schema.Boolean,
  dueToday: Schema.Boolean,
  /**
   * The waiting row of a question an agent has open to this reader about this record alone:
   * that row stands for both, and says when this one is due.
   */
  asked: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
});
export type AvalonEngineWaitItem = typeof AvalonEngineWaitItem.Type;

export const AvalonEngineWaitsResult = Schema.Struct({
  asOf: Schema.String,
  total: NonNegativeInt,
  late: NonNegativeInt,
  /** Waiting records on this viewer per Space id, for sidebar and dock badges. */
  bySpace: Schema.Record(Schema.String, NonNegativeInt),
  /** Every unfinished record that is this viewer's per Space id: due later, undated or set aside too. */
  yours: Schema.Record(Schema.String, NonNegativeInt),
  items: Schema.Array(AvalonEngineWaitItem),
});
export type AvalonEngineWaitsResult = typeof AvalonEngineWaitsResult.Type;
