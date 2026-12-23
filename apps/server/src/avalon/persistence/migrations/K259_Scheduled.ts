import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [zone] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_schedules') WHERE name = 'scheduled_zone'`;
  if (zone === undefined) yield* sql`ALTER TABLE avalon_schedules ADD COLUMN scheduled_zone TEXT`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_scheduled_memory (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    owner_person_id TEXT NOT NULL,
    chat_id TEXT,
    title TEXT NOT NULL,
    words TEXT NOT NULL,
    PRIMARY KEY (org_id, id)
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_scheduled_control (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    id TEXT NOT NULL,
    paused_at INTEGER,
    paused_by TEXT,
    paused_by_owner INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    deleted_at INTEGER,
    waiting_fire TEXT,
    waiting_until INTEGER,
    PRIMARY KEY (org_id, id)
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_scheduled_results (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    id TEXT NOT NULL,
    fire_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    reason TEXT,
    counts_as_failure INTEGER NOT NULL,
    PRIMARY KEY (org_id, id, fire_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_scheduled_results_recent
    ON avalon_scheduled_results(org_id, id, at DESC, fire_id DESC)`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_scheduled_admissions (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    fire_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    day TEXT NOT NULL,
    PRIMARY KEY (org_id, fire_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_scheduled_admissions_day
    ON avalon_scheduled_admissions(org_id, person_id, day)`;
});
