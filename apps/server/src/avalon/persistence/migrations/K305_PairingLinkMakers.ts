import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The signed-in session that made each pairing link, so signing that session out cancels the
// links it made, as a teammate's invite links already go with `made_by_session_id`. Links made
// with no session (the host CLI, a recovery code, bootstrap) have no row.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_auth_pairing_link_makers (
    pairing_link_id TEXT PRIMARY KEY,
    maker_session_id TEXT NOT NULL,
    made_at INTEGER NOT NULL
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_auth_pairing_link_makers_session
    ON avalon_auth_pairing_link_makers (maker_session_id)`;
});
