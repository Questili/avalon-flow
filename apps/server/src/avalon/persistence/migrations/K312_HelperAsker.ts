import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A helper started for one asker in a group works with that person's own access (`for_person_id`),
// not with what everyone behind the turn holds.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_helper_batches)`;
  if (!columns.some((column) => column.name === "for_person_id"))
    yield* sql`ALTER TABLE avalon_helper_batches ADD COLUMN for_person_id TEXT`;
});
