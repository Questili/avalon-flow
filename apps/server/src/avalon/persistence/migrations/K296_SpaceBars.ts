import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_space_bars (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    audience TEXT NOT NULL,
    rev INTEGER NOT NULL CHECK (rev > 0),
    tabs_json TEXT NOT NULL,
    PRIMARY KEY (org_id, audience)
  )`;
});
