import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Covering partial indexes for `AvalonOpen.settledWaiting` so checking whether a waiting card's
 * question settled never scans `avalon_questions`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_questions_org_widget_state
    ON avalon_questions (org_id, widget_id, state) WHERE widget_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_questions_org_raise_widget_state
    ON avalon_questions (org_id, raise_widget_id, state) WHERE raise_widget_id IS NOT NULL`;
});
