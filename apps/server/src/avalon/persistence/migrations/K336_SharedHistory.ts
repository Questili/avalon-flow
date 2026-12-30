import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Marks doc versions and Space changes kept to owners when written; prior rows stay 0. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const table of ["avalon_doc_versions", "avalon_engine_changes"] as const) {
    const [has] = yield* sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = 'owner_only'`;
    if (!has)
      yield* sql`ALTER TABLE ${sql.literal(table)} ADD COLUMN owner_only INTEGER NOT NULL DEFAULT 0`;
  }
});
