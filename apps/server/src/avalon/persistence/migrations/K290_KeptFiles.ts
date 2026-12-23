import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A file sent in a chat that a business row still names, once its message is gone: its name and
 * type lived only on the message, and who could open it followed the chat. A clear keeps both
 * (`chat/keptFiles.ts`), so a record's receipt still lists and opens for the same people.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_kept_files (
    attachment_id TEXT NOT NULL PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER,
    kept_at INTEGER NOT NULL
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_kept_files_org ON avalon_kept_files (org_id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_kept_file_readers (
    attachment_id TEXT NOT NULL,
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    person_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    team_id TEXT,
    task_record_id TEXT,
    message_seq INTEGER NOT NULL,
    PRIMARY KEY (attachment_id, person_id)
  ) WITHOUT ROWID`;
});
