import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{
    name: string;
  }>`SELECT name FROM pragma_table_info('avalon_wakeups')`;
  if (!columns.some(({ name }) => name === "reply_chat_id"))
    yield* sql`ALTER TABLE avalon_wakeups ADD COLUMN reply_chat_id TEXT`;
  yield* sql`UPDATE avalon_wakeups AS w SET reply_chat_id = COALESCE((
    SELECT json_extract(e.json, '$.chatId') FROM avalon_events e
    WHERE e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.wakeup_id = w.wakeup_id
      AND e.tag IN ('chat.message', 'widget.action', 'chat.reaction', 'record.changed', 'task.finished',
        'deferral.due', 'pulse', 'bills.read', 'github') AND json_valid(e.json)
      AND json_extract(e.json, '$.chatId') IS NOT NULL
    ORDER BY e.priority, e.received_at, e.event_id LIMIT 1
  ), (
    SELECT l.owner_chat_id FROM avalon_leads l WHERE l.org_id = w.org_id AND l.agent_id = w.agent_id
  )) WHERE w.status = 'running' AND w.reply_chat_id IS NULL`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_wakeups_running_chat
    ON avalon_wakeups(org_id, agent_id, reply_chat_id) WHERE status = 'running'`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_wakeups_running_thread
    ON avalon_wakeups(org_id, thread_id) WHERE status = 'running' AND thread_id IS NOT NULL`;
});
