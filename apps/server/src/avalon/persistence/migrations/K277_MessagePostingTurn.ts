import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The turn that posted an agent's message, kept on the message: Avalon's own cards, which borrow a
 * turn's thread to post, name none, so they never read as that turn's work. `source_wakeup_id`
 * stays the clients' grouping key. Old messages are named once: by the turn they name, else, for
 * all but Avalon's own posts, by their thread's turn running when they were written.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [present] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_messages') WHERE name = 'posting_wakeup_id'`;
  if (present !== undefined) return;
  yield* sql`ALTER TABLE avalon_messages ADD COLUMN posting_wakeup_id TEXT`;
  yield* sql`UPDATE avalon_messages SET posting_wakeup_id = source_wakeup_id
    WHERE author_kind = 'agent' AND source_wakeup_id IS NOT NULL`;
  yield* sql`CREATE INDEX avalon_wakeups_thread_started_backfill
    ON avalon_wakeups(org_id, agent_id, thread_id, started_at, wakeup_id)`;
  // The thread's latest turn started by then, and only while it ran. The message's time is turned
  // into the turn's stored milliseconds, not the other way, so the index seeks the start.
  yield* sql`UPDATE avalon_messages SET posting_wakeup_id = (
      SELECT CASE WHEN w.ended_at IS NULL
          OR w.ended_at >= CAST(unixepoch(avalon_messages.created_at, 'subsec') * 1000 AS INTEGER)
        THEN w.wakeup_id END
      FROM avalon_wakeups w
      WHERE w.org_id = avalon_messages.org_id AND w.agent_id = avalon_messages.author_agent_id
        AND w.thread_id = avalon_messages.author_thread_id
        AND w.started_at <= CAST(unixepoch(avalon_messages.created_at, 'subsec') * 1000 AS INTEGER)
      ORDER BY w.started_at DESC, w.wakeup_id DESC LIMIT 1)
    WHERE author_kind = 'agent' AND posting_wakeup_id IS NULL
      AND message_id NOT LIKE 'kin-server-post:%' AND message_id NOT LIKE 'kin-held:%'
      AND message_id NOT LIKE 'kin-default-taken:%'`;
  yield* sql`DROP INDEX avalon_wakeups_thread_started_backfill`;
  yield* sql`CREATE INDEX idx_avalon_messages_posting_wakeup
    ON avalon_messages(org_id, posting_wakeup_id) WHERE posting_wakeup_id IS NOT NULL`;
});
