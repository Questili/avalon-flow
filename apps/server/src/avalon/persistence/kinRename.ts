import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

const OLD_NAME = /(?<![A-Za-z])kin(?=_)|(?<=_)kin(?![A-Za-z])/g;
const renamed = (text: string) => text.replace(OLD_NAME, "avalon");
const isOld = (text: string) => renamed(text) !== text;

/**
 * Avalon's own field names inside saved JSON. A quote in anyone's text is escaped there, so only a
 * field or a whole value matches.
 */
const JSON_NAMES = [
  {
    table: "avalon_events",
    column: "json",
    kind: "tag",
    is: "github",
    old: '"kin":',
    now: '"avalon":',
  },
  {
    table: "avalon_widgets",
    column: "state_json",
    kind: "type",
    is: "money_in_check",
    old: '"kinOnly"',
    now: '"avalonOnly"',
  },
] as const;

/**
 * Converts a database from when Avalon was named Kin, once, before the migrations: names only, never
 * what people or agents wrote, which is read in both spellings. Indexes and triggers can't be renamed,
 * so they are made again. SQLite renames foreign keys and a search table's own tables by itself.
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
    for (const { table, column, kind, is, old, now } of JSON_NAMES)
      if (tables.some(({ name }) => renamed(name) === table))
        yield* sql`UPDATE ${sql(table)} SET ${sql(column)} = replace(${sql(column)}, ${old}, ${now})
          WHERE ${sql(kind)} = ${is}`;
    for (const part of parts) yield* sql.unsafe(renamed(part.sql));
  }).pipe(sql.withTransaction);
});
