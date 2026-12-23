import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** A leave's first day, beside `away_until`; null, as on every leave already set, is from now. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('avalon_people')`;
  if (!columns.some((column) => column.name === "away_from"))
    yield* sql`ALTER TABLE avalon_people ADD COLUMN away_from TEXT`;
});
