import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** A row seals an org's visuals to its allowed hosts; with none, visuals load over https. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_visual_seal (
    org_id TEXT PRIMARY KEY NOT NULL REFERENCES kin_orgs(org_id) ON DELETE CASCADE,
    sealed_by TEXT NOT NULL,
    sealed_at INTEGER NOT NULL
  )`;
});
