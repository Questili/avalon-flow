import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_reactions)`;
  if (!columns.some(({ name }) => name === "source_wakeup_id"))
    yield* sql`ALTER TABLE avalon_reactions ADD COLUMN source_wakeup_id TEXT`;
  yield* sql`UPDATE avalon_events SET state = 'expired' WHERE tag = 'resume' AND state IN ('queued', 'claimed')`;
});
