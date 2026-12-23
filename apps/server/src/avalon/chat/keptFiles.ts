import { type AvalonChatId, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AVALON_ATTACHMENT_ID_PREFIX, keptFileId } from "./attachmentIds.ts";
import { actorCanSeeChat } from "./memberAccess.ts";
import { memberReads } from "./sharing.ts";
import { filesHeldBySpaces } from "../spaceEngine/store/files.ts";
import { allLists } from "../work/registers.ts";

/**
 * A chat's file that outlives its chat keeps two things the chat held: its name and type, and
 * who could open it. The in-app clear keeps a file a business row names (`heldFiles`); the
 * host's `avalon chats clear-all` keeps every file, then sweeps those only chats and agents' old
 * conversations named (`fileMentions`), forgetting what it kept of them.
 */

/** Tables that name kept files by construction, so they never keep one. */
const NOT_HOLDERS = new Set(["avalon_kept_files", "avalon_kept_file_readers"]);

/**
 * T3's agent conversations: its projections, event logs and command receipts. The one-time clear
 * retires the old ones, and the files only they name. A table not listed here holds, so a new
 * T3 table keeps files until it is classed.
 */
const OLD_CONVERSATIONS = new Set([
  "orchestration_command_receipts",
  "orchestration_events",
  "orchestration_v2_command_receipts",
  "orchestration_v2_effect_outbox",
  "orchestration_v2_events",
  "orchestration_v2_legacy_imports",
  "orchestration_v2_message_cjk_search",
  "orchestration_v2_message_cjk_search_config",
  "orchestration_v2_message_cjk_search_data",
  "orchestration_v2_message_cjk_search_docsize",
  "orchestration_v2_message_cjk_search_idx",
  "orchestration_v2_message_search",
  "orchestration_v2_message_search_config",
  "orchestration_v2_message_search_data",
  "orchestration_v2_message_search_docsize",
  "orchestration_v2_message_search_idx",
  "orchestration_v2_projection_checkpoint_scopes",
  "orchestration_v2_projection_checkpoints",
  "orchestration_v2_projection_context_handoffs",
  "orchestration_v2_projection_context_transfers",
  "orchestration_v2_projection_messages",
  "orchestration_v2_projection_metadata",
  "orchestration_v2_projection_nodes",
  "orchestration_v2_projection_plans",
  "orchestration_v2_projection_provider_session_bindings",
  "orchestration_v2_projection_provider_sessions",
  "orchestration_v2_projection_provider_threads",
  "orchestration_v2_projection_provider_turns",
  "orchestration_v2_projection_run_attempts",
  "orchestration_v2_projection_runs",
  "orchestration_v2_projection_runtime_requests",
  "orchestration_v2_projection_subagents",
  "orchestration_v2_projection_thread_item_counts",
  "orchestration_v2_projection_threads",
  "orchestration_v2_projection_turn_item_counts",
  "orchestration_v2_projection_turn_item_ordinal_buckets",
  "orchestration_v2_projection_turn_items",
  "orchestration_v2_thread_launch_workflows",
  "orchestration_v2_turn_item_positions",
]);

/** Whether a row of `table` naming a file keeps it, for the one-time clear's sweep. */
export const fileHolder = (table: string) =>
  NOT_HOLDERS.has(table)
    ? ("never" as const)
    : OLD_CONVERSATIONS.has(table)
      ? ("old conversation" as const)
      : ("holds" as const);

/** Declared types that can't hold text: SQLite keeps text only in a column of another affinity. */
const NUMERIC = /^(INTEGER|INT|REAL|NUMERIC|BOOLEAN|DOUBLE|FLOAT)$/i;

export type FileMentions = {
  /** For each id a holding row names, the `table.column`s that name it. */
  readonly named: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Ids an old agent conversation names, whether or not a holding row does too. */
  readonly inOldConversations: ReadonlySet<string>;
};

/**
 * For each of `ids`, the `table.column`s whose stored text names it, by its id or a path holding
 * it, in any text column of any table in the database (`fileHolder` says which count). For the
 * host's one-time clear only: it reads the whole database.
 */
export const fileMentions = Effect.fn("AvalonKeptFiles.fileMentions")(function* (
  ids: ReadonlyArray<string>,
) {
  const found = new Map<string, Set<string>>();
  const inOldConversations = new Set<string>();
  if (ids.length === 0) return { named: new Map(), inOldConversations } satisfies FileMentions;
  const sql = yield* SqlClient.SqlClient;
  const wanted = [...new Set(ids.map(keptFileId))];
  const schema = yield* sql<{ name: string; ddl: string | null }>`SELECT name, sql AS ddl
    FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`;
  const like = `%${AVALON_ATTACHMENT_ID_PREFIX}%`;
  // Chat uploads all carry the prefix; any id that doesn't is looked for by itself.
  const odd = wanted.filter((id) => !id.startsWith(AVALON_ATTACHMENT_ID_PREFIX));
  const names = (column: string) =>
    sql.or([
      sql`${sql(column)} LIKE ${like}`,
      ...odd.map((id) => sql`instr(lower(CAST(${sql(column)} AS TEXT)), ${id}) > 0`),
    ]);
  for (const table of schema) {
    const holder = fileHolder(table.name);
    if (holder === "never") continue;
    // A virtual table's text is in its shadow tables, which are read as tables of their own.
    if (/^\s*CREATE\s+VIRTUAL/i.test(table.ddl ?? "")) continue;
    const columns = yield* sql<{ name: string; type: string }>`SELECT name, type
      FROM pragma_table_info(${table.name})`;
    for (const column of columns) {
      if (NUMERIC.test(column.type.trim())) continue;
      const rows = yield* sql<{ text: string }>`SELECT CAST(${sql(column.name)} AS TEXT) AS text
        FROM ${sql(table.name)} WHERE ${names(column.name)}`;
      for (const row of rows) {
        const text = row.text.toLowerCase();
        for (const id of wanted)
          if (text.includes(id)) {
            if (holder === "old conversation") {
              inOldConversations.add(id);
              continue;
            }
            const at = found.get(id) ?? new Set<string>();
            at.add(`${table.name}.${column.name}`);
            found.set(id, at);
          }
      }
      yield* Effect.yieldNow;
    }
  }
  return {
    named: new Map([...found].map(([id, at]) => [id, [...at].toSorted()])),
    inOldConversations,
  } satisfies FileMentions;
});

/**
 * The business rows that hold a stored file by its id, for the in-app clear of one chat: each a
 * lookup by id, never a read of every column. A doc's body is checked by the repository.
 */
export const heldFiles = Effect.fn("AvalonKeptFiles.heldFiles")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const wanted = sql.in([...new Set(ids)]);
  // oxlint-disable-next-line t3code/avalon-file-reads -- only whether a row still names the file, shown to no one.
  const rows = yield* sql<{ id: string }>`
    SELECT attachment_id AS id FROM avalon_doc_files WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT file_attachment_id FROM avalon_doc_versions
      WHERE org_id = ${orgId} AND file_attachment_id IN ${wanted}
    UNION SELECT attachment_id FROM avalon_bill_reads WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT attachment_id FROM avalon_bank_statements
      WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT attachment_id FROM avalon_picture_images
      WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT attachment_id FROM avalon_file_copies WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT attachment_id FROM avalon_record_comment_files
      WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT attachment_id FROM avalon_doc_comment_files
      WHERE org_id = ${orgId} AND attachment_id IN ${wanted}
    UNION SELECT avatar_attachment_id FROM avalon_people
      WHERE org_id = ${orgId} AND avatar_attachment_id IN ${wanted}
    UNION SELECT json_extract(profile_json, '$.logo.attachmentId') FROM avalon_company_profile
      WHERE org_id = ${orgId} AND json_extract(profile_json, '$.logo.attachmentId') IN ${wanted}
    UNION SELECT json_extract(media_json, '$.attachmentId') FROM avalon_social_posts
      WHERE org_id = ${orgId} AND json_extract(media_json, '$.attachmentId') IN ${wanted}`;
  const held = new Set(rows.map((row) => row.id));
  // Only a list's file fields hold files: each read over that list's entries, by its index.
  for (const list of (yield* allLists(orgId)).values())
    for (const field of list.fields.filter((one) => one.type === "file")) {
      const entries = yield* sql<{ id: string }>`SELECT v.value AS id
        FROM avalon_records r, json_each(r.fields_json, ${`$."${field.key}"`}) v
        WHERE r.org_id = ${orgId} AND r.register_id = ${list.id} AND v.value IN ${wanted}`;
      for (const entry of entries) held.add(entry.id);
    }
  for (const id of yield* filesHeldBySpaces(orgId, ids)) held.add(id);
  return held;
});

/**
 * Before a chat's messages go, keeps for each of `ids` on them its name and type, and who could
 * open it through the chat then: as `attachmentReadable` decides for a chat's file, a person
 * member who sees the chat and reads the message. Rules that don't come from the chat (a bill's
 * owner level, a doc's readers, pictures) stay as they are.
 */
export const keepFileAccess = Effect.fn("AvalonKeptFiles.keepFileAccess")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly ids: ReadonlyArray<string>;
  readonly keptAtMs: number;
}) {
  if (input.ids.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const wanted = sql.in([...new Set(input.ids)]);
  const named = yield* sql<{
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number | null;
  }>`SELECT a.attachment_id AS id, COALESCE(json_extract(j.value, '$.name'), 'file') AS name,
      COALESCE(json_extract(j.value, '$.mimeType'), 'application/octet-stream') AS "mimeType",
      json_extract(j.value, '$.sizeBytes') AS "sizeBytes"
    FROM avalon_message_attachments a
    JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
    JOIN json_each(COALESCE(m.attachments_json, '[]')) j
      ON json_extract(j.value, '$.id') = a.attachment_id
    WHERE a.org_id = ${input.orgId} AND a.chat_id = ${input.chatId} AND a.attachment_id IN ${wanted}
    GROUP BY a.attachment_id`;
  // A file put on a card (`attachCardFile`) has no name on its message.
  const unnamed = yield* sql<{ id: string }>`SELECT DISTINCT attachment_id AS id
    FROM avalon_message_attachments
    WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND attachment_id IN ${wanted}`;
  for (const file of [
    ...named,
    ...unnamed.map((one) => ({
      id: one.id,
      name: "file",
      mimeType: "application/octet-stream",
      sizeBytes: null,
    })),
  ])
    yield* sql`INSERT OR IGNORE INTO avalon_kept_files
        (attachment_id, org_id, name, mime_type, size_bytes, kept_at)
      VALUES (${keptFileId(file.id)}, ${input.orgId}, ${file.name}, ${file.mimeType},
        ${file.sizeBytes}, ${input.keptAtMs})`;
  const members = yield* sql<{ memberId: string; personId: string }>`SELECT member_id AS "memberId",
      person_id AS "personId" FROM avalon_chat_members
    WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND principal_kind = 'person'
      AND left_at IS NULL AND person_id IS NOT NULL`;
  const seeing: Array<{ memberId: string; personId: string }> = [];
  for (const member of members)
    if (
      yield* actorCanSeeChat(
        { _tag: "person", orgId: input.orgId, personId: AvalonPersonId.make(member.personId) },
        input.chatId,
      )
    )
      seeing.push(member);
  if (seeing.length === 0) return;
  // What sight of the chat rests on, for when its row is gone (`memberAccess.sightOf`).
  const [chat] = yield* sql<{ teamId: string | null; taskRecordId: string | null }>`SELECT
      team_id AS "teamId", task_record_id AS "taskRecordId" FROM avalon_chats
    WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}`;
  // The message `AvalonChatRepository.attachmentChat` answers with for each file.
  for (const id of new Set(input.ids)) {
    const [on] = yield* sql<{
      chatId: string;
      messageId: string;
      seq: number;
    }>`SELECT a.chat_id AS "chatId", a.message_id AS "messageId", m.seq AS seq
      FROM avalon_message_attachments a
      JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
      WHERE a.attachment_id = ${id} AND m.status <> 'deleted' LIMIT 1`;
    if (on === undefined || on.chatId !== input.chatId) continue;
    for (const member of seeing)
      if (
        yield* memberReads(sql, {
          orgId: input.orgId,
          memberId: member.memberId,
          messageId: on.messageId,
        })
      )
        yield* sql`INSERT OR IGNORE INTO avalon_kept_file_readers
            (attachment_id, org_id, person_id, chat_id, team_id, task_record_id, message_seq)
          VALUES (${keptFileId(id)}, ${input.orgId}, ${member.personId}, ${input.chatId},
            ${chat?.teamId ?? null}, ${chat?.taskRecordId ?? null}, ${on.seq})`;
  }
});

/**
 * The chat through which a person could open a kept file when it was kept, while they still could:
 * on the team, and if the chat stands, a member since before the file's message (a member who
 * left and joined again reads from the new join). The caller checks they still see the chat.
 */
export const keptReaderChat = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  attachmentId: string,
) =>
  sql<{
    chatId: AvalonChatId;
    standing: number;
    teamId: string | null;
    taskRecordId: string | null;
  }>`SELECT r.chat_id AS "chatId", r.team_id AS "teamId", r.task_record_id AS "taskRecordId",
      EXISTS (SELECT 1 FROM avalon_chats c WHERE c.org_id = r.org_id AND c.chat_id = r.chat_id)
        AS standing
    FROM avalon_kept_file_readers r
    JOIN avalon_people p ON p.org_id = r.org_id AND p.person_id = r.person_id AND p.removed_at IS NULL
    WHERE r.attachment_id = ${keptFileId(attachmentId)} AND r.org_id = ${orgId}
      AND r.person_id = ${personId}
      AND (NOT EXISTS (SELECT 1 FROM avalon_chats c WHERE c.org_id = r.org_id AND c.chat_id = r.chat_id)
        OR EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = r.org_id
          AND m.chat_id = r.chat_id AND m.principal_kind = 'person' AND m.person_id = r.person_id
          AND m.left_at IS NULL AND COALESCE(m.joined_seq, 0) <= r.message_seq))
    LIMIT 1`.pipe(Effect.map(([row]) => row));

/** Drops what was kept of files whose bytes are gone. */
export const forgetFiles = (sql: SqlClient.SqlClient, ids: ReadonlyArray<string>) => {
  if (ids.length === 0) return Effect.void;
  const keys = sql.in([...new Set(ids.map(keptFileId))]);
  return sql`DELETE FROM avalon_kept_file_readers WHERE attachment_id IN ${keys}`.pipe(
    Effect.andThen(sql`DELETE FROM avalon_kept_files WHERE attachment_id IN ${keys}`),
    Effect.asVoid,
  );
};
