import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// T3's own Scheduled tasks list shows a native task to the owner and any paired device, so a
// private schedule (`private_to`) keeps its title and words here and the task says neither.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_schedules)`;
  if (!columns.some((column) => column.name === "private_words_json"))
    yield* sql`ALTER TABLE avalon_schedules ADD COLUMN private_words_json TEXT`;
  const [native] =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE name = 'scheduled_tasks' AND type = 'table'`;
  if (!native) return;
  yield* sql`UPDATE avalon_schedules SET private_words_json = (
      SELECT json_object('title', n.title, 'prompt', n.prompt) FROM scheduled_tasks n
      WHERE n.task_id = avalon_schedules.task_id)
    WHERE private_to IS NOT NULL AND private_words_json IS NULL`;
  yield* sql`UPDATE scheduled_tasks SET title = 'Private schedule', prompt = 'Private schedule'
    WHERE task_id IN (SELECT task_id FROM avalon_schedules WHERE private_words_json IS NOT NULL)`;
});
