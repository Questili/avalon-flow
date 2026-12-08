import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Every copy of every space's definition, one row per change and never updated: the current copy
 * of a scope is its highest `rev`. `scope` is `everyone`, `role:member` or `person:<id>`; a NULL
 * body means that scope has no copy, so the next one down shows. `undo_to` is the revision an Undo
 * of this row brings back (0: none). A space nobody changed has no rows; its preset is in code.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_space_shapes (
    org_id TEXT NOT NULL,
    space_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    rev INTEGER NOT NULL CHECK (rev > 0),
    body_json TEXT,
    undo_to INTEGER NOT NULL DEFAULT 0,
    set_by TEXT NOT NULL,
    set_at INTEGER NOT NULL,
    why TEXT,
    PRIMARY KEY (org_id, space_id, scope, rev)
  )`;
});
