import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_host_status (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    area TEXT NOT NULL,
    source TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('ok', 'needs_attention', 'failing')),
    episode TEXT NOT NULL,
    since_at INTEGER NOT NULL,
    checked_at INTEGER NOT NULL,
    expires_at INTEGER,
    told_at INTEGER,
    sentence TEXT NOT NULL,
    action TEXT,
    PRIMARY KEY (org_id, area, source)
  )`;
});
