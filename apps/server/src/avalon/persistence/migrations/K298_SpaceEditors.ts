import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_space_editors (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    space_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    PRIMARY KEY (org_id, space_id, person_id)
  )`;
  // Keep the version after the last grant disappears. Undoing a layout must never replay a grant.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_space_editor_versions (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    space_id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    PRIMARY KEY (org_id, space_id)
  )`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_space_editor_granted AFTER INSERT ON avalon_space_editors
    BEGIN
      INSERT INTO avalon_space_editor_versions (org_id, space_id, rev) VALUES (NEW.org_id, NEW.space_id, 1)
      ON CONFLICT (org_id, space_id) DO UPDATE SET rev = rev + 1;
    END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_space_editor_revoked AFTER DELETE ON avalon_space_editors
    BEGIN
      UPDATE avalon_space_editor_versions SET rev = rev + 1
        WHERE org_id = OLD.org_id AND space_id = OLD.space_id;
    END`;
  // Reinstating a teammate must not implicitly restore a previous editor grant.
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_space_editors_removed
    AFTER UPDATE OF removed_at, access ON avalon_people
    WHEN NEW.removed_at IS NOT NULL OR NEW.access IN ('owner','co_owner')
    BEGIN
      DELETE FROM avalon_space_editors WHERE org_id = NEW.org_id AND person_id = NEW.person_id;
    END`;
});
