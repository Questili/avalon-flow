import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A reminder without a record (e.g. a mailbox gap) has no kin_holds target.
// kin_pulse_facts carries a single shared handling, not each reader's return date.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_pulse_snoozes (
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    fact_key TEXT NOT NULL,
    set_at INTEGER NOT NULL,
    until_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, fact_key)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS kin_pulse_snoozes_due ON kin_pulse_snoozes(org_id, until_at)`;
});
