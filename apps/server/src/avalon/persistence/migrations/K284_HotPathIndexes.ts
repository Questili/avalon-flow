import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Indexes for reads that run on every turn or sweep, so their cost follows what is open now
 * rather than everything the company ever recorded.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Who holds what (`peopleRead.loads`): open work only, already grouped by holder.
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_records_open_work_load
    ON avalon_records (org_id, owner_kind, owner_id, due_at, json_extract(fields_json, '$.size'))
    WHERE register_id = 'work' AND state NOT IN ('done', 'dropped')`;
  // A turn's own events (by org and wake-up, often agent too): without it a read naming the
  // agent walks that agent's whole history through `idx_avalon_events_queue`.
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_events_org_wakeup
    ON avalon_events (org_id, wakeup_id, agent_id)`;
});
