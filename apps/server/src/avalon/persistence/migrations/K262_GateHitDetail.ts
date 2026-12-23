import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_gate_hits)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  if (!has("chat_id")) yield* sql`ALTER TABLE avalon_gate_hits ADD COLUMN chat_id TEXT`;
  if (!has("detail")) yield* sql`ALTER TABLE avalon_gate_hits ADD COLUMN detail TEXT`;
  if (!has("release_at"))
    yield* sql`ALTER TABLE avalon_gate_hits ADD COLUMN release_at INTEGER
      CHECK (release_at IS NULL OR (typeof(release_at) = 'integer' AND release_at >= 0))`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_gate_hits_org_at
    ON avalon_gate_hits (org_id, at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_gate_hits_org_wakeup_at
    ON avalon_gate_hits (org_id, wakeup_id, at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_gate_hits_org_chat_at
    ON avalon_gate_hits (org_id, chat_id, at)`;
});
