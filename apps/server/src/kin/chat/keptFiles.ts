import type { KinChatId, KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { KIN_ATTACHMENT_ID_PREFIX } from "./attachmentIds.ts";

/**
 * Which chat files a clear may delete is decided the other way round from a list of holders: a
 * file's bytes go only when no row that stays names it, by its id or by a path holding its id, in
 * any text column of any table. A row naming a file it doesn't need keeps it too; nothing that
 * needs one loses it.
 */

/** Tables that name every candidate by construction, so they never keep one. */
const NOT_HOLDERS = new Set(["kin_kept_files"]);

/** Declared types that can't hold text: SQLite keeps text only in a column of another affinity. */
const NUMERIC = /^(INTEGER|INT|REAL|NUMERIC|BOOLEAN|DOUBLE|FLOAT)$/i;

export type FileMentions = ReadonlyMap<string, ReadonlyArray<string>>;

/**
 * For each of `ids`, the `table.column`s whose stored text names it. `tables` "kin" reads only
 * Kin's own tables; "all" also reads T3's, leaving out the rows of threads that are deleted.
 * Another company's rows never keep a file: its bytes would outlive the clear for them to read.
 */
export const fileMentions = Effect.fn("KinKeptFiles.fileMentions")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
  tables: "kin" | "all",
) {
  const found = new Map<string, Set<string>>();
  if (ids.length === 0) return new Map() as FileMentions;
  const sql = yield* SqlClient.SqlClient;
  const wanted = [...new Set(ids.map((id) => id.toLowerCase()))];
  const schema = yield* sql<{ name: string; ddl: string | null }>`SELECT name, sql AS ddl
    FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`;
  const deletedThreads = schema.some(
    (table) => table.name === "orchestration_v2_projection_threads",
  )
    ? sql`(SELECT thread_id FROM orchestration_v2_projection_threads WHERE deleted_at IS NOT NULL)`
    : undefined;
  const like = `%${KIN_ATTACHMENT_ID_PREFIX}%`;
  // Chat uploads all carry the prefix; any id that doesn't is looked for by itself.
  const odd = wanted.filter((id) => !id.startsWith(KIN_ATTACHMENT_ID_PREFIX));
  const names = (column: string) =>
    sql.or([
      sql`${sql(column)} LIKE ${like}`,
      ...odd.map((id) => sql`instr(lower(CAST(${sql(column)} AS TEXT)), ${id}) > 0`),
    ]);
  for (const table of schema) {
    if (NOT_HOLDERS.has(table.name)) continue;
    if (tables === "kin" && !table.name.startsWith("kin_")) continue;
    // A virtual table's text is in its shadow tables, which are read as tables of their own.
    if (/^\s*CREATE\s+VIRTUAL/i.test(table.ddl ?? "")) continue;
    const columns = yield* sql<{ name: string; type: string }>`SELECT name, type
      FROM pragma_table_info(${table.name})`;
    const own = new Set(columns.map((column) => column.name));
    const ours = own.has("org_id") ? sql`org_id = ${orgId}` : sql`1 = 1`;
    const live =
      deletedThreads === undefined
        ? sql`1 = 1`
        : own.has("thread_id")
          ? sql`(thread_id IS NULL OR thread_id NOT IN ${deletedThreads})`
          : table.name === "orchestration_events" && own.has("stream_id")
            ? sql`stream_id NOT IN ${deletedThreads}`
            : sql`1 = 1`;
    for (const column of columns) {
      if (NUMERIC.test(column.type.trim())) continue;
      const rows = yield* sql<{ text: string }>`SELECT CAST(${sql(column.name)} AS TEXT) AS text
        FROM ${sql(table.name)}
        WHERE ${names(column.name)} AND ${ours} AND ${live}`;
      for (const row of rows) {
        const text = row.text.toLowerCase();
        for (const id of wanted)
          if (text.includes(id)) {
            const at = found.get(id) ?? new Set<string>();
            at.add(`${table.name}.${column.name}`);
            found.set(id, at);
          }
      }
      yield* Effect.yieldNow;
    }
  }
  const mentions: FileMentions = new Map([...found].map(([id, at]) => [id, [...at].toSorted()]));
  return mentions;
});

/**
 * Before a chat's messages go, the name and type of each file they carry, so a file a business
 * row still names keeps them. Rows of files the clear then deletes go with the bytes.
 */
export const keepFileNames = (
  sql: SqlClient.SqlClient,
  input: { readonly orgId: KinOrgId; readonly chatId: KinChatId; readonly keptAtMs: number },
) => sql`INSERT OR IGNORE INTO kin_kept_files
    (attachment_id, org_id, name, mime_type, size_bytes, kept_at)
  SELECT a.attachment_id, a.org_id,
    COALESCE(json_extract(j.value, '$.name'), 'file'),
    COALESCE(json_extract(j.value, '$.mimeType'), 'application/octet-stream'),
    json_extract(j.value, '$.sizeBytes'), ${input.keptAtMs}
  FROM kin_message_attachments a
  JOIN kin_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
  JOIN json_each(COALESCE(m.attachments_json, '[]')) j
    ON json_extract(j.value, '$.id') = a.attachment_id
  WHERE a.org_id = ${input.orgId} AND a.chat_id = ${input.chatId}
  GROUP BY a.attachment_id`;

/** Drops the kept names of files whose bytes a clear deletes. */
export const forgetFileNames = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
) =>
  ids.length === 0
    ? Effect.void
    : sql`DELETE FROM kin_kept_files WHERE org_id = ${orgId}
        AND lower(attachment_id) IN ${sql.in(ids.map((id) => id.toLowerCase()))}`.pipe(
        Effect.asVoid,
      );
