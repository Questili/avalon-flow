import * as Schema from "effect/Schema";

import { AvalonSignedMoney } from "./avalonMoney.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** What this reader may do about a wait from its row. Whoever may not is never sent one. */
export const AvalonEngineWaitNext = Schema.Struct({
  /** The record's own kind with `tap`; without it, the kind added to it through its form. */
  kind: Name,
  label: Words,
  /** A step that asks nothing and can be taken back, so one press does it. */
  tap: Schema.optional(
    Schema.Struct({
      move: Name,
      /** The record as it was when this was offered. Changed since, it may no longer go back whole. */
      rev: NonNegativeInt,
      /** What the record is called once it is made: "Done". */
      done: Words,
      /** The moves that put the record back where it is now, in order. */
      back: Schema.Array(Name).check(Schema.isMinLength(1)),
    }),
  ),
});
export type AvalonEngineWaitNext = typeof AvalonEngineWaitNext.Type;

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
  /** The title is only its number, as an invoice's, and `of` is whom it is for: that heads its row. */
  numbered: Schema.optional(Schema.Boolean),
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
  next: Schema.optional(AvalonEngineWaitNext),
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
