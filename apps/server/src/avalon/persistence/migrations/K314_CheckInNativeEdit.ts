import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// T3's Scheduled Tasks screen can move or re-enable a check-in directly. The native
// updated_at also advances when the scheduler skips a missed slot, so only capture edits.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_schedules)`;
  if (!columns.some((column) => column.name === "native_edit_at"))
    yield* sql`ALTER TABLE avalon_schedules ADD COLUMN native_edit_at INTEGER`;
  const [native] =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE name='scheduled_tasks' AND type='table'`;
  if (!native) return;
  // Rebuilding T3’s scheduled_tasks drops this trigger. Recreate it when upgrading those hosts.
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_check_in_native_edit
    AFTER UPDATE OF schedule_json, enabled ON scheduled_tasks
    WHEN NEW.schedule_json IS NOT OLD.schedule_json OR (OLD.enabled=0 AND NEW.enabled=1)
    BEGIN
      UPDATE avalon_schedules SET native_edit_at=CAST(ROUND(unixepoch(NEW.updated_at,'subsec')*1000) AS INTEGER)
        WHERE task_id=NEW.task_id AND check_in=1 AND deleted_at IS NULL
          AND (NEW.schedule_json IS NOT OLD.schedule_json OR pending_enabled IS NULL);
    END`;
});
