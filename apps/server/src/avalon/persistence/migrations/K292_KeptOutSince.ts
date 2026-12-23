import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * When each sign-out mark on a device key was set. "Sign out other devices" marks a session that
 * was already marked and let back in exactly as before, so nothing else tells the two apart: Let
 * back in names the sign-out its row was shown for, and never lifts a later one.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [column] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_auth_session_keys') WHERE name = 'marked_at'`;
  if (column === undefined)
    yield* sql`ALTER TABLE avalon_auth_session_keys ADD COLUMN marked_at INTEGER`;
});
