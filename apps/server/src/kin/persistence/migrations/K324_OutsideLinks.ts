import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Links people outside the company open (`docs/kin/specs/outsiders.md`). The secret in one is never here. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_engine_out_links (
    link_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    space TEXT NOT NULL,
    door TEXT NOT NULL,
    -- The one record it is for; none for a form.
    record TEXT,
    token_hash TEXT NOT NULL UNIQUE,
    language TEXT,
    made_by TEXT NOT NULL,
    made_at INTEGER NOT NULL,
    ends_at INTEGER,
    gone_at INTEGER,
    gone_by TEXT,
    opened_at INTEGER,
    sent INTEGER NOT NULL DEFAULT 0,
    -- What it was used for in the hour and the day these name.
    hour INTEGER NOT NULL DEFAULT 0,
    hour_tries INTEGER NOT NULL DEFAULT 0,
    day INTEGER NOT NULL DEFAULT 0,
    day_tries INTEGER NOT NULL DEFAULT 0,
    day_bytes INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS kin_engine_out_links_out
    ON kin_engine_out_links (org_id, space, made_at) WHERE gone_at IS NULL`;
});
