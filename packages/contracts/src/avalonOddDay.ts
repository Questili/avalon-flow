import * as Schema from "effect/Schema";

const Day = Schema.String.check(Schema.isMaxLength(40));
/** A record that went out, and the day on it. */
export const AvalonWentOut = Schema.Struct({ day: Day, title: Schema.String });
export type AvalonWentOut = typeof AvalonWentOut.Type;

/** A day that may be a slip: it hasn't come yet or, with `before`, is before what it is for went out. */
export const AvalonOddDay = Schema.Struct({
  day: Day,
  before: Schema.optionalKey(AvalonWentOut),
  /** What it is on changes what is paid or owed as soon as it is saved. */
  counts: Schema.optionalKey(Schema.Literal(true)),
});
export type AvalonOddDay = typeof AvalonOddDay.Type;

/** Whether a day something happened on may be a slip. It can be true, so it is asked about and never refused. */
export const avalonOddDay = (
  day: string,
  today: string,
  after: AvalonWentOut | undefined,
  counts: boolean,
): AvalonOddDay | undefined => {
  const on = day.slice(0, 10);
  if (on > today.slice(0, 10)) return { day: on, ...(counts ? { counts } : {}) };
  return after !== undefined && on < after.day.slice(0, 10)
    ? { day: on, before: after }
    : undefined;
};
