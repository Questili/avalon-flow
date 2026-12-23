import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import { workFailure } from "./recordRows.ts";
import { type AvalonViewer, placesOf } from "./teamView.ts";

/** Whose deal values a viewer reads: every one, or only on the deals they look after. */
export type DealValuesSeen =
  | { readonly all: true }
  | { readonly all: false; readonly people: ReadonlyArray<AvalonPersonId> };

const ALL_VALUES: DealValuesSeen = { all: true };

/**
 * A deal's value is company money: the owner level and those with Money read every one; anyone
 * else reads it only on the deals they look after, so every total they see is their own. Every
 * deal value and sum of values a person, a turn or a key reads goes through this.
 */
export const dealValuesSeen = Effect.fn("AvalonDeals.valuesSeen")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
) {
  if (viewer._tag === "ownerLevel") return ALL_VALUES;
  for (const personId of viewer.people)
    if (!(yield* placesOf(orgId, personId).pipe(workFailure)).money)
      return { all: false, people: viewer.people } satisfies DealValuesSeen;
  return ALL_VALUES;
});

export const dealValueSeen = (
  seen: DealValuesSeen,
  row: { readonly ownerKind: string; readonly ownerId: string },
) =>
  seen.all ||
  (seen.people.length > 0 &&
    seen.people.every((person) => row.ownerKind === "person" && row.ownerId === person));

/**
 * A deal's value's minor units or currency over `r`, NULL where `seen` doesn't reach it. Group by
 * this, not an alias: `avalon_records` has its own `currency` column, which GROUP BY would take.
 */
export const valueSql = (
  sql: SqlClient.SqlClient,
  seen: DealValuesSeen,
  part: "minor" | "currency",
) => {
  const raw =
    part === "minor"
      ? sql`json_extract(r.fields_json, '$.value.minor')`
      : sql`json_extract(r.fields_json, '$.value.currency')`;
  if (seen.all) return raw;
  if (seen.people.length === 0) return sql`NULL`;
  const own = seen.people.map(
    (person) => sql`(r.owner_kind = 'person' AND r.owner_id = ${person})`,
  );
  return sql`CASE WHEN ${sql.and(own)} THEN ${raw} END`;
};
