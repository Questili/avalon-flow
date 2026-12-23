import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * One running turn per agent per chat, with no number in it: rows naming no chat share one key, so
 * they can't slip past as SQLite's distinct NULLs did. K034 still bounds the agent to one turn.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_wakeups_running_chat_key
    ON avalon_wakeups(org_id, agent_id, COALESCE(reply_chat_id, '')) WHERE status = 'running'`;
  yield* sql`DROP INDEX IF EXISTS idx_avalon_wakeups_running_chat`;
});
