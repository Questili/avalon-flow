import type { AvalonPulseFact } from "@t3tools/contracts/avalonPulse";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { iso, type SenseContext, type SensedFact } from "./shared.ts";

/** Keep 500 rows per read and count the remainder only when a sentinel row proves there is more. */
export const SENSE_CAP = 500;

type Cap = {
  readonly sense: AvalonPulseFact["sense"];
  readonly plural: string;
};

const title = (count: number, plural: string) => `${count} more ${plural} not listed`;

/** The fact that says how many `plural` were left out of what the pulse lists. */
export const overflowFact = (input: {
  readonly key: string;
  readonly count: number;
  readonly plural: string;
  readonly at: number;
}): SensedFact => ({
  sense: "sense_overflow",
  family: "work",
  key: input.key,
  subject: { kind: "overflow", key: input.key, title: title(input.count, input.plural) },
  scope: {},
  since: iso(input.at),
  consequence: "Open the full list to see them.",
  measure: { value: input.count, unit: "count", threshold: 10, from: { _tag: "default" } },
  actor: { _tag: "owner" },
  sensitive: false,
  wake: "brief",
});

export const cappedRows = Effect.fn("AvalonPulse.cappedRows")(function* <Row extends object>(
  ctx: SenseContext,
  facts: Array<SensedFact>,
  kind: Cap,
  query: Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`${query} LIMIT ${SENSE_CAP + 1}`;
  if (rows.length <= SENSE_CAP) return rows;

  const [total] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
    FROM (${query} LIMIT -1 OFFSET ${SENSE_CAP})`;
  facts.push({
    ...overflowFact({
      key: `sense_overflow:${kind.sense}`,
      count: total!.count,
      plural: kind.plural,
      at: ctx.at,
    }),
    family: "system",
    sensitive: true,
  });
  return rows.slice(0, SENSE_CAP);
});
