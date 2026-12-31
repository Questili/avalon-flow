import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The teammate who connected a service, who uses it until an owner opens it to everyone. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_connections)`;
  if (!columns.some(({ name }) => name === "open_to_person"))
    yield* sql`ALTER TABLE avalon_connections ADD COLUMN open_to_person TEXT`;
});
