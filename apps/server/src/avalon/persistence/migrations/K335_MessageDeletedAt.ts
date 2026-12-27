import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Records when a person deleted their own posted chat message so tombstones keep an audit timestamp. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_messages)`;
  if (!columns.some((column) => column.name === "deleted_at")) {
    yield* sql`ALTER TABLE avalon_messages ADD COLUMN deleted_at TEXT`;
  }
});
