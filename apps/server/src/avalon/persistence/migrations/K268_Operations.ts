import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const addColumn = Effect.fn("K268.addColumn")(function* (
  table: string,
  column: string,
  type: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(${sql.literal(table)})`;
  if (columns.some(({ name }) => name === column)) return false;
  yield* sql`ALTER TABLE ${sql.literal(table)} ADD COLUMN ${sql.literal(column)} ${sql.literal(type)}`;
  return true;
});

/**
 * One operations record (`avalon_operations`) for all governed actions, plus cached connect-time
 * marks and sticky owner overrides on `avalon_connection_tools`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_operations (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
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
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_operations_org_at
    ON avalon_operations (org_id, at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_operations_org_via
    ON avalon_operations (org_id, via)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_operations_org_target_at
    ON avalon_operations (org_id, target, at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_operations_at
    ON avalon_operations (at)`;
  yield* addColumn("avalon_connection_tools", "marks_json", "TEXT");
  const upgrading = yield* addColumn("avalon_connection_tools", "owner_marks_json", "TEXT");
  // Only the run that adds the column carries choices over: a second run, or rows written since,
  // must not read an accepted digest set below as a person's Allowed, or stamp over a model's mark.
  if (!upgrading) return;
  // Before this, a person's Off, Allowed or Ask me was the only way a tool ran: carry each as an
  // owner-level choice. Allowed binds to the definition they accepted, so a tool that changed
  // since (frozen until looked at again) is judged afresh; Off and Ask me only hold, so they stay.
  yield* sql`UPDATE avalon_connection_tools
    SET owner_marks_json = json_object(
      'mode', mode,
      'setAt', COALESCE(accepted_at, changed_at, first_seen_at, 0),
      'digest', CASE WHEN mode = 'read' THEN accepted_digest ELSE pin_digest END
    )
    WHERE owner_marks_json IS NULL
      AND (mode IN ('off', 'ask') OR (mode = 'read' AND accepted_digest IS NOT NULL))`;
  // "Changed since you accepted it" is now the lapsed Allowed above, not a second frozen state.
  yield* sql`UPDATE avalon_connection_tools
    SET accepted_digest = pin_digest, accepted_json = definition_json
    WHERE accepted_digest IS NOT pin_digest`;
});
