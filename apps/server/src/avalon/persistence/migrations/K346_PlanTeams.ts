import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Companies that were already a team when agents for more than one person began to need the
 * company's own key (`people/companyKey.ts`). Written here once, from who is there on the day of
 * the update, so no later start, update or restored backup can tell it wrong. A company that starts
 * after this has no row.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_plan_teams (org_id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`;
  yield* sql`INSERT OR IGNORE INTO avalon_plan_teams (org_id)
    SELECT org_id FROM avalon_people WHERE removed_at IS NULL GROUP BY org_id HAVING COUNT(*) > 1`;
});
