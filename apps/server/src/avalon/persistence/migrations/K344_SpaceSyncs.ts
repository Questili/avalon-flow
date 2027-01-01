import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Kinds of a Space kept in step with a connected service, each row's place here, and a Space's own link out. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // `why`: why it isn't read now, or why the last read failed. `tries` counts failures in a row.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_syncs (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    sync_id TEXT NOT NULL,
    space TEXT NOT NULL,
    kind TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    label TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('on', 'paused', 'ended', 'removed')),
    why TEXT,
    by_id TEXT NOT NULL,
    made_at INTEGER NOT NULL,
    filled_at INTEGER,
    read_at INTEGER,
    as_of INTEGER,
    tries INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    last_json TEXT,
    PRIMARY KEY (org_id, sync_id)
  ) STRICT, WITHOUT ROWID`;
  // One service keeps a kind at a time, so no field ever has two places it comes from.
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS avalon_engine_syncs_live
    ON avalon_engine_syncs (org_id, kind) WHERE state IN ('on', 'paused')`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_syncs_due
    ON avalon_engine_syncs (next_at) WHERE state = 'on'`;
  // `was_here` rows are records people had before it took over: put away, and brought back if it goes.
  // `told` is what the service last said of a row, `no` what of it couldn't be kept.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_sync_rows (
    org_id TEXT NOT NULL,
    sync_id TEXT NOT NULL,
    was_here INTEGER NOT NULL DEFAULT 0 CHECK (was_here IN (0, 1)),
    ext_id TEXT NOT NULL,
    record_id TEXT,
    url TEXT,
    told TEXT NOT NULL DEFAULT '',
    gone INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0, 1)),
    no TEXT,
    PRIMARY KEY (org_id, sync_id, was_here, ext_id),
    FOREIGN KEY (org_id, sync_id) REFERENCES avalon_engine_syncs(org_id, sync_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_sync_rows_record
    ON avalon_engine_sync_rows (org_id, record_id) WHERE record_id IS NOT NULL`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_app_links (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    space TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    by_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, space)
  ) STRICT, WITHOUT ROWID`;
});
