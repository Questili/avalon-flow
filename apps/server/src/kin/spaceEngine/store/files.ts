import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { columnOf, readCatalog, tableOf } from "./catalog.ts";

/** Which of these files a record of any Space holds in a field, or a note on one was sent with. */
export const filesHeldBySpaces = Effect.fn("SpaceStore.filesHeldBySpaces")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = new Set<string>();
  const wanted = sql.in([...new Set(ids)]);
  for (const table of (yield* readCatalog(orgId)).values())
    // A field that was dropped still has its file, and comes back with it.
    for (const column of table.ever.values()) {
      if (column.holds !== "text" && column.holds !== "list") continue;
      const at = sql.literal(columnOf(column.field));
      const from = sql.literal(tableOf(table.kind));
      const rows =
        column.holds === "text"
          ? yield* sql<{ id: string }>`SELECT ${at} AS id FROM ${from} WHERE ${at} IN ${wanted}`
          : yield* sql<{ id: string }>`SELECT v.value AS id FROM ${from}, json_each(${at}) v
              WHERE v.value IN ${wanted}`;
      for (const row of rows) held.add(row.id);
    }
  const notes = yield* sql`SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'kin_engine_record_note_files'`;
  if (notes.length > 0)
    for (const row of yield* sql<{ id: string }>`SELECT attachment_id AS id
        FROM kin_engine_record_note_files WHERE org_id = ${orgId} AND attachment_id IN ${wanted}`)
      held.add(row.id);
  return held;
});
