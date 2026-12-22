import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * One row per change to a person's definition of a space, never updated; NULL body is the
 * starter. `agent_id`, `about` and `until` (an agent's copy, its record, its end) are unused yet.
 * `avalon_operations` gains `source` and `sure`; clients newest-first gets a partial index.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_space_shapes (
    org_id TEXT NOT NULL,
    space_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    rev INTEGER NOT NULL CHECK (rev > 0),
    body_json TEXT,
    undo_to INTEGER NOT NULL DEFAULT 0,
    set_by TEXT NOT NULL,
    via TEXT NOT NULL,
    set_at INTEGER NOT NULL,
    why TEXT,
    agent_id TEXT,
    about TEXT,
    until INTEGER,
    PRIMARY KEY (org_id, space_id, person_id, rev)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_records_clients_updated
    ON avalon_records (org_id, updated_at DESC, key) WHERE register_id = 'clients'`;
  for (const [column, type] of [
    ["source", "TEXT"],
    ["sure", "REAL"],
  ] as const) {
    const [has] = yield* sql<{
      name: string;
    }>`SELECT name FROM pragma_table_info('avalon_operations')
      WHERE name = ${column} ORDER BY name`;
    if (has === undefined)
      yield* sql`ALTER TABLE avalon_operations ADD COLUMN ${sql.literal(column)} ${sql.literal(type)}`;
  }
});
