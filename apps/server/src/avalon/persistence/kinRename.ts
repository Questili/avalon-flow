import * as NodeServices from "@effect/platform-node/NodeServices";
import { STORED_ID } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../shortHash.ts";

const OLD_NAME = /(?<![A-Za-z])kin(?=_)|(?<=_)kin(?![A-Za-z])/g;
const renamed = (text: string) => text.replace(OLD_NAME, "avalon");
const isOld = (text: string) => renamed(text) !== text;

/** What saved text may say in the old spelling and only today's is read now. */
const OLD_TEXT = [
  // A figure's or a playbook's block, by its fence.
  /(?<=^ {0,3}(?:`{3,}|~{3,})[ \t]*)kin(?=_(?:chart|visual|ui)\b|[ \t\r]*$)/gm,
  // A link into the app, whose company is always the default one, and an invite's.
  new RegExp(
    String.raw`(?<=\/)kin(?=\/(?:[^/\s"'<>()]+\/${STORED_ID.defaultOrg}(?![\w-])|invite#))`,
    "g",
  ),
  // What a visual's page calls, and where it loads its libraries from.
  /(?<=\/api\/)kin(?=\/visual-lib\/)/g,
  /(?<![\w$.-])kin(?=\??\.(?:token|dark|reducedMotion|colors|onTheme|echartsTheme|echarts|mermaid|save)\b)/g,
  /(?<=\bwindow\??\.|\btypeof )kin\b/g,
];
const renamedText = (text: string) =>
  OLD_TEXT.reduce((now, old) => now.replace(old, "avalon"), text).replace(
    /\bKin(?= couldn't post it for a reason| doesn't recognise)/g,
    "Avalon Flow",
  );

const TEXT_COLUMNS = [
  ["avalon_messages", "body"],
  ["avalon_doc_versions", "body"],
  ["avalon_process_versions", "body"],
  ["avalon_record_comments", "body"],
  ["avalon_records", "notes"],
  ["avalon_records", "fields_json"],
  ["avalon_search", "body"],
  ["avalon_held_posts", "body"],
  ["avalon_lead_deliveries", "fallback_body"],
] as const;

/** The pages of visuals beside the database. A doc finds its own by their hash. */
const renamePages = Effect.fn("AvalonMigrations.renameKinPages")(function* (dbFile: string) {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(path.dirname(dbFile), "attachments");
  if (!(yield* fs.exists(folder))) return;
  for (const name of yield* fs.readDirectory(folder)) {
    if (!name.startsWith(STORED_ID.attachmentDash) || !name.endsWith("-html.html")) continue;
    const file = path.join(folder, name);
    const page = yield* fs.readFileString(file);
    const now = renamedText(page);
    if (now !== page) {
      yield* fs.writeFileString(`${file}.renamed`, now, {
        mode: (yield* fs.stat(file)).mode & 0o777,
      });
      yield* fs.rename(`${file}.renamed`, file);
    }
    const hash = sha256Hex(now);
    yield* sql`UPDATE avalon_doc_files SET page_sha256 = ${hash}
      WHERE attachment_id = ${name.slice(0, -".html".length)} AND page_sha256 <> ${hash}`;
  }
});

/** Saved chats, docs and playbooks, so nothing has to read the old spelling again. */
const renameTexts = Effect.fn("AvalonMigrations.renameKinTexts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = new Set(
    (yield* sql<{ name: string }>`SELECT name FROM sqlite_schema WHERE type = 'table'`).map(
      ({ name }) => name,
    ),
  );
  for (const [table, column] of TEXT_COLUMNS) {
    if (!tables.has(table)) continue;
    const text = sql(column);
    const rows = yield* sql<{ id: number; text: string }>`SELECT rowid AS id, ${text} AS text
      FROM ${sql(table)} WHERE ${text} GLOB '*/kin/*' OR ${text} GLOB '*kin_*'
        OR ${text} GLOB '*[\`~]kin*' OR ${text} GLOB '*[\`~] kin*' OR ${text} GLOB '*Kin *'`;
    for (const row of rows) {
      const now = renamedText(row.text);
      if (now !== row.text)
        yield* sql`UPDATE ${sql(table)} SET ${text} = ${now} WHERE rowid = ${row.id}`;
    }
  }
  if (tables.has("avalon_orgs"))
    yield* sql`UPDATE avalon_orgs SET name = 'Avalon Flow' WHERE name = 'Kin'`;
  const [db] = yield* sql<{ file: string }>`SELECT file FROM pragma_database_list
    WHERE name = 'main'`;
  if (db?.file && tables.has("avalon_doc_files"))
    yield* renamePages(db.file).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          Effect.fail(
            new Migrator.MigrationError({ kind: "Failed", message: cause.message, cause }),
          ),
      }),
      Effect.provide(NodeServices.layer),
    );
});

/**
 * Converts a database from when Avalon was named Kin, once, before the migrations. Indexes and
 * triggers can't be renamed, so they are made again, last: rewriting a message must not count as
 * someone editing it. SQLite renames foreign keys and a search table's own tables by itself.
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
    yield* renameTexts();
    for (const part of parts) yield* sql.unsafe(renamed(part.sql));
  }).pipe(sql.withTransaction);
});
