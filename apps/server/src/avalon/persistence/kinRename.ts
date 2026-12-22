import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

const OLD_NAME = /(?<![A-Za-z])kin(?=_)|(?<=_)kin(?![A-Za-z])/g;
const renamed = (text: string) => text.replace(OLD_NAME, "avalon");
const isOld = (text: string) => renamed(text) !== text;

/**
 * A database from before Kin became Avalon keeps its rows and gets the new names. This runs before
 * the migrations, which all speak of `avalon_*`. SQLite rewrites foreign keys and a search table's
 * shadow tables with their table. Indexes and triggers can't be renamed, so they are made again.
 */
export const renameKinTables = Effect.fn("AvalonMigrations.renameKinTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const histories = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name IN ('kin_sql_migrations', 'avalon_sql_migrations')`;
  if (!histories.some(({ name }) => name === "kin_sql_migrations")) return;
  if (histories.length > 1) {
    return yield* new Migrator.MigrationError({
      kind: "BadState",
      message:
        "This database holds both the old Kin tables and Avalon's. An older build ran on it after the update. Restore the backup taken before the update.",
    });
  }
  yield* Effect.gen(function* () {
    const parts = (yield* sql<{ type: string; name: string; sql: string }>`SELECT type, name, sql
      FROM sqlite_schema WHERE type IN ('index', 'trigger') AND sql IS NOT NULL`).filter(
      (part) => isOld(part.name) || isOld(part.sql),
    );
    for (const { type, name } of parts)
      yield* type === "index" ? sql`DROP INDEX ${sql(name)}` : sql`DROP TRIGGER ${sql(name)}`;
    const tables = yield* sql<{ name: string }>`SELECT name FROM pragma_table_list
      WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite!_%' ESCAPE '!'`;
    const columns = yield* sql<{ table: string; name: string }>`SELECT t.name AS "table", c.name
      FROM pragma_table_list t, pragma_table_info(t.name) c
      WHERE t.schema = 'main' AND t.type = 'table' AND c.name LIKE '%kin%'`;
    for (const column of columns)
      if (isOld(column.name))
        yield* sql`ALTER TABLE ${sql(column.table)}
          RENAME COLUMN ${sql(column.name)} TO ${sql(renamed(column.name))}`;
    for (const { name } of tables)
      if (isOld(name)) yield* sql`ALTER TABLE ${sql(name)} RENAME TO ${sql(renamed(name))}`;
    for (const part of parts) yield* sql.unsafe(renamed(part.sql));
  }).pipe(sql.withTransaction);
});
