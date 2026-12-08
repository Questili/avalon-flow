import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The turn that posted an agent's message, kept on the message: Kin's own cards, which borrow a
 * turn's thread to post, name none, so they never read as that turn's work. `source_wakeup_id`
 * stays the clients' grouping key. Old messages take their thread's turn of the time, once.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [present] =
    yield* sql`SELECT 1 FROM pragma_table_info('kin_messages') WHERE name = 'posting_wakeup_id'`;
  if (present !== undefined) return;
  yield* sql`ALTER TABLE kin_messages ADD COLUMN posting_wakeup_id TEXT`;
  yield* sql`CREATE INDEX kin_wakeups_thread_started_backfill
    ON kin_wakeups(org_id, agent_id, thread_id, started_at)`;
  yield* sql`UPDATE kin_messages SET posting_wakeup_id = COALESCE(source_wakeup_id, (
      SELECT w.wakeup_id FROM kin_wakeups w
      WHERE w.org_id = kin_messages.org_id AND w.agent_id = kin_messages.author_agent_id
        AND w.thread_id = kin_messages.author_thread_id
        AND kin_messages.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', w.started_at / 1000.0, 'unixepoch')
      ORDER BY w.started_at DESC, w.wakeup_id DESC LIMIT 1))
    WHERE author_kind = 'agent' AND message_id NOT LIKE 'kin-server-post:%'`;
  yield* sql`DROP INDEX kin_wakeups_thread_started_backfill`;
  yield* sql`CREATE INDEX idx_kin_messages_posting_wakeup
    ON kin_messages(org_id, posting_wakeup_id) WHERE posting_wakeup_id IS NOT NULL`;
});
