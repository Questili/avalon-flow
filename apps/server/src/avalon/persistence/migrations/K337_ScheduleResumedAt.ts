import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Records when a paused schedule was resumed so skipped repeating slots do not run on drain, and
 * finds whose own a schedule is without reading every tool call: each look at the schedules asks.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_scheduled_control)`;
  if (!columns.some((column) => column.name === "resumed_at")) {
    yield* sql`ALTER TABLE avalon_scheduled_control ADD COLUMN resumed_at INTEGER`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_lead_tool_calls_key
    ON avalon_lead_tool_calls (org_id, call_key, wakeup_id)`;
});
