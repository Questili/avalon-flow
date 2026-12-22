import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Where a person's records and files opened from a chat show (null is beside the chat). */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql<{ name: string }>`PRAGMA table_info(avalon_people)`;
  if (!people.some((column) => column.name === "chat_opens_in"))
    yield* sql`ALTER TABLE avalon_people ADD COLUMN chat_opens_in TEXT NULL
      CHECK (chat_opens_in IN ('side', 'main'))`;
});
