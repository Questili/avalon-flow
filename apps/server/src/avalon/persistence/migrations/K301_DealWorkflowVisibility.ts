import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A client can be unhidden without changing the deal revision. Require Sales visibility
  // for both at the instant of the win, before later changes can make it look eligible.
  yield* sql`DROP TRIGGER IF EXISTS avalon_process_event`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_process_event AFTER INSERT ON avalon_record_changes
    WHEN NEW.kind IN ('created','updated') AND NEW.coding_agent_key IS NULL
      AND EXISTS(SELECT 1 FROM avalon_space_processes WHERE org_id=NEW.org_id AND status='active')
      AND NOT EXISTS(SELECT 1 FROM avalon_process_runs WHERE org_id=NEW.org_id AND status='executing')
    BEGIN
      INSERT INTO avalon_process_runs(org_id,process_id,version,run_id,event_seq,status,due_at,created_at,updated_at)
      SELECT p.org_id,p.process_id,p.version,'event:'||NEW.seq,NEW.seq,'queued',NEW.at,NEW.at,NEW.at
      FROM avalon_records r JOIN avalon_space_processes p ON p.org_id=r.org_id AND p.source=r.register_id
      WHERE r.org_id=NEW.org_id AND r.record_id=NEW.record_id AND r.sensitive=0 AND r.confirmed=1
        AND (r.register_id <> 'deals' OR (
          NEW.actor_kind='person' AND NEW.via='owner' AND r.scope_id='dept:sales'
          AND EXISTS (SELECT 1 FROM avalon_records c WHERE c.org_id=r.org_id AND c.record_id=r.party_id
            AND c.register_id='clients' AND c.confirmed=1 AND c.sensitive=0 AND c.scope_id='dept:sales')))
        AND p.status='active'
        AND p.event=CASE NEW.kind WHEN 'created' THEN 'created' ELSE 'changed' END;
    END`;
});
