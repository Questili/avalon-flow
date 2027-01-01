import * as Schema from "effect/Schema";

const Day = Schema.String.check(Schema.isMaxLength(40));
/** A record that went out, and the day on it. */
export const AvalonWentOut = Schema.Struct({ day: Day, title: Schema.String });
export type AvalonWentOut = typeof AvalonWentOut.Type;

/** The year the number given at this step will say, and the month those years start in. */
export const AvalonNumberYear = Schema.Struct({
  year: Schema.String,
  starts: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
});
export type AvalonNumberYear = typeof AvalonNumberYear.Type;

/** The year a day falls in, as a number writes it: "25-26", or "2026" where years start in January. */
export const avalonYearOf = (day: string, starts: number): string => {
  const year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < starts ? 1 : 0);
  const short = (one: number) => String(one % 100).padStart(2, "0");
  return starts === 1 ? String(year) : `${short(year)}-${short(year + 1)}`;
};

/**
 * A day that may be a slip: it hasn't come yet or, with `before`, is before what it is for went out.
 * With `years` it falls in another year than its record's number will say, and may be odd for that alone.
 */
export const AvalonOddDay = Schema.Struct({
  day: Day,
  before: Schema.optionalKey(AvalonWentOut),
  /** What it is on changes what is paid or owed as soon as it is saved. */
  counts: Schema.optionalKey(Schema.Literal(true)),
  years: Schema.optionalKey(Schema.Struct({ day: Schema.String, number: Schema.String })),
});
export type AvalonOddDay = typeof AvalonOddDay.Type;

/** Whether a day something happened on may be a slip. It can be true, so it is asked about and never refused. */
export const avalonOddDay = (
  day: string,
  today: string,
  after: AvalonWentOut | undefined,
  counts: boolean,
  number?: AvalonNumberYear,
): AvalonOddDay | undefined => {
  const on = day.slice(0, 10);
  const isAhead = on > today.slice(0, 10);
  const before = !isAhead && after !== undefined && on < after.day.slice(0, 10) ? after : undefined;
  const year = number && avalonYearOf(on, number.starts);
  const years =
    number === undefined || year === undefined || year === number.year
      ? undefined
      : { day: year, number: number.year };
  if (!isAhead && before === undefined && years === undefined) return undefined;
  return {
    day: on,
    ...(before === undefined ? {} : { before }),
    ...(isAhead && counts ? { counts } : {}),
    ...(years === undefined ? {} : { years }),
  };
};
