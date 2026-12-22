import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// One recovery code per owner-level person, kept only as a hash; `used_at` tells them it is spent.
// The triggers drop it on every path that lowers or removes the person, whoever wrote the change.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_recovery_codes (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    made_at INTEGER NOT NULL,
    used_at INTEGER,
    PRIMARY KEY (org_id, person_id)
  )`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_recovery_codes_level_lost
    AFTER UPDATE OF access, removed_at ON avalon_people
    WHEN NEW.access IS NULL OR NEW.access NOT IN ('owner', 'co_owner') OR NEW.removed_at IS NOT NULL
    BEGIN
      DELETE FROM avalon_recovery_codes WHERE org_id = NEW.org_id AND person_id = NEW.person_id;
    END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_recovery_codes_person_gone
    AFTER DELETE ON avalon_people
    BEGIN
      DELETE FROM avalon_recovery_codes WHERE org_id = OLD.org_id AND person_id = OLD.person_id;
    END`;
});
