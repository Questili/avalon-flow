import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const AT_ONCE = 2000;

/** Writes many rows with one statement for each two thousand, in the order given. */
export const insertMany = Effect.fn("SpaceMovein.insertMany")(function* (
  into: string,
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const text = `INSERT INTO ${into} (${columns.join(", ")})
    SELECT ${columns.map((_, at) => `value ->> ${at}`).join(", ")} FROM json_each(?) ORDER BY key`;
  for (let at = 0; at < rows.length; at += AT_ONCE)
    yield* sql.unsafe(text, [encodeJson(rows.slice(at, at + AT_ONCE))]);
});
