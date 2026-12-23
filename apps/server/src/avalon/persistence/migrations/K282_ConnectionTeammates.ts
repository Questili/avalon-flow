import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Company-connection teammate columns: the per-connection switch, who a card was held for and
 * why (teammate or shared chat), and the owner's lapsed-tool notice for clients to translate.
 * Each column is added only if missing, so it is safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const has = (table: string) =>
    sql<{ name: string }>`PRAGMA table_info(${sql.literal(table)})`.pipe(
      Effect.map((columns) => new Set(columns.map(({ name }) => name))),
    );
  const connections = yield* has("avalon_connections");
  if (!connections.has("teammates_allowed"))
    yield* sql`ALTER TABLE avalon_connections ADD COLUMN teammates_allowed INTEGER NOT NULL DEFAULT 1`;
  const asks = yield* has("avalon_connection_asks");
  if (!asks.has("teammate_held"))
    yield* sql`ALTER TABLE avalon_connection_asks ADD COLUMN teammate_held INTEGER NOT NULL DEFAULT 0`;
  if (!asks.has("asked_by"))
    yield* sql`ALTER TABLE avalon_connection_asks ADD COLUMN asked_by TEXT`;
  if (!asks.has("shared_held"))
    yield* sql`ALTER TABLE avalon_connection_asks ADD COLUMN shared_held INTEGER NOT NULL DEFAULT 0`;
  const messages = yield* has("avalon_messages");
  if (!messages.has("tool_lapsed_json"))
    yield* sql`ALTER TABLE avalon_messages ADD COLUMN tool_lapsed_json TEXT`;
});
