import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_space_editors (
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id) ON DELETE CASCADE,
    space_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    PRIMARY KEY (org_id, space_id, person_id)
  )`;
  // Reinstating a teammate must not implicitly restore a previous editor grant.
  yield* sql`CREATE TRIGGER IF NOT EXISTS kin_space_editors_removed
    AFTER UPDATE OF removed_at, access ON kin_people
    WHEN NEW.removed_at IS NOT NULL OR NEW.access IN ('owner','co_owner')
    BEGIN
      DELETE FROM kin_space_editors WHERE org_id = NEW.org_id AND person_id = NEW.person_id;
    END`;
});
