import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const avalonEntityId = <Brand extends string>(
  brand: Parameters<typeof Schema.brand<Brand>>[0],
) => TrimmedNonEmptyString.pipe(Schema.brand<Brand>(brand));

export const AvalonRequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(120));

export const AvalonPageCursor = Schema.String.check(Schema.isMaxLength(200));
export const AVALON_PAGE_CAP = 100;
export const AvalonPageInputFields = {
  cursor: Schema.optional(AvalonPageCursor),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(AVALON_PAGE_CAP)),
  ),
};
export const AvalonNextPageCursor = Schema.NullOr(Schema.String);
export const AvalonWorkPageFields = {
  total: NonNegativeInt,
  nextCursor: AvalonNextPageCursor,
  seq: NonNegativeInt,
  asOf: IsoDateTime,
};
