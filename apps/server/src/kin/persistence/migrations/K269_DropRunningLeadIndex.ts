import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The claim's insert now holds the agent's turn bound itself; K268 keeps chat and thread apart. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP INDEX IF EXISTS idx_kin_wakeups_running_lead`;
});
