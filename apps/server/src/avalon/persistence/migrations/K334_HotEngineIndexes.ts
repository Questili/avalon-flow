import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Hot Space engine indexes: repeating-child lookups by `repeat_of`, and org-scoped definition /
 * publish / role-change history scans where `rid IS NULL`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_ids_repeat_of
    ON avalon_engine_ids (org_id, repeat_of, kind) WHERE repeat_of IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_changes_def
    ON avalon_engine_changes (org_id, seq) WHERE rid IS NULL`;
});
