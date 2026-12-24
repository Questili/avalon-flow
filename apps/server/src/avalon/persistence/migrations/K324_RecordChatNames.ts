import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A chat about a record kept that record's name as whoever opened the chat saw it, and showed it to
 * everyone in it. The name is read for each person now, so what is kept says nothing of the record.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_chats SET title = 'Chat about a record'
    WHERE task_record_id IS NOT NULL OR team_id GLOB 'record:*' OR team_id GLOB 'invoice:*'`;
});
