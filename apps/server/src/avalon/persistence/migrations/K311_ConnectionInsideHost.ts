import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The one host inside the owner's own network an owner allowed a connection to reach. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_connections)`;
  if (!columns.some(({ name }) => name === "inside_host"))
    yield* sql`ALTER TABLE avalon_connections ADD COLUMN inside_host TEXT`;
});
