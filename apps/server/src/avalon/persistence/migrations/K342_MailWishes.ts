import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What a person asked to hear about from their own mailbox (`triggers/mailWish.ts`). */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_schedules)`;
  if (!columns.some((column) => column.name === "own_mail_json"))
    yield* sql`ALTER TABLE avalon_schedules ADD COLUMN own_mail_json TEXT`;
});
