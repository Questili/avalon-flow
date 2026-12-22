import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_people)`;
  // Only owner-entered names were stored in github_login before this migration.
  if (!columns.some((column) => column.name === "github_login_pending"))
    yield* sql`ALTER TABLE avalon_people ADD COLUMN github_login_pending TEXT`;
});
