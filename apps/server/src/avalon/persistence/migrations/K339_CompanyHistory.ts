import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Every change of how the company is set up: the whole text after it, the ids behind the names in
 * that text, and what changed. The stored rows stay the truth; an entry is written once.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_company_files (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    number INTEGER NOT NULL,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('first', 'change', 'outside')),
    by_id TEXT,
    asked_id TEXT,
    undoes INTEGER,
    profile_rev INTEGER NOT NULL,
    changes_json TEXT NOT NULL,
    text TEXT NOT NULL,
    refs_json TEXT NOT NULL,
    PRIMARY KEY (org_id, number)
  ) STRICT, WITHOUT ROWID`;
});
