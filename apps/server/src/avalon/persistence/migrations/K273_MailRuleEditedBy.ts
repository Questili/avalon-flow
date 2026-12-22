import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Records who last edited a mail rule so runs attribute the words to the editor, not the setter. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_mail_rules)`;
  if (!columns.some(({ name }) => name === "edited_by"))
    yield* sql`ALTER TABLE avalon_mail_rules ADD COLUMN edited_by TEXT`;
});
