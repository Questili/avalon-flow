import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A file sent in a chat that a business row still names, once its message is gone: its name and
 * type lived only on the message (`attachments_json`). Clearing a chat writes one row per such
 * file, so a record's receipt still lists and opens (`chat/keptFiles.ts`).
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_kept_files (
    attachment_id TEXT NOT NULL PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id),
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER,
    kept_at INTEGER NOT NULL
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_kept_files_org ON kin_kept_files (org_id)`;
});
