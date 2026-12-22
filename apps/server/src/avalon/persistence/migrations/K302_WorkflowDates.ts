import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Runs are pruned after 100 receipts. Keep the decision key, not the record or its fields.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_process_date_decisions (
    org_id TEXT NOT NULL, process_id TEXT NOT NULL, version INTEGER NOT NULL, run_id TEXT NOT NULL,
    PRIMARY KEY (org_id,process_id,version,run_id),
    FOREIGN KEY (org_id,process_id,version) REFERENCES avalon_process_versions(org_id,process_id,version) ON DELETE CASCADE
  ) WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_process_date_candidates (
    org_id TEXT NOT NULL, process_id TEXT NOT NULL, record_id TEXT NOT NULL,
    PRIMARY KEY (org_id,process_id,record_id),
    FOREIGN KEY (org_id,process_id) REFERENCES avalon_space_processes(org_id,process_id) ON DELETE CASCADE
  ) WITHOUT ROWID`;
  // Between daily passes reconsider just edited records, coalescing edits until the next tick.
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_process_date_edit AFTER INSERT ON avalon_record_changes
    WHEN NEW.kind IN ('created','updated') AND NEW.coding_agent_key IS NULL
      AND EXISTS (SELECT 1 FROM avalon_space_processes WHERE org_id=NEW.org_id AND status='active' AND event='date')
      AND NOT EXISTS (SELECT 1 FROM avalon_process_runs WHERE org_id=NEW.org_id AND status='executing')
    BEGIN
      INSERT INTO avalon_process_date_candidates(org_id,process_id,record_id)
      SELECT p.org_id,p.process_id,r.record_id FROM avalon_records r
        JOIN avalon_space_processes p ON p.org_id=r.org_id AND p.source=r.register_id
        WHERE r.org_id=NEW.org_id AND r.record_id=NEW.record_id AND p.status='active' AND p.event='date'
          AND (r.due_at IS NOT NULL OR r.date_at IS NOT NULL OR r.fields_json!='{}')
        ON CONFLICT DO NOTHING;
    END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_process_date_pause AFTER UPDATE OF status ON avalon_space_processes
    WHEN OLD.event='date' AND OLD.status='active' AND NEW.status!='active'
    BEGIN
      DELETE FROM avalon_process_date_candidates WHERE org_id=OLD.org_id AND process_id=OLD.process_id;
    END`;
});
