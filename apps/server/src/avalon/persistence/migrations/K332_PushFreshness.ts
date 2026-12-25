import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [revision] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_push_sent')
    WHERE name = 'source_revision'`;
  if (revision === undefined)
    yield* sql`ALTER TABLE avalon_push_sent ADD COLUMN source_revision INTEGER`;

  // The person's badge outlives any individual push, including retention of the last topic.
  const [version] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_push_rings')
    WHERE name = 'badge_version'`;
  if (version === undefined)
    yield* sql`ALTER TABLE avalon_push_rings ADD COLUMN badge_version INTEGER NOT NULL DEFAULT 0`;
});
