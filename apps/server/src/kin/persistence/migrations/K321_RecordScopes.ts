import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Who opens a record is asked by its own id wherever something is filed under it. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_scopes_ref ON kin_scopes (org_id, ref_id)`;
  // Docs took their change numbers from the old entries' line, and readers keep the last number
  // they saw: docs' own line goes on from the highest either has given.
  yield* sql`INSERT INTO sqlite_sequence (name, seq) SELECT 'kin_doc_changes', 0
    WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'kin_doc_changes')`;
  yield* sql`UPDATE sqlite_sequence SET seq = (SELECT MAX(seq) FROM sqlite_sequence
      WHERE name IN ('kin_record_changes', 'kin_doc_changes'))
    WHERE name = 'kin_doc_changes'`;
  // News of the old tasks, still held for a quiet hour, has nothing left to open.
  yield* sql`DELETE FROM kin_held_posts
    WHERE delivered_at IS NULL AND kind GLOB 'kin-task-news:*'`;
});
