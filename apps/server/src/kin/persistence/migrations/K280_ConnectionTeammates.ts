import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A company connection's teammates: the per-connection switch (`teammates_allowed`, on by
 * default), who a Confirm card was held for (`asked_by`, `teammate_held` on the ask), and the
 * owner's notice that a tool choice lapsed, kept for clients to show in their language
 * (`tool_lapsed_json`). Each column is added only if missing, so it is safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const has = (table: string) =>
    sql<{ name: string }>`PRAGMA table_info(${sql.literal(table)})`.pipe(
      Effect.map((columns) => new Set(columns.map(({ name }) => name))),
    );
  const connections = yield* has("kin_connections");
  if (!connections.has("teammates_allowed"))
    yield* sql`ALTER TABLE kin_connections ADD COLUMN teammates_allowed INTEGER NOT NULL DEFAULT 1`;
  const asks = yield* has("kin_connection_asks");
  if (!asks.has("teammate_held"))
    yield* sql`ALTER TABLE kin_connection_asks ADD COLUMN teammate_held INTEGER NOT NULL DEFAULT 0`;
  if (!asks.has("asked_by")) yield* sql`ALTER TABLE kin_connection_asks ADD COLUMN asked_by TEXT`;
  const messages = yield* has("kin_messages");
  if (!messages.has("tool_lapsed_json"))
    yield* sql`ALTER TABLE kin_messages ADD COLUMN tool_lapsed_json TEXT`;
});
