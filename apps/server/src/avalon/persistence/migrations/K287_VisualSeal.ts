import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A row in `avalon_visual_seal` seals an org's visuals to its allowed hosts; with none, they load over
 * https. `avalon_visual_outside` keeps each page's outside media decision, as messages keep theirs: a
 * page built after an outside read loads nothing from outside until a viewer taps, and a tap is
 * that viewer's own signed token, never stored.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_visual_seal (
    org_id TEXT PRIMARY KEY NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    sealed_by TEXT NOT NULL,
    sealed_at INTEGER NOT NULL
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_visual_outside (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    attachment_id TEXT NOT NULL,
    load TEXT NOT NULL CHECK (load IN ('auto', 'tap')),
    PRIMARY KEY (org_id, attachment_id)
  )`;
});
