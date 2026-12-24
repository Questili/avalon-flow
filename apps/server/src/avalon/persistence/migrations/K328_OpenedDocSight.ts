import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Who could see a doc before an owner opened it, and after: Undo puts back exactly the first, and
 * only while the doc is still the second. Null on every other change of a file.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{
    name: string;
  }>`SELECT name FROM pragma_table_info('avalon_file_changes')`;
  if (!columns.some((column) => column.name === "doc_sight_json"))
    yield* sql`ALTER TABLE avalon_file_changes ADD COLUMN doc_sight_json TEXT`;
});
