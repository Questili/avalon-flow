import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [had] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_engine_ids') WHERE name = 'repeat_of'`;
  if (!had) yield* sql`ALTER TABLE avalon_engine_ids ADD COLUMN repeat_of TEXT`;
});
