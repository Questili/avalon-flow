import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** An agent answers several chats at once: one running turn per chat (K271), no longer per agent. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS idx_avalon_wakeups_running_lead`;
});
