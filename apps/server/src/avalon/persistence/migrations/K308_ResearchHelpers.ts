import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Research helpers a lead's turn started (`avalon_helpers`): one row each, keyed by the turn, so a
// child of that turn's run is a helper by stored rows alone, and what each found outlives a
// restart. `avalon_helper_batches` holds the turn's one progress line and when it was answered.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_helper_batches (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    wakeup_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    chat_id TEXT,
    started_at INTEGER NOT NULL,
    deadline_at INTEGER NOT NULL,
    ended_at INTEGER,
    reported_at INTEGER,
    PRIMARY KEY (org_id, wakeup_id)
  ) WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_helpers (
    org_id TEXT NOT NULL,
    wakeup_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
    title TEXT NOT NULL,
    brief TEXT NOT NULL,
    task_id TEXT,
    child_thread_id TEXT,
    state TEXT NOT NULL DEFAULT 'starting'
      CHECK (state IN ('starting', 'running', 'done', 'failed', 'stopped', 'timed_out')),
    findings TEXT,
    ended_at INTEGER,
    PRIMARY KEY (org_id, wakeup_id, ordinal),
    FOREIGN KEY (org_id, wakeup_id) REFERENCES avalon_helper_batches(org_id, wakeup_id)
      ON DELETE CASCADE
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_helpers_child
    ON avalon_helpers (child_thread_id) WHERE child_thread_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_helper_batches_open
    ON avalon_helper_batches (org_id) WHERE reported_at IS NULL`;
});
