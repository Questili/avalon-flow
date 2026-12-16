import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const connections = yield* sql<{ name: string }>`PRAGMA table_info(kin_connections)`;
  if (!connections.some((column) => column.name === "confidential"))
    yield* sql`ALTER TABLE kin_connections ADD COLUMN confidential INTEGER NOT NULL DEFAULT 0`;
  const tools = yield* sql<{ name: string }>`PRAGMA table_info(kin_connection_tools)`;
  if (!tools.some((column) => column.name === "allowed_people"))
    yield* sql`ALTER TABLE kin_connection_tools ADD COLUMN allowed_people TEXT`;
});
