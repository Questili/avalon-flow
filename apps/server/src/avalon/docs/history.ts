import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The number a doc's next change takes, so what is stamped with it is written first. */
export const nextChangeSeq = Effect.fn("AvalonDocsStore.nextChangeSeq")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) + 1 AS seq
    FROM sqlite_sequence WHERE name = 'avalon_doc_changes'`;
  return row?.seq ?? 1;
});
