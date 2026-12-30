import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { heldFiles } from "./held.ts";

/** Which of these files a record of any Space holds in a field, or a note on one was sent with. */
export const filesHeldBySpaces = Effect.fn("SpaceStore.filesHeldBySpaces")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = new Set<string>(yield* heldFiles(orgId, ids));
  const wanted = sql.in([...new Set(ids)]);
  const notes = yield* sql`SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'avalon_engine_record_note_files'`;
  if (notes.length > 0)
    for (const row of yield* sql<{ id: string }>`SELECT attachment_id AS id
        FROM avalon_engine_record_note_files WHERE org_id = ${orgId} AND attachment_id IN ${wanted}`)
      held.add(row.id);
  return held;
});
