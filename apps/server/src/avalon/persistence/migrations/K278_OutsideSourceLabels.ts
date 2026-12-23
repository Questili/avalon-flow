import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const addColumn = Effect.fn("K278.addColumn")(function* (
  table: string,
  column: string,
  type: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(${sql.literal(table)})`;
  if (columns.some(({ name }) => name === column)) return;
  yield* sql`ALTER TABLE ${sql.literal(table)} ADD COLUMN ${sql.literal(column)} ${sql.literal(type)}`;
});

/**
 * Stamps what an outside-reading turn saved (memory items, doc versions, record comments), and
 * records the change sequence at which a person's own edit cleared a record's outside-read label.
 * Old rows stay NULL; safe to run twice.
 */
export default Effect.gen(function* () {
  yield* addColumn("avalon_memory_labels", "outside_source", "TEXT");
  yield* addColumn("avalon_doc_versions", "outside_source", "TEXT");
  yield* addColumn("avalon_record_comments", "outside_source", "TEXT");
  yield* addColumn("avalon_records", "outside_cleared_seq", "INTEGER");
});
