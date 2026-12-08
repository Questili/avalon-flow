import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Kin's line that someone now manages a group carries their name, so clients can translate it. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(kin_messages)`;
  if (!columns.some(({ name }) => name === "group_manager_json"))
    yield* sql`ALTER TABLE kin_messages ADD COLUMN group_manager_json TEXT`;
});
