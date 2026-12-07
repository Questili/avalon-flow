import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Definitions as data (a space so far): the live one per kind and id, and every version kept, so
 * a change can be read back and undone by writing an older body again.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_definitions (
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id),
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    body_json TEXT NOT NULL,
    set_by TEXT NOT NULL,
    set_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, kind, id)
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_definition_versions (
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id),
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    body_json TEXT NOT NULL,
    set_by TEXT NOT NULL,
    set_at INTEGER NOT NULL,
    why TEXT,
    PRIMARY KEY (org_id, kind, id, rev)
  )`;
});
