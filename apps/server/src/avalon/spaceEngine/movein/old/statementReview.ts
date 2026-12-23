import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AlertCheck } from "./bankAlerts.ts";
import type { KnownRow } from "./bankList.ts";
import type { RowMatch } from "./statementMatch.ts";
import type { Missing, Review } from "./statementCard.ts";
import type { Statement } from "../../../work/statements/statementTable.ts";

/** What Avalon keeps of a read: the rows, which are already saved, and each other row's matches. */
const StoredReview = Schema.Struct({
  statement: Schema.Unknown,
  format: Schema.NullOr(Schema.String),
  source: Schema.Literals(["file", "agent"]),
  known: Schema.Array(Schema.Tuple([Schema.Number, Schema.Unknown])),
  matches: Schema.Array(Schema.Tuple([Schema.Number, Schema.Unknown])),
  missing: Schema.optional(Schema.Array(Schema.Unknown)),
  alerts: Schema.optional(Schema.Unknown),
});

const ReviewJson = Schema.fromJsonString(StoredReview);

const decodeReview = Schema.decodeUnknownOption(ReviewJson);

export const reviewOf = (json: string): Review | undefined =>
  Option.match(decodeReview(json), {
    onNone: () => undefined,
    onSome: (stored) => ({
      statement: stored.statement as Statement,
      format: stored.format,
      source: stored.source,
      known: new Map(stored.known.map(([index, row]) => [index, row as KnownRow])),
      matches: new Map(stored.matches.map(([index, match]) => [index, match as RowMatch])),
      ...(stored.missing === undefined || stored.missing.length === 0
        ? {}
        : { missing: stored.missing as ReadonlyArray<Missing> }),
      ...(stored.alerts === undefined ? {} : { alerts: stored.alerts as AlertCheck }),
    }),
  });
