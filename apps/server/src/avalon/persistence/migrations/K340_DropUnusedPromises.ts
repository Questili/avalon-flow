import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Two earlier tries at keeping promises that nothing has read or written since. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // First what watches the messages, or the next one edited or deleted would fail.
  yield* sql`DROP TRIGGER IF EXISTS avalon_chat_promises_deleted`;
  yield* sql`DROP TRIGGER IF EXISTS avalon_chat_promises_changed`;
  yield* sql`DROP TABLE IF EXISTS avalon_chat_promises`;
  yield* sql`DROP TABLE IF EXISTS avalon_watch_looks`;
  yield* sql`DROP TABLE IF EXISTS avalon_watches`;
});
