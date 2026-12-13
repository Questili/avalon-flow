import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Not a Work row: even a company owner may be outside the source conversation.
  yield* sql`CREATE TABLE IF NOT EXISTS kin_chat_promises (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open', 'done', 'dropped', 'mistake')),
    UNIQUE (org_id, message_id, position)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS kin_chat_promises_person ON kin_chat_promises(org_id,person_id,state,seq)`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS kin_chat_promises_deleted AFTER DELETE ON kin_messages
    BEGIN DELETE FROM kin_chat_promises WHERE org_id = OLD.org_id AND message_id = OLD.message_id; END`;
  // Redaction invalidates even completed promises. Never reconstruct a person's word from an edit.
  yield* sql`CREATE TRIGGER IF NOT EXISTS kin_chat_promises_changed AFTER UPDATE OF status,body ON kin_messages
    WHEN NEW.status <> 'posted' OR NEW.body <> OLD.body
    BEGIN DELETE FROM kin_chat_promises WHERE org_id = OLD.org_id AND message_id = OLD.message_id; END`;
});
