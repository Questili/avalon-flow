import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Which columns each version of a Space keeps its details in. Versions published until now never said,
 * but until now a column that left came back only while it was the newest of its kind, so when each one
 * left tells it. Going back to an older one changes that from here on: it is kept as it is today.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [had] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_engine_versions')
    WHERE name = 'columns'`;
  if (had !== undefined) return;
  yield* sql`ALTER TABLE avalon_engine_versions ADD COLUMN columns TEXT`;
  yield* sql`ALTER TABLE avalon_engine_fields ADD COLUMN had_left_at INTEGER`;
  yield* sql`UPDATE avalon_engine_fields SET had_left_at = retired_at`;
});
