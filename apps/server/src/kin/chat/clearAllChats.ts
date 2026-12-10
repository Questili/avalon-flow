import { KIN_TEAM_ROOM_TEAM_ID, KinChatId, type KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Audit from "../audit/Audit.ts";
import { syncAskOperations } from "../operations/Operations.ts";
import { agentThreadIds, deleteAgentThreads } from "./clearAgentThreads.ts";
import { CLEARED_ASK_REASON } from "./clearedRefs.ts";
import { findTranscripts, type TranscriptFile, type TranscriptRoots } from "./clearTranscripts.ts";
import * as AttachmentStore from "./KinAttachmentStore.ts";
import { KinChatRepository } from "./KinChatRepository.ts";
import { fileMentions, forgetFileNames } from "./keptFiles.ts";

/**
 * `kin chats clear-all`, run with the server stopped: each chat through the per-chat clear, then
 * groups, task discussion, the agents' conversations and transcripts, and files nothing that
 * stays names. Business rows, the audit chain and the agents' memory stay.
 */

export class ClearAllChatsError extends Schema.TaggedError<ClearAllChatsError>()(
  "ClearAllChatsError",
  { message: Schema.String },
) {
  // The host command prints the message itself.
  override readonly [Runtime.errorReported] = false;
}

export type TableCount = {
  readonly table: string;
  readonly before: number;
  readonly after: number;
};
export type FileTotal = { readonly files: number; readonly bytes: number };

export type ClearAllChatsReport = {
  readonly orgId: KinOrgId;
  readonly chatsCleared: number;
  readonly groupsDeleted: number;
  /** Groups kept as empty chats because a row that stays names them, with those columns. */
  readonly groupsKept: ReadonlyArray<{
    readonly chatId: string;
    readonly title: string | null;
    readonly namedBy: ReadonlyArray<string>;
  }>;
  readonly tables: ReadonlyArray<TableCount>;
  /** Rows changed but kept, by what changed. */
  readonly changed: Readonly<Record<string, number>>;
  /** Mail confirmed and still going out: a real run waits until none is. */
  readonly sending: number;
  readonly filesRemoved: FileTotal;
  /** Chat files kept because a row that stays names them, and how many each column names. */
  readonly filesKept: FileTotal & { readonly namedBy: Readonly<Record<string, number>> };
  readonly threads: { readonly deleted: number; readonly purgedNow: number };
  readonly transcripts: ReadonlyArray<TranscriptFile>;
  readonly transcriptsSkipped: ReadonlyArray<{ readonly what: string; readonly why: string }>;
  /** Nothing to clear: a run changes nothing. */
  readonly empty: boolean;
  /** Stored files the clear deletes, by attachment id. */
  readonly attachmentIds: ReadonlyArray<string>;
};

const tableCounts = Effect.fn("KinClearAllChats.tableCounts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'
    ORDER BY name`;
  const counts = new Map<string, number>();
  for (const { name } of tables) {
    const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM ${sql(name)}`;
    counts.set(name, row?.count ?? 0);
  }
  return counts;
});

const foreignKeyProblems = Effect.fn("KinClearAllChats.foreignKeyProblems")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ table: string; rowid: number | null; parent: string }>`
    PRAGMA foreign_key_check`;
  return new Set(rows.map((row) => `${row.table}:${row.rowid}:${row.parent}`));
});

/** Rows that a clear changes but keeps, counted by what they say, before and after. */
const stateCounts = Effect.fn("KinClearAllChats.stateCounts")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<Record<string, number>>`SELECT
    (SELECT COUNT(*) FROM kin_connection_asks WHERE org_id = ${orgId} AND state = 'open')
      AS "sends cancelled",
    (SELECT COUNT(*) FROM kin_waiting WHERE org_id = ${orgId} AND resolved_at IS NULL)
      AS "waiting items closed",
    (SELECT COUNT(*) FROM kin_recommendations WHERE org_id = ${orgId} AND state = 'open'
      AND ended_at IS NULL) AS "suggestions ended",
    (SELECT COUNT(*) FROM kin_events WHERE org_id = ${orgId} AND state IN ('queued', 'claimed'))
      AS "queued events dropped",
    (SELECT COUNT(*) FROM kin_wakeups WHERE org_id = ${orgId} AND status = 'running')
      AS "running turns stopped",
    (SELECT COUNT(*) FROM kin_bill_reads WHERE org_id = ${orgId} AND state IN ('waiting', 'reading'))
      AS "bills to read again",
    (SELECT COUNT(*) FROM kin_agent_threads WHERE org_id = ${orgId} AND ended_at IS NULL)
      AS "agent conversations ended",
    (SELECT COUNT(*) FROM kin_leads WHERE org_id = ${orgId} AND thread_id IS NOT NULL)
      AS "agents' last conversation forgotten",
    (SELECT COUNT(*) FROM kin_gate_hits WHERE org_id = ${orgId} AND detail IS NOT NULL)
      AS "block details blanked"`;
  return row ?? {};
});

/** Rows of a chat that go with it, in an order no foreign key minds. */
const CHAT_ROWS = [
  "kin_session_seen",
  "kin_reactions",
  "kin_message_attachments",
  "kin_card_plans",
  "kin_turn_figures",
  "kin_waiting",
  "kin_chat_pins",
  "kin_floor_grants",
  "kin_floor_notices",
  "kin_floor_runs",
  "kin_pulse_nudges",
  "kin_record_cursors",
  "kin_read_state",
  "kin_chat_levels",
  "kin_widgets",
  "kin_messages",
  "kin_chat_members",
] as const;

/** History that names a chat it can do without: emptied when the chat goes. */
const CHAT_HISTORY = [
  { table: "kin_wakeups", column: "why_chat_id" },
  { table: "kin_wakeups", column: "reply_chat_id" },
  { table: "kin_agent_threads", column: "chat_id" },
  { table: "kin_gate_hits", column: "chat_id" },
  { table: "kin_push_sent", column: "chat_id" },
  { table: "kin_push_outcomes", column: "chat_id" },
  { table: "kin_record_changes", column: "chat_id" },
  { table: "kin_records", column: "source_chat_id" },
  { table: "kin_doc_jobs", column: "chat_id" },
  { table: "kin_doc_versions", column: "chat_id" },
  { table: "kin_file_changes", column: "chat_id" },
  { table: "kin_questions", column: "for_chat_id" },
] as const;

/**
 * Groups and task chats go, unless a row that stays names one (a schedule or mail rule posts
 * there, a bill came in there): that one stays as an empty chat, and the dry run says why. Owner
 * chats, two people's chats and the Team room stay empty.
 */
const deleteGroups = Effect.fn("KinClearAllChats.deleteGroups")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const groups = yield* sql<{ chatId: string; title: string | null }>`SELECT chat_id AS "chatId",
      title FROM kin_chats
    WHERE org_id = ${orgId} AND kind IN ('team_group', 'project_group')
      AND team_id IS NOT ${KIN_TEAM_ROOM_TEAM_ID}
    ORDER BY chat_id`;
  if (groups.length === 0) return { deleted: 0, kept: [] };
  const skip = new Set<string>([
    "kin_chats",
    ...CHAT_ROWS,
    ...CHAT_HISTORY.map((one) => `${one.table}.${one.column}`),
  ]);
  const columns = yield* sql<{ table: string; column: string }>`SELECT m.name AS "table",
      p.name AS "column"
    FROM sqlite_schema m, pragma_table_info(m.name) p
    WHERE m.type = 'table' AND m.name LIKE 'kin\\_%' ESCAPE '\\' AND p.name LIKE '%chat\\_id' ESCAPE '\\'
    ORDER BY m.name, p.name`;
  const holders = columns.filter(
    (one) => !skip.has(one.table) && !skip.has(`${one.table}.${one.column}`),
  );
  const ids = groups.map((group) => group.chatId);
  const named = new Map<string, Set<string>>();
  for (const { table, column } of holders) {
    const rows = yield* sql<{ chatId: string }>`SELECT DISTINCT ${sql(column)} AS "chatId"
      FROM ${sql(table)} WHERE ${sql(column)} IN ${sql.in(ids)}`;
    for (const row of rows) {
      const at = named.get(row.chatId) ?? new Set<string>();
      at.add(`${table}.${column}`);
      named.set(row.chatId, at);
    }
  }
  const going = ids.filter((id) => !named.has(id));
  if (going.length > 0) {
    for (const { table, column } of CHAT_HISTORY)
      yield* sql`UPDATE ${sql(table)} SET ${sql(column)} = NULL WHERE ${sql(column)} IN ${sql.in(going)}`;
    for (const table of CHAT_ROWS)
      yield* sql`DELETE FROM ${sql(table)} WHERE org_id = ${orgId} AND chat_id IN ${sql.in(going)}`;
    yield* sql`DELETE FROM kin_chats WHERE org_id = ${orgId} AND chat_id IN ${sql.in(going)}`;
  }
  return {
    deleted: going.length,
    kept: groups.flatMap((group) => {
      const at = named.get(group.chatId);
      return at === undefined ? [] : [{ ...group, namedBy: [...at].toSorted() }];
    }),
  };
});

/** Every step of the clear, in the caller's transaction; returns what it did and must finish. */
const clearInTransaction = Effect.fn("KinClearAllChats.clearInTransaction")(function* (
  orgId: KinOrgId,
  roots: TranscriptRoots,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const store = yield* AttachmentStore.KinAttachmentStore;
  const audit = yield* Audit.make;
  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const before = yield* tableCounts();
  const problemsBefore = yield* foreignKeyProblems();
  const chainBefore = yield* audit.verify({ orgId });
  const statesBefore = yield* stateCounts(orgId);
  const [sending] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
    FROM kin_connection_asks WHERE org_id = ${orgId} AND state = 'sending'`;

  // A turn still running stops as a restart stops it (`KinEventQueue.requeueUnfinished`): its
  // answered events are done and the rest queued again, for the rules below to keep or drop.
  const stopped = yield* sql<{ wakeupId: string }>`UPDATE kin_wakeups
    SET status = 'interrupted', ended_at = ${nowMs}, why_code = 'restart'
    WHERE org_id = ${orgId} AND status = 'running' RETURNING wakeup_id AS "wakeupId"`;
  if (stopped.length > 0) {
    const ids = stopped.map((row) => row.wakeupId);
    yield* sql`UPDATE kin_events SET state = 'done' WHERE org_id = ${orgId}
      AND wakeup_id IN ${sql.in(ids)} AND state = 'claimed' AND replied_at IS NOT NULL`;
    yield* sql`UPDATE kin_events SET state = 'queued', wakeup_id = NULL WHERE org_id = ${orgId}
      AND wakeup_id IN ${sql.in(ids)} AND state = 'claimed'`;
  }

  // Only chats with something in them, so a second run changes nothing.
  const chats = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM kin_chats c
    WHERE c.org_id = ${orgId} AND (
      EXISTS (SELECT 1 FROM kin_messages m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_widgets w WHERE w.org_id = c.org_id AND w.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_chat_pins p WHERE p.org_id = c.org_id AND p.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_turn_figures f WHERE f.org_id = c.org_id AND f.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_floor_runs r WHERE r.org_id = c.org_id AND r.chat_id = c.chat_id))
    ORDER BY c.chat_id`;
  const candidates = new Set<string>();
  for (const { chatId } of chats) {
    const cleared = yield* repo.clearChat({
      orgId,
      chatId: KinChatId.make(chatId),
      clearedAt: nowIso,
      clearedAtMs: nowMs,
    });
    for (const id of cleared.attachmentIds) candidates.add(id);
  }

  // What waits on a person in a chat waits on nothing now: sends, items, suggestions, proposals.
  const stale = yield* sql<{ askId: string }>`UPDATE kin_connection_asks
    SET state = 'stale', reason = ${CLEARED_ASK_REASON}, decided_at = ${nowMs}
    WHERE org_id = ${orgId} AND state = 'open' RETURNING ask_id AS "askId"`;
  yield* syncAskOperations(
    sql,
    orgId,
    stale.map((row) => row.askId),
    "refused",
    CLEARED_ASK_REASON,
    nowMs,
  );
  yield* sql`UPDATE kin_waiting SET message_id = NULL, widget_id = NULL,
      resolved_at = COALESCE(resolved_at, ${nowIso}), resolution = COALESCE(resolution, 'cancelled')
    WHERE org_id = ${orgId} AND resolved_at IS NULL`;
  yield* sql`UPDATE kin_recommendations SET ended_at = ${nowMs}
    WHERE org_id = ${orgId} AND state = 'open' AND ended_at IS NULL`;
  yield* sql`DELETE FROM kin_receipt_proposals WHERE org_id = ${orgId} AND state = 'open'`;
  yield* sql`DELETE FROM kin_profile_changes WHERE org_id = ${orgId}
    AND applied_at IS NULL AND declined_at IS NULL`;
  yield* sql`DELETE FROM kin_list_proposals WHERE org_id = ${orgId} AND defined_at IS NULL`;
  yield* sql`DELETE FROM kin_pr_review_posts WHERE org_id = ${orgId} AND state = 'open'`;
  // A bill whose read was in a chat turn can be read again (`kin.bills.readAgain`).
  yield* sql`UPDATE kin_bill_reads SET state = 'unreadable',
      problem = 'Avalon Flow could not read this one', read_at = ${nowMs}
    WHERE org_id = ${orgId} AND state IN ('waiting', 'reading')`;

  // What lived only because of chats, and holds their words.
  yield* sql`DELETE FROM kin_file_plans WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_asks WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_questions WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_held_posts WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_lead_deliveries WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_handoffs WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_discussions WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_amount_notices WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_reaction_wakes WHERE org_id = ${orgId}`;
  // An agent's tool calls held for review quote what it was about to say.
  yield* sql`DELETE FROM kin_shadow_entries WHERE org_id = ${orgId}`;
  // A block stays on record (rule, place, when); its detail can quote a turn.
  yield* sql`UPDATE kin_gate_hits SET detail = NULL WHERE org_id = ${orgId} AND detail IS NOT NULL`;
  // Task discussion from before task chats (K270, K275); a project's note is the project's.
  const comments = yield* sql<{ commentId: string; recordId: string; seq: number }>`
    DELETE FROM kin_record_comments WHERE org_id = ${orgId} AND comment_id NOT GLOB 'pnote_*'
      AND record_id IN (SELECT record_id FROM kin_records WHERE org_id = ${orgId}
        AND register_id = 'work')
    RETURNING comment_id AS "commentId", record_id AS "recordId", seq`;
  if (comments.length > 0)
    yield* sql`DELETE FROM kin_record_comment_files WHERE org_id = ${orgId}
      AND comment_id IN ${sql.in(comments.map((row) => row.commentId))}`;

  // Every agent starts a new conversation; the old ones are deleted in T3 as T3 deletes them.
  const threadIds = yield* agentThreadIds(orgId);
  const transcripts = yield* findTranscripts(orgId, threadIds, roots);
  const threads = yield* deleteAgentThreads(orgId, threadIds).pipe(
    Effect.mapError(
      (cause) =>
        new ClearAllChatsError({
          message: `T3 could not delete an agent's conversation (${String(cause)}). Nothing was changed.`,
        }),
    ),
  );
  yield* sql`UPDATE kin_agent_threads SET ended_at = ${nowIso}
    WHERE org_id = ${orgId} AND ended_at IS NULL`;
  yield* sql`UPDATE kin_leads SET thread_id = NULL WHERE org_id = ${orgId} AND thread_id IS NOT NULL`;
  yield* sql`DELETE FROM kin_session_seen WHERE org_id = ${orgId}`;

  const groups = yield* deleteGroups(orgId);

  // No queued work answers what is gone: a message, card, reaction, question, ask, bill read,
  // removed comment or deleted chat. Reminders, routines, mail and GitHub still run.
  const commented =
    comments.length === 0
      ? sql`0`
      : sql`(json_extract(json, '$.reason') = 'commented'
          AND json_extract(json, '$.recordId') || '#' || json_extract(json, '$.seq')
            IN ${sql.in(comments.map((row) => `${row.recordId}#${row.seq}`))})`;
  yield* sql`UPDATE kin_events SET state = 'expired'
    WHERE org_id = ${orgId} AND state IN ('queued', 'claimed') AND (
      tag IN ('chat.message', 'widget.action', 'chat.reaction', 'bills.read')
      OR (tag = 'deferral.due' AND json_extract(json, '$.subject.type') IN ('question', 'ask'))
      OR ${commented}
      OR (json_extract(json, '$.chatId') IS NOT NULL AND json_extract(json, '$.chatId') NOT IN
        (SELECT chat_id FROM kin_chats WHERE org_id = ${orgId})))`;

  // Pushes about chats; what a remaining push was about stays.
  yield* sql`DELETE FROM kin_push_sent WHERE org_id = ${orgId}
    AND (chat_id IS NOT NULL OR message_id IS NOT NULL)`;
  yield* sql`DELETE FROM kin_push_outcomes WHERE org_id = ${orgId}
    AND (chat_id IS NOT NULL OR message_id IS NOT NULL)`;
  yield* sql`DELETE FROM kin_push_about WHERE org_id = ${orgId}
    AND ref NOT IN (SELECT topic FROM kin_push_sent WHERE org_id = ${orgId})
    AND ref NOT IN (SELECT message_id FROM kin_messages WHERE org_id = ${orgId})`;

  // A chat's file goes only when nothing that stays names it, in any column of any table.
  const named = yield* fileMentions(orgId, [...candidates], "all");
  const attachmentIds = [...candidates].filter((id) => !named.has(id.toLowerCase())).toSorted();
  yield* forgetFileNames(sql, orgId, attachmentIds);

  const problemsAfter = yield* foreignKeyProblems();
  const added = [...problemsAfter].filter((problem) => !problemsBefore.has(problem));
  if (added.length > 0)
    return yield* new ClearAllChatsError({
      message: `The clear would leave ${added.length} rows pointing at rows it removed (${added.slice(0, 3).join(", ")}). Nothing was changed.`,
    });
  const chainAfter = yield* audit.verify({ orgId });
  if (chainBefore.ok && !chainAfter.ok)
    return yield* new ClearAllChatsError({
      message: `The clear would break the audit chain at entry ${chainAfter.firstBadSeq}. Nothing was changed.`,
    });

  const after = yield* tableCounts();
  const statesAfter = yield* stateCounts(orgId);
  const changed = Object.fromEntries(
    Object.entries(statesBefore).flatMap(([what, count]) =>
      count - (statesAfter[what] ?? 0) > 0 ? [[what, count - (statesAfter[what] ?? 0)]] : [],
    ),
  );
  const removed = yield* store.stored(attachmentIds);
  const keptIds = [...candidates].filter((id) => named.has(id.toLowerCase())).toSorted();
  const kept = yield* store.stored(keptIds);
  const namedBy: Record<string, number> = {};
  for (const id of keptIds)
    for (const at of named.get(id.toLowerCase()) ?? []) namedBy[at] = (namedBy[at] ?? 0) + 1;
  const tables = [...before].map(([table, rows]) => ({
    table,
    before: rows,
    after: after.get(table) ?? 0,
  }));
  return {
    orgId,
    chatsCleared: chats.length,
    groupsDeleted: groups.deleted,
    groupsKept: groups.kept,
    tables,
    changed,
    sending: sending?.count ?? 0,
    filesRemoved: {
      files: removed.length,
      bytes: removed.reduce((sum, file) => sum + file.bytes, 0),
    },
    filesKept: {
      files: kept.length,
      bytes: kept.reduce((sum, file) => sum + file.bytes, 0),
      namedBy,
    },
    threads: { deleted: threads.deleted, purgedNow: threads.purged },
    transcripts: transcripts.files,
    transcriptsSkipped: transcripts.skipped,
    empty:
      chats.length === 0 &&
      groups.deleted === 0 &&
      threads.deleted === 0 &&
      Object.keys(changed).length === 0 &&
      tables.every((row) => row.before === row.after) &&
      removed.length === 0 &&
      transcripts.files.length === 0,
    attachmentIds,
  } satisfies ClearAllChatsReport;
});

/**
 * The clear in one transaction: on `apply` it commits, otherwise (a dry run, on a copy of the
 * database) its report is all that's kept.
 */
export const runClearInTransaction = Effect.fn("KinClearAllChats.run")(function* (
  orgId: KinOrgId,
  roots: TranscriptRoots,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(clearInTransaction(orgId, roots));
});

/** After the commit: the files and transcripts the clear no longer names. */
export const removeClearedFiles = Effect.fn("KinClearAllChats.removeFiles")(function* (
  report: ClearAllChatsReport,
) {
  const store = yield* AttachmentStore.KinAttachmentStore;
  const fs = yield* FileSystem.FileSystem;
  yield* store.remove(report.attachmentIds);
  for (const file of report.transcripts) yield* fs.remove(file.path);
});
