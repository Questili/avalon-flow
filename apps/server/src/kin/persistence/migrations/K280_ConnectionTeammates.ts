import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Adds a per-connection switch (`teammates_allowed`, on by default) so owners can close an entire
 * company remote connection to owner-level asks only. Safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(kin_connections)`;
  if (columns.some(({ name }) => name === "teammates_allowed")) return;
  yield* sql`ALTER TABLE kin_connections ADD COLUMN teammates_allowed INTEGER NOT NULL DEFAULT 1`;
});
