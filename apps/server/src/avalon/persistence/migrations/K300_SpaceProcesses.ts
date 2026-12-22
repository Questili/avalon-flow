import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_space_processes (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    process_id TEXT NOT NULL, space_id TEXT NOT NULL, person_id TEXT NOT NULL, agent_id TEXT NOT NULL,
    rev INTEGER NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','active','paused','removed')),
    source TEXT, event TEXT NOT NULL, next_at INTEGER, changed_at INTEGER NOT NULL,
    PRIMARY KEY(org_id, process_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_process_by_home ON avalon_space_processes(org_id,person_id,space_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_process_by_source ON avalon_space_processes(org_id,status,event,source)`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_process_versions (
    org_id TEXT NOT NULL, process_id TEXT NOT NULL, version INTEGER NOT NULL,
    body TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(org_id,process_id,version),
    FOREIGN KEY(org_id,process_id) REFERENCES avalon_space_processes(org_id,process_id) ON DELETE CASCADE
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_process_runs (
    org_id TEXT NOT NULL, process_id TEXT NOT NULL, version INTEGER NOT NULL, run_id TEXT NOT NULL,
    event_seq INTEGER, review_rev INTEGER, status TEXT NOT NULL CHECK(status IN ('queued','executing','waiting','review','done','stopped','failed','skipped')),
    due_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    step INTEGER NOT NULL DEFAULT 0, checkpoint TEXT, question TEXT, outcome TEXT, figures TEXT,
    PRIMARY KEY(org_id,process_id,run_id),
    FOREIGN KEY(org_id,process_id,version) REFERENCES avalon_process_versions(org_id,process_id,version) ON DELETE CASCADE
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_process_work ON avalon_process_runs(org_id,status,due_at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_process_history ON avalon_process_runs(org_id,process_id,updated_at DESC)`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_process_owner_left AFTER UPDATE OF access,removed_at ON avalon_people
    WHEN NEW.removed_at IS NOT NULL OR NEW.access IS NOT OLD.access
    BEGIN
      UPDATE avalon_space_processes SET status='paused',rev=rev+1,next_at=NULL
        WHERE org_id=NEW.org_id AND person_id=NEW.person_id AND status='active';
    END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_process_chief_paused AFTER UPDATE OF paused_at,retired_at ON avalon_agents
    WHEN NEW.paused_at IS NOT NULL OR NEW.retired_at IS NOT NULL
    BEGIN
      UPDATE avalon_space_processes SET status='paused',rev=rev+1,next_at=NULL
        WHERE org_id=NEW.org_id AND agent_id=NEW.agent_id AND status='active';
    END`;
  // Enqueue in the Work commit, including bulk writes. The executing marker only exists
  // inside the effect transaction: writes caused by a process cannot trigger a cycle.
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_process_event AFTER INSERT ON avalon_record_changes
    WHEN NEW.kind IN ('created','updated') AND NEW.coding_agent_key IS NULL
      AND EXISTS(SELECT 1 FROM avalon_space_processes WHERE org_id=NEW.org_id AND status='active')
      AND NOT EXISTS(SELECT 1 FROM avalon_process_runs WHERE org_id=NEW.org_id AND status='executing')
    BEGIN
      INSERT INTO avalon_process_runs(org_id,process_id,version,run_id,event_seq,status,due_at,created_at,updated_at)
      SELECT p.org_id,p.process_id,p.version,'event:'||NEW.seq,NEW.seq,'queued',NEW.at,NEW.at,NEW.at
      FROM avalon_records r JOIN avalon_space_processes p ON p.org_id=r.org_id AND p.source=r.register_id
      WHERE r.org_id=NEW.org_id AND r.record_id=NEW.record_id AND r.sensitive=0 AND r.confirmed=1
        AND p.status='active'
        AND p.event=CASE NEW.kind WHEN 'created' THEN 'created' ELSE 'changed' END;
    END`;
});
