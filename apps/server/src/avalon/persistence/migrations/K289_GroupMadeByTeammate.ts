import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Who below the owner level made a group, if anyone. Every group before this one was made by the
 * owner level (only it could make groups), so the column starts empty.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_chats)`;
  if (!columns.some(({ name }) => name === "made_by_teammate_id"))
    yield* sql`ALTER TABLE avalon_chats ADD COLUMN made_by_teammate_id TEXT`;
});
