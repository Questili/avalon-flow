import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Feeds took bank mail over, a statement's password is typed once, no agent makes a live figure. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE IF EXISTS avalon_bank_senders`;
  yield* sql`DROP TABLE IF EXISTS avalon_statement_passwords`;
  yield* sql`DROP TABLE IF EXISTS avalon_statement_password_budget`;
  // Set aside until someone said the address was the bank's, which nobody can say now.
  yield* sql`DELETE FROM avalon_bank_alerts WHERE outcome = 'held'`;
  // Live figures' programs: their messages keep a reference and one plain sentence.
  yield* sql`DELETE FROM avalon_turn_figures WHERE kind = 'ui'`;
});
