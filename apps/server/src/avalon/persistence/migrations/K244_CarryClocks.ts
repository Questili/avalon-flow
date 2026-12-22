import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [existing] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_wakeups')
    WHERE name = 'last_request_avalon_at'`;
  if (existing !== undefined) return;
  yield* sql`ALTER TABLE avalon_wakeups ADD COLUMN last_request_avalon_at INTEGER`;
});
