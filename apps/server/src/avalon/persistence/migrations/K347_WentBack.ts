import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Each time a company's data went back to an earlier copy. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // `copy_at` is null for a copy too old to say. `lost` is 0 when nothing was written after it.
  // `told_at` is when everyone in the company had been told.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_went_back (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    history_id TEXT NOT NULL,
    road TEXT NOT NULL,
    copy_at INTEGER,
    put_back_at INTEGER NOT NULL,
    lost INTEGER NOT NULL CHECK (lost IN (0, 1)),
    told_at INTEGER,
    PRIMARY KEY (org_id, history_id)
  ) STRICT, WITHOUT ROWID`;
});
