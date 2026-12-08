import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Every version of each person's definition of a space, one row per change and never updated:
 * theirs is the highest `rev`. A NULL body is the starter one (kept in code); `undo_to` is the
 * revision an Undo of this row brings back (0: the starter). Nobody's changes, no rows.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_space_shapes (
    org_id TEXT NOT NULL,
    space_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    rev INTEGER NOT NULL CHECK (rev > 0),
    body_json TEXT,
    undo_to INTEGER NOT NULL DEFAULT 0,
    set_by TEXT NOT NULL,
    set_at INTEGER NOT NULL,
    why TEXT,
    PRIMARY KEY (org_id, space_id, person_id, rev)
  )`;
});
