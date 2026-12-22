import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Made in a turn that read someone's own mailbox, these stay theirs: a schedule (`private_to`),
// which anyone else sees only exists, whose it is and when it runs; and an event that turn made to
// wake another (a hand-off), whose turn is theirs too (`inheritCarried`). A turn private only by
// what its history holds is marked so (`from_history`).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_schedules)`;
  if (!columns.some((column) => column.name === "private_to"))
    yield* sql`ALTER TABLE avalon_schedules ADD COLUMN private_to TEXT`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_private_events (
    org_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    PRIMARY KEY (org_id, event_id)
  )`;
  const turns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_private_turns)`;
  if (!turns.some((column) => column.name === "from_history"))
    yield* sql`ALTER TABLE avalon_private_turns ADD COLUMN from_history INTEGER NOT NULL DEFAULT 0`;
});
