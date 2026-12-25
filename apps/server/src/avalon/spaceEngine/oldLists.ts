import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What is still read of the lists a company had before Spaces. A one-time move brought them over;
// it is no longer here, but what it wrote is in every database it ran on.

/** Whether the company still has its old lists, never moved. A Space made now would stand in their way. */
export const hasYetToMove = Effect.fn("SpaceOldLists.hasYetToMove")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const marks = yield* sql`SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'avalon_engine_movein'`;
  if (marks.length > 0) {
    const moved = yield* sql`SELECT 1 FROM avalon_engine_movein WHERE org_id = ${orgId}`;
    if (moved.length > 0) return false;
  }
  const old = yield* sql`SELECT 1 FROM avalon_records WHERE org_id = ${orgId} LIMIT 1`;
  return old.length > 0;
});

/** The record an old id is now. It gives no access: the caller still reads as the viewer. */
export const movedRecord = Effect.fn("SpaceOldLists.movedRecord")(function* (
  orgId: string,
  oldId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT i.id FROM avalon_engine_moved m
    JOIN avalon_engine_ids i ON i.org_id = m.org_id AND i.rid = m.rid
    WHERE m.org_id = ${orgId} AND m.old_id = ${oldId}`;
  return row?.id;
});
