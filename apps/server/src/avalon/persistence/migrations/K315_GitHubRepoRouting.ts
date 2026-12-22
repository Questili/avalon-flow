import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Per-repo GitHub routing: optional dedicated agent seat and delivery mode
// ('github_only' default, 'check_in', or 'chat' with a target channel chat_id).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_github_repo_prefs)`;
  const has = new Set(columns.map((column) => column.name));
  if (!has.has("agent_id"))
    yield* sql`ALTER TABLE avalon_github_repo_prefs ADD COLUMN agent_id TEXT`;
  if (!has.has("notify_mode"))
    yield* sql`ALTER TABLE avalon_github_repo_prefs ADD COLUMN notify_mode TEXT`;
  if (!has.has("notify_chat_id"))
    yield* sql`ALTER TABLE avalon_github_repo_prefs ADD COLUMN notify_chat_id TEXT`;
});
