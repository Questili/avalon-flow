import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_chats)`;
  if (!columns.some(({ name }) => name === "default_answerer"))
    yield* sql`ALTER TABLE avalon_chats ADD COLUMN default_answerer INTEGER NOT NULL DEFAULT 1`;
});
