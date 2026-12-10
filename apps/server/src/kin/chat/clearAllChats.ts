import { KinChatId, type KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Audit from "../audit/Audit.ts";
import { syncAskOperations } from "../operations/Operations.ts";
import { CLEARED_ASK_REASON, KEPT_FILE_HOLDERS } from "./clearedRefs.ts";
import * as AttachmentStore from "./KinAttachmentStore.ts";
import { KinChatRepository } from "./KinChatRepository.ts";

/**
 * The owner's one-time clear of every chat in a company, run from the host with the server
 * stopped (`kin chats clear-all`). Each chat goes through the same clear a person runs on one
 * chat; then what only lived because of chats goes too, and every agent starts a new
 * conversation. Business rows, the audit chain and memory stay.
 */

export class ClearAllChatsError extends Schema.TaggedError<ClearAllChatsError>()(
  "ClearAllChatsError",
  { message: Schema.String },
) {
  // The host command prints the message itself.
  override readonly [Runtime.errorReported] = false;
}

/** Raised inside the transaction of a dry run so nothing it did is kept. */
class DryRunDone extends Schema.TaggedError<DryRunDone>()("DryRunDone", {}) {}

export type TableCount = {
  readonly table: string;
  readonly before: number;
  readonly after: number;
};
export type FileTotal = { readonly files: number; readonly bytes: number };

export type ClearAllChatsReport = {
  readonly orgId: KinOrgId;
  readonly chatsCleared: number;
  readonly tables: ReadonlyArray<TableCount>;
  /** Rows changed but kept, by what changed. */
  readonly changed: Readonly<Record<string, number>>;
  readonly filesRemoved: FileTotal;
  readonly filesKept: FileTotal;
  readonly transcriptsRemoved: FileTotal;
  /** Nothing to clear: a run changes nothing. */
  readonly empty: boolean;
  /** Stored files the clear deletes, by attachment id, and the transcript files. */
  readonly attachmentIds: ReadonlyArray<string>;
  readonly transcripts: ReadonlyArray<string>;
};

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const tableCounts = Effect.fn("KinClearAllChats.tableCounts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`;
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
    (SELECT COUNT(*) FROM kin_events WHERE org_id = ${orgId} AND state IN ('queued', 'claimed')
      AND (json_extract(json, '$.chatId') IS NOT NULL OR json_extract(json, '$.messageId') IS NOT NULL))
      AS "queued chat events dropped",
    (SELECT COUNT(*) FROM kin_wakeups WHERE org_id = ${orgId} AND status = 'running'
      AND aborted_at IS NULL AND settled_at IS NULL) AS "running turns stopped",
    (SELECT COUNT(*) FROM kin_agent_threads WHERE org_id = ${orgId} AND ended_at IS NULL)
      AS "agent conversations ended",
    (SELECT COUNT(*) FROM kin_leads WHERE org_id = ${orgId} AND thread_id IS NOT NULL)
      AS "agents' last conversation forgotten"`;
  return row ?? {};
});

/** Files named by a business row of the org, by attachment id. */
const keptFileIds = Effect.fn("KinClearAllChats.keptFileIds")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const ids = new Set<string>();
  for (const holder of KEPT_FILE_HOLDERS) {
    const rows = yield* sql<{ id: string }>`SELECT DISTINCT ${sql.literal(holder.column)} AS id
      FROM ${sql(holder.table)} WHERE org_id = ${orgId} AND ${sql.literal(holder.column)} IS NOT NULL`;
    for (const row of rows) if (typeof row.id === "string") ids.add(row.id);
  }
  return ids;
});

/** Provider transcripts of the org's agent sessions: only a `<session id>.jsonl` file is taken. */
const transcriptsOf = Effect.fn("KinClearAllChats.transcriptsOf")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const path = yield* Path.Path;
  const rows = yield* sql<{ file: string; session: string }>`SELECT DISTINCT
      transcript_path AS file, native_session_id AS session
    FROM kin_session_seen WHERE org_id = ${orgId} AND transcript_path IS NOT NULL`;
  return [
    ...new Set(
      rows
        .filter(
          (row) =>
            UUID.test(row.session) &&
            path.isAbsolute(row.file) &&
            path.basename(row.file) === `${row.session}.jsonl`,
        )
        .map((row) => row.file),
    ),
  ].toSorted();
});

const sizes = Effect.fn("KinClearAllChats.sizes")(function* (files: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  let bytes = 0;
  let count = 0;
  for (const file of files) {
    const info = yield* fs.stat(file).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") continue;
    count += 1;
    bytes += Number(info.value.size);
  }
  return { files: count, bytes };
});

/** Every step of the clear, in the caller's transaction; returns what it did and must finish. */
const clearInTransaction = Effect.fn("KinClearAllChats.clearInTransaction")(function* (
  orgId: KinOrgId,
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

  // Pushes about a chat are named by its messages, which go below.
  yield* sql`DELETE FROM kin_push_about WHERE org_id = ${orgId}
    AND (ref IN (SELECT message_id FROM kin_messages WHERE org_id = ${orgId})
      OR ref IN (SELECT topic FROM kin_push_sent WHERE org_id = ${orgId}
        AND (chat_id IS NOT NULL OR message_id IS NOT NULL)))`;
  yield* sql`DELETE FROM kin_push_sent WHERE org_id = ${orgId}
    AND (chat_id IS NOT NULL OR message_id IS NOT NULL)`;
  yield* sql`DELETE FROM kin_push_outcomes WHERE org_id = ${orgId}
    AND (chat_id IS NOT NULL OR message_id IS NOT NULL)`;

  // Only chats with something in them, so a second run changes nothing.
  const chats = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM kin_chats c
    WHERE c.org_id = ${orgId} AND (
      EXISTS (SELECT 1 FROM kin_messages m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_widgets w WHERE w.org_id = c.org_id AND w.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_chat_pins p WHERE p.org_id = c.org_id AND p.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_turn_figures f WHERE f.org_id = c.org_id AND f.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_floor_runs r WHERE r.org_id = c.org_id AND r.chat_id = c.chat_id))
    ORDER BY c.chat_id`;
  const removable = new Set<string>();
  for (const { chatId } of chats) {
    const cleared = yield* repo.clearChat({
      orgId,
      chatId: KinChatId.make(chatId),
      clearedAt: nowIso,
      clearedAtMs: nowMs,
    });
    for (const id of cleared.attachmentIds) removable.add(id);
  }

  // A send waiting on its Confirm anywhere else can't be confirmed now either.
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

  // What only lived because of a chat, and holds its words or waits on its cards.
  yield* sql`DELETE FROM kin_events WHERE org_id = ${orgId} AND state = 'queued'
    AND tag = 'deferral.due' AND json_extract(json, '$.subject.type') = 'ask'`;
  yield* sql`DELETE FROM kin_file_plans WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_asks WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_questions WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_held_posts WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_lead_deliveries WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_handoffs WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_discussions WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_amount_notices WHERE org_id = ${orgId}`;
  yield* sql`DELETE FROM kin_reaction_wakes WHERE org_id = ${orgId}`;

  // No queued work answers a chat, no turn resumes, and every agent starts a new conversation.
  yield* sql`UPDATE kin_events SET state = 'expired'
    WHERE org_id = ${orgId} AND state IN ('queued', 'claimed')
      AND (json_extract(json, '$.chatId') IS NOT NULL
        OR json_extract(json, '$.messageId') IS NOT NULL)`;
  yield* sql`UPDATE kin_wakeups SET aborted_at = ${nowMs}
    WHERE org_id = ${orgId} AND status = 'running' AND aborted_at IS NULL AND settled_at IS NULL`;
  yield* sql`UPDATE kin_agent_threads SET ended_at = ${nowIso}
    WHERE org_id = ${orgId} AND ended_at IS NULL`;
  yield* sql`UPDATE kin_leads SET thread_id = NULL WHERE org_id = ${orgId} AND thread_id IS NOT NULL`;
  const transcripts = yield* transcriptsOf(orgId);
  yield* sql`DELETE FROM kin_session_seen WHERE org_id = ${orgId}`;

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
  const kept = yield* keptFileIds(orgId);
  const attachmentIds = [...removable].filter((id) => !kept.has(id)).toSorted();
  const removed = yield* store.stored(attachmentIds);
  const keptFiles = yield* store.stored([...kept].toSorted());
  const tables = [...before].map(([table, rows]) => ({
    table,
    before: rows,
    after: after.get(table) ?? 0,
  }));
  const transcriptsRemoved = yield* sizes(transcripts);
  return {
    orgId,
    chatsCleared: chats.length,
    tables,
    changed,
    filesRemoved: {
      files: removed.length,
      bytes: removed.reduce((sum, file) => sum + file.bytes, 0),
    },
    filesKept: {
      files: keptFiles.length,
      bytes: keptFiles.reduce((sum, file) => sum + file.bytes, 0),
    },
    transcriptsRemoved,
    empty:
      chats.length === 0 &&
      Object.keys(changed).length === 0 &&
      tables.every((row) => row.before === row.after) &&
      removed.length === 0 &&
      transcriptsRemoved.files === 0,
    attachmentIds,
    transcripts,
  } satisfies ClearAllChatsReport;
});

/** What the clear would do, worked out inside a transaction that is then rolled back. */
export const planClearAllChats = Effect.fn("KinClearAllChats.plan")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  let plan: ClearAllChatsReport | undefined;
  yield* sql
    .withTransaction(
      clearInTransaction(orgId).pipe(
        Effect.flatMap((found) => {
          plan = found;
          return Effect.fail(new DryRunDone());
        }),
      ),
    )
    .pipe(Effect.catchTags({ DryRunDone: () => Effect.void }));
  if (plan === undefined) return yield* Effect.die("A dry run ended without its report.");
  return plan;
});

/**
 * The clear itself: the database in one transaction, then the files it no longer names and the
 * agents' transcripts, then a VACUUM and WAL checkpoint so the deleted words leave the file.
 */
export const applyClearAllChats = Effect.fn("KinClearAllChats.apply")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* AttachmentStore.KinAttachmentStore;
  const fs = yield* FileSystem.FileSystem;
  const plan = yield* sql.withTransaction(clearInTransaction(orgId));
  if (plan.empty) return plan;
  yield* store.remove(plan.attachmentIds);
  for (const file of plan.transcripts) yield* fs.remove(file, { force: true }).pipe(Effect.ignore);
  yield* sql`VACUUM`;
  yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
  return plan;
});
