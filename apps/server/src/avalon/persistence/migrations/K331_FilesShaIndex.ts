import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What the Files sweep and the Space feeds look up on every pass, so neither reads a whole table. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_files_sha
    ON avalon_files (org_id, sha256) WHERE sha256 IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_file_changes_before_sha
    ON avalon_file_changes (org_id, before_sha, at) WHERE before_sha IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_file_changes_after_sha
    ON avalon_file_changes (org_id, after_sha, at) WHERE after_sha IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_file_changes_at ON avalon_file_changes (org_id, at)`;
  const [had] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_arrivals')
    WHERE name = 'feeds_done'`;
  // Marked on the mail, not as a time per feed: mail that wouldn't read at first gets its sender
  // long after it was noticed, and a time already passed would leave it out.
  if (had === undefined)
    yield* sql`ALTER TABLE avalon_arrivals ADD COLUMN feeds_done INTEGER NOT NULL DEFAULT 0
      CHECK (feeds_done IN (0, 1))`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_arrivals_for_feeds
    ON avalon_arrivals (org_id, from_address) WHERE feeds_done = 0 AND received_at IS NOT NULL`;
});
