import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether Avalon's GitHub App can change each watched repo's default branch, as the last repo refresh
 * read it, and the id of the ruleset Avalon made there, the only protection Avalon ever removes.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_github_branch_guards (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    repo TEXT NOT NULL,
    branch TEXT NOT NULL,
    state TEXT NOT NULL,
    problem TEXT,
    by_avalon INTEGER NOT NULL DEFAULT 0,
    avalon_ruleset_id INTEGER,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, repo)
  )`;
});
