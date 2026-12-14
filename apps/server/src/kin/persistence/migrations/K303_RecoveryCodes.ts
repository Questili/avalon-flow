import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// One recovery code per owner-level person, kept only as a hash; `used_at` tells them it is spent.
// The triggers drop it on every path that lowers or removes the person, whoever wrote the change.
// `kin_recovery_limit` counts failed redeems in the current window, and a lock, for the host's one
// company: a redeem names no company, so this is the host-wide limit.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_recovery_codes (
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    made_at INTEGER NOT NULL,
    used_at INTEGER,
    PRIMARY KEY (org_id, person_id)
  )`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS kin_recovery_codes_level_lost
    AFTER UPDATE OF access, removed_at ON kin_people
    WHEN NEW.access IS 'member' OR NEW.removed_at IS NOT NULL
    BEGIN
      DELETE FROM kin_recovery_codes WHERE org_id = NEW.org_id AND person_id = NEW.person_id;
    END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS kin_recovery_codes_person_gone
    AFTER DELETE ON kin_people
    BEGIN
      DELETE FROM kin_recovery_codes WHERE org_id = OLD.org_id AND person_id = OLD.person_id;
    END`;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_recovery_limit (
    org_id TEXT PRIMARY KEY NOT NULL REFERENCES kin_orgs(org_id) ON DELETE CASCADE,
    window_start INTEGER NOT NULL,
    failures INTEGER NOT NULL,
    locked_until INTEGER NOT NULL
  )`;
});
