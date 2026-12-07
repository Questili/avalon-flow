import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const addColumn = Effect.fn("K270.addColumn")(function* (
  table: string,
  column: string,
  type: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(${sql.literal(table)})`;
  if (!columns.some(({ name }) => name === column))
    yield* sql`ALTER TABLE ${sql.literal(table)} ADD COLUMN ${sql.literal(column)} ${sql.literal(type)}`;
});

/**
 * One operations record (`kin_operations`) for all governed actions, plus cached connect-time
 * marks and sticky owner overrides on `kin_connection_tools`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_operations (
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id),
    op_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    operation TEXT NOT NULL,
    mark TEXT NOT NULL,
    actor_kind TEXT NOT NULL CHECK (actor_kind IN ('person', 'agent', 'system')),
    actor_id TEXT,
    via TEXT NOT NULL,
    target TEXT,
    status TEXT NOT NULL CHECK (status IN ('ok', 'held', 'refused', 'error')),
    tapped_by TEXT,
    private_to TEXT,
    args_json TEXT,
    result_bytes INTEGER,
    ms INTEGER,
    error TEXT,
    PRIMARY KEY (org_id, op_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_operations_org_at
    ON kin_operations (org_id, at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_operations_org_via
    ON kin_operations (org_id, via)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_operations_org_target_at
    ON kin_operations (org_id, target, at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_operations_at
    ON kin_operations (at)`;
  yield* addColumn("kin_connection_tools", "marks_json", "TEXT");
  yield* addColumn("kin_connection_tools", "owner_marks_json", "TEXT");
  // Carry pre-K270 owner off/ask/read choices into owner_marks_json, bound to pin_digest so
  // pre-upgrade open tools stay open until changed while off/ask stay sticky across vendor edits.
  yield* sql`UPDATE kin_connection_tools
    SET owner_marks_json = json_object(
      'mode', mode,
      'setAt', COALESCE(accepted_at, changed_at, first_seen_at, 0),
      'digest', pin_digest
    )
    WHERE owner_marks_json IS NULL
      AND mode IN ('off', 'ask', 'read')`;
});
