import {
  KIN_PEOPLE_CHAT_TEAM_PREFIX,
  KIN_TEAM_ROOM_TEAM_ID,
  KinChatId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

import * as Audit from "../audit/Audit.ts";
import { syncAskOperations } from "../operations/Operations.ts";
import { pauseTriggers } from "../triggers/KinTriggerStore.ts";
import { deferralTriggerId } from "../triggers/deferrals.ts";
import { REMINDER_LIVE_STATES } from "../widgets/reminderCard.ts";
import { CLEARED_ASK_REASON } from "./clearedRefs.ts";
import { KinChatRepository } from "./KinChatRepository.ts";
import { keepFileAccess } from "./keptFiles.ts";

/**
 * `kin chats clear-all` with the server stopped: every chat, group and task discussion, in one
 * transaction. Agents start new conversations; the old ones stay in T3, unread. Files go after
 * the commit in a sweep that can run again (`sweepFiles.ts`). Business rows and memory stay.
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
export type ClearAllChatsReport = {
  readonly orgId: KinOrgId;
  readonly chatsCleared: number;
  readonly groupsDeleted: number;
  /** Groups kept as empty chats because a row that stays will post there, with those columns. */
  readonly groupsKept: ReadonlyArray<{
    readonly chatId: string;
    readonly title: string | null;
    readonly namedBy: ReadonlyArray<string>;
  }>;
  /** History rows that still name a deleted group, by column: one that can't be emptied, or text that names it. */
  readonly groupPointersLeft: Readonly<Record<string, number>>;
  readonly tables: ReadonlyArray<TableCount>;
  /** Rows changed but kept, by what changed. */
  readonly changed: Readonly<Record<string, number>>;
  /** Reminders and follow-ups whose outcome only their card held, carried onto their run. */
  readonly keptOutcomes: ReadonlyArray<KeptOutcome>;
  /** Mail confirmed and still going out: a real run waits until none is. */
  readonly sending: number;
  /** Agents' old conversations left in T3 and on disk, unread from now on. */
  readonly oldAgentConversations: number;
  /** Nothing to clear: a run changes nothing. */
  readonly empty: boolean;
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

/** Tables emptied company-wide by the clear: what they say about a group goes with them. */
const GONE = new Set([
  "kin_amount_notices",
  "kin_asks",
  "kin_discussions",
  "kin_handoffs",
  "kin_held_posts",
  "kin_lead_deliveries",
  "kin_questions",
  "kin_reaction_wakes",
]);

/** Rows that will post into a group later: a group any of them names stays. */
const POSTERS = new Set([
  "kin_bank_statements.chat_id",
  "kin_bill_reads.card_chat_id",
  "kin_bill_reads.chat_id",
  "kin_github_repo_prefs.notify_chat_id",
  "kin_leads.owner_chat_id",
  "kin_mail_rules.chat_id",
  "kin_scheduled_memory.chat_id",
  "kin_scheduled_tasks.chat_id",
  "kin_schedules.chat_id",
]);

/** Of a poster table, the rows that post again; the rest are history. */
const posting = (sql: SqlClient.SqlClient, table: string) => {
  switch (table) {
    case "kin_github_repo_prefs":
      return sql`notify_mode = 'chat'`;
    case "kin_mail_rules":
      return sql`state <> 'removed'`;
    case "kin_schedules":
      return sql`deleted_at IS NULL`;
    case "kin_scheduled_tasks":
      return sql`state <> 'deleted'`;
    // Read again posts its card where the bill came (`bills.read`).
    case "kin_bill_reads":
      return sql`state <> 'read'`;
    case "kin_bank_statements":
      return sql`status IN ('needs_password', 'scanned')`;
    default:
      return sql`1`;
  }
};

/** History: a pointer to a deleted group is emptied where the column allows it, else left. */
const HISTORY = new Set([
  "kin_agent_threads.chat_id",
  "kin_bank_statements.chat_id",
  "kin_bill_reads.chat_id",
  "kin_bill_reads.card_chat_id",
  "kin_connection_asks.chat_id",
  "kin_doc_jobs.chat_id",
  "kin_doc_versions.chat_id",
  "kin_gate_hits.chat_id",
  "kin_github_repo_prefs.notify_chat_id",
  "kin_helper_batches.chat_id",
  "kin_list_proposals.chat_id",
  "kin_mail_rules.chat_id",
  "kin_push_outcomes.chat_id",
  "kin_push_sent.chat_id",
  "kin_receipt_proposals.chat_id",
  "kin_record_changes.chat_id",
  "kin_record_links.chat_id",
  "kin_records.source_chat_id",
  "kin_schedules.chat_id",
  "kin_scheduled_tasks.chat_id",
  "kin_wakeups.reply_chat_id",
  "kin_wakeups.why_chat_id",
  "kin_workers.chat_id",
]);

/**
 * History kept exactly as written, a gone group's id included: Files' record of where a change was
 * made. A clear leaves Files' files, versions, copies and history as they are (only an unanswered
 * "Who can see it" question goes, `kin_file_plans`); nothing reads this column.
 */
const AS_WRITTEN = new Set(["kin_file_changes.chat_id"]);

/** Every column that names a chat, outside the chat's own rows and the tables emptied. */
export const chatColumns = Effect.fn("KinClearAllChats.chatColumns")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ table: string; column: string; notNull: number }>`SELECT
      m.name AS "table", p.name AS "column", p."notnull" AS "notNull"
    FROM sqlite_schema m, pragma_table_info(m.name) p
    WHERE m.type = 'table' AND m.name LIKE 'kin\\_%' ESCAPE '\\' AND p.name LIKE '%chat\\_id' ESCAPE '\\'
    ORDER BY m.name, p.name`;
  // A kept file's readers name the chat it opened through, gone or not.
  const own = new Set<string>(["kin_chats", "kin_kept_file_readers", ...CHAT_ROWS]);
  return columns.filter((one) => !own.has(one.table) && !GONE.has(one.table));
});

/** Queued work that only answers what a chat said: it goes with the chat, so it posts nowhere. */
const answersChat = (sql: SqlClient.SqlClient) =>
  sql`(tag IN ('chat.message', 'widget.action', 'chat.reaction', 'bills.read', 'task.finished')
    OR (tag = 'deferral.due' AND json_extract(json, '$.subject.type') IN ('question', 'ask')))`;

/**
 * The only text and JSON columns whose rows will still post to a chat they name, and which rows
 * do. Every other mention (a tidy-up run's positions, a stopped ping) is history: it keeps no
 * group, and the dry run lists it.
 */
const TEXT_POSTERS: Readonly<Record<string, (sql: SqlClient.SqlClient) => Fragment>> = {
  // A reminder, routine or GitHub delivery still to run answers in its chat.
  "kin_events.json": (sql) => sql`state IN ('queued', 'claimed') AND NOT ${answersChat(sql)}`,
  // A ping still open reads its answer there.
  "kin_ping_items.request_json": (sql) => sql`stopped_at IS NULL`,
  // Turns refused for want of the company's country are woken there once it is chosen.
  "kin_company_profile.profile_json": (sql) =>
    sql`json_extract(profile_json, '$.countryPending') = 1`,
};

/**
 * For each of `ids`, the text and JSON columns outside the chat columns that name it, by its
 * whole value or as a quoted JSON string (so words in a message are not taken for an id): which
 * would post to it, and which only remember it, with how many rows. One pass per column.
 */
const chatTextMentions = Effect.fn("KinClearAllChats.chatTextMentions")(function* (
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const toPost = new Map<string, Set<string>>();
  const remembering = new Map<string, Map<string, number>>();
  if (ids.length === 0) return { posting: toPost, remembering };
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name LIKE 'kin\\_%' ESCAPE '\\' AND sql NOT LIKE 'CREATE VIRTUAL%'
    ORDER BY name`;
  const own = new Set<string>(["kin_chats", "kin_kept_file_readers", ...CHAT_ROWS, ...GONE]);
  for (const { name: table } of tables) {
    if (own.has(table)) continue;
    const columns = yield* sql<{ name: string; type: string }>`SELECT name, type
      FROM pragma_table_info(${table})`;
    for (const { name: column, type } of columns) {
      if (column.endsWith("chat_id") || /^(INTEGER|INT|REAL|NUMERIC|BOOLEAN)$/i.test(type.trim()))
        continue;
      const at = `${table}.${column}`;
      const text = sql`CAST(${sql(column)} AS TEXT)`;
      for (let from = 0; from < ids.length; from += 200) {
        const chunk = ids.slice(from, from + 200);
        const rows = yield* sql<{ text: string; posts: number }>`SELECT ${text} AS text,
            CASE WHEN ${TEXT_POSTERS[at]?.(sql) ?? sql`0`} THEN 1 ELSE 0 END AS posts
          FROM ${sql(table)}
          WHERE ${text} IN ${sql.in(chunk)}
            OR ${sql.or(chunk.map((id) => sql`instr(${text}, ${`"${id}"`}) > 0`))}`;
        for (const row of rows)
          for (const id of chunk) {
            if (row.text !== id && !row.text.includes(`"${id}"`)) continue;
            if (row.posts === 1) toPost.set(id, (toPost.get(id) ?? new Set()).add(`${at} (text)`));
            else {
              const counts = remembering.get(id) ?? new Map<string, number>();
              remembering.set(id, counts.set(at, (counts.get(at) ?? 0) + 1));
            }
          }
      }
    }
    yield* Effect.yieldNow;
  }
  return { posting: toPost, remembering };
});

/** Whether the clear knows what a chat column is for; a new one keeps its groups until it does. */
export const knownChatColumn = (at: string) =>
  POSTERS.has(at) || HISTORY.has(at) || AS_WRITTEN.has(at);

/**
 * Groups and task chats go, unless a row that stays will post there (a live mail rule, schedule,
 * routine, a bill still to read): that one stays empty, and the dry run says why. History that
 * names a group that goes stops naming it where its column allows. Owner chats, two people's
 * chats (a `people:` team) and the Team room stay empty.
 */
const deleteGroups = Effect.fn("KinClearAllChats.deleteGroups")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const groups = yield* sql<{ chatId: string; title: string | null }>`SELECT chat_id AS "chatId",
      title FROM kin_chats
    WHERE org_id = ${orgId} AND kind IN ('team_group', 'project_group')
      AND (team_id IS NULL OR (team_id <> ${KIN_TEAM_ROOM_TEAM_ID}
        AND team_id NOT LIKE ${`${KIN_PEOPLE_CHAT_TEAM_PREFIX}%`}))
    ORDER BY chat_id`;
  if (groups.length === 0) return { deleted: 0, kept: [], left: {} };
  const columns = yield* chatColumns();
  const ids = sql.in(groups.map((group) => group.chatId));
  const named = new Map<string, Set<string>>();
  for (const { table, column } of columns) {
    const at = `${table}.${column}`;
    // An unknown column might post there: its groups stay, named by it.
    const keeps = POSTERS.has(at)
      ? posting(sql, table)
      : HISTORY.has(at) || AS_WRITTEN.has(at)
        ? null
        : sql`1`;
    if (keeps === null) continue;
    const rows = yield* sql<{ chatId: string }>`SELECT DISTINCT ${sql(column)} AS "chatId"
      FROM ${sql(table)} WHERE ${sql(column)} IN ${ids} AND ${keeps}`;
    for (const row of rows) named.set(row.chatId, (named.get(row.chatId) ?? new Set()).add(at));
  }
  const text = yield* chatTextMentions(groups.map((group) => group.chatId));
  for (const [id, at] of text.posting)
    for (const one of at) named.set(id, (named.get(id) ?? new Set()).add(one));
  const going = groups.flatMap((group) => (named.has(group.chatId) ? [] : [group.chatId]));
  const left: Record<string, number> = {};
  for (const id of going)
    for (const [at, count] of text.remembering.get(id) ?? [])
      left[`${at} (text)`] = (left[`${at} (text)`] ?? 0) + count;
  if (going.length > 0) {
    const gone = sql.in(going);
    for (const { table, column, notNull } of columns) {
      if (notNull === 1 || AS_WRITTEN.has(`${table}.${column}`)) {
        const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM ${sql(table)}
          WHERE ${sql(column)} IN ${gone}`;
        if ((row?.count ?? 0) > 0) left[`${table}.${column}`] = row!.count;
      } else
        yield* sql`UPDATE ${sql(table)} SET ${sql(column)} = NULL WHERE ${sql(column)} IN ${gone}`;
    }
    for (const table of CHAT_ROWS)
      yield* sql`DELETE FROM ${sql(table)} WHERE org_id = ${orgId} AND chat_id IN ${gone}`;
    yield* sql`DELETE FROM kin_chats WHERE org_id = ${orgId} AND chat_id IN ${gone}`;
  }
  return {
    deleted: going.length,
    kept: groups.flatMap((group) => {
      const at = named.get(group.chatId);
      return at === undefined ? [] : [{ ...group, namedBy: [...at].toSorted() }];
    }),
    left,
  };
});

/** What an agent drafted from a chat, on a send this clear cancels; who, when and where stay. */
const blankDrafts = (sql: SqlClient.SqlClient, orgId: KinOrgId, nowMs: number) =>
  sql`UPDATE kin_connection_asks SET payload_json = CASE json_extract(payload_json, '$._tag')
      WHEN 'email' THEN json_set(payload_json, '$.subject', '', '$.body', '',
        '$.quoted', NULL, '$.thread', NULL, '$.attachments', json('[]'))
      WHEN 'event' THEN json_set(payload_json, '$.title', '', '$.notes', NULL,
        '$.location', NULL, '$.current', NULL)
      WHEN 'call' THEN json_set(payload_json, '$.args', json('{}'))
      ELSE payload_json END
    WHERE org_id = ${orgId} AND state = 'stale' AND reason = ${CLEARED_ASK_REASON}
      AND decided_at = ${nowMs} AND json_valid(payload_json)`;

/** What the dry run says of runs whose outcome a card alone held. */
export const KEPT_OUTCOMES = "finished reminders and follow-ups keep their outcome";

export type KeptOutcome = {
  readonly itemId: string;
  readonly title: string;
  readonly who: string | null;
  readonly outcome: "done" | "undone" | "started";
};

/**
 * A run still live under a card that settled it at that due takes the card's outcome before
 * the card goes. A run moved to another due, or started again since, is left alone.
 * `updated_at` stays: the week's measure and Scheduled's finished time read it.
 */
const keepCardOutcomes = Effect.fn("KinClearAllChats.keepCardOutcomes")(function* (
  orgId: KinOrgId,
  nowMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const reminderCard = sql`SELECT w.state_json FROM kin_widgets w
    WHERE w.org_id = r.org_id AND w.type = 'reminder'
      AND w.widget_id = 'reminder:' || r.org_id || ':' || r.item_id || ':' || r.due_at
      AND json_valid(w.state_json) AND json_extract(w.state_json, '$.status') = 'done'`;
  const followUpCard = (closed: ReadonlyArray<string>) => sql`SELECT w.state_json FROM kin_widgets w
    WHERE w.org_id = r.org_id AND w.type = 'deferral'
      AND w.widget_id = 'deferral:' || r.org_id || ':' || r.item_id
      AND json_valid(w.state_json)
      AND json_extract(w.state_json, '$.closed') IN ${sql.in(closed)}
      AND round(unixepoch(json_extract(w.state_json, '$.dueAt'), 'subsec') * 1000) = r.due_at`;
  const live = ["armed", "heads_up", "grace", "asked", "snoozed"];
  const restarted = sql`(json_valid(r.snapshot_json)
    AND json_extract(r.snapshot_json, '$.restartedBy') IS NOT NULL)`;
  const found = yield* sql<{ itemId: string; outcome: KeptOutcome["outcome"]; card: string }>`
    SELECT r.item_id AS "itemId", 'done' AS outcome, (${reminderCard}) AS card
      FROM kin_deferral_runs r WHERE r.org_id = ${orgId} AND r.on_due = 'remind'
        AND r.state IN ${sql.in(REMINDER_LIVE_STATES)} AND EXISTS (${reminderCard})
    UNION ALL
    SELECT r.item_id, 'undone', (${followUpCard(["cancelled", "undone"])})
      FROM kin_deferral_runs r WHERE r.org_id = ${orgId} AND r.state IN ${sql.in(live)}
        AND NOT ${restarted} AND EXISTS (${followUpCard(["cancelled", "undone"])})
    UNION ALL
    SELECT r.item_id, 'started', (${followUpCard(["started"])})
      FROM kin_deferral_runs r WHERE r.org_id = ${orgId}
        AND r.state IN ('armed', 'heads_up', 'grace', 'asked')
        AND EXISTS (${followUpCard(["started"])})
    ORDER BY 1`;
  if (found.length === 0) return [];
  const kept: Array<KeptOutcome> = [];
  for (const { itemId, outcome, card } of found) {
    yield* sql`UPDATE kin_deferral_runs SET state = ${outcome}
      WHERE org_id = ${orgId} AND item_id = ${itemId}`;
    const [named] = yield* sql<{ title: string | null; who: string | null }>`SELECT
        COALESCE(m.title, json_extract(${card}, '$.title')) AS title,
        COALESCE(p.display_name, json_extract(${card}, '$.askedBy.name')) AS who
      FROM (SELECT 1) LEFT JOIN kin_scheduled_memory m ON m.org_id = ${orgId}
        AND m.item_id = ${itemId}
      LEFT JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.owner_person_id
      ORDER BY m.id LIMIT 1`;
    kept.push({ itemId, title: named?.title || itemId, who: named?.who ?? null, outcome });
  }
  // Their fires stop as a tap's would: Done clears the next run, a cancel pauses both.
  yield* sql`UPDATE kin_triggers SET next_run_at = NULL
    WHERE org_id = ${orgId} AND trigger_id IN ${sql.in(
      found.map((row) => deferralTriggerId(row.itemId, "due")),
    )}`;
  const stopped = found.flatMap((row) =>
    row.outcome === "undone"
      ? [deferralTriggerId(row.itemId, "heads_up"), deferralTriggerId(row.itemId, "due")]
      : [],
  );
  if (stopped.length > 0) yield* pauseTriggers(orgId, stopped, nowMs);
  return kept;
});

/** Every step of the clear, in the caller's transaction. */
const clearInTransaction = Effect.fn("KinClearAllChats.clearInTransaction")(function* <E, R>(
  orgId: KinOrgId,
  beforeCommit: (report: ClearAllChatsReport) => Effect.Effect<void, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const audit = yield* Audit.make;
  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const before = yield* tableCounts();
  const problemsBefore = yield* foreignKeyProblems();
  const chainBefore = yield* audit.verify({ orgId });
  const statesBefore = yield* stateCounts(orgId);
  const [sending] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
    FROM kin_connection_asks WHERE org_id = ${orgId} AND state = 'sending'`;
  const [old] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
    FROM kin_agent_threads WHERE org_id = ${orgId}`;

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

  // Before any card goes: an outcome only a card held moves onto its run.
  const keptOutcomes = yield* keepCardOutcomes(orgId, nowMs);

  // Only chats with something in them, so a second run changes nothing.
  const chats = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM kin_chats c
    WHERE c.org_id = ${orgId} AND (
      EXISTS (SELECT 1 FROM kin_messages m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_widgets w WHERE w.org_id = c.org_id AND w.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_chat_pins p WHERE p.org_id = c.org_id AND p.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_turn_figures f WHERE f.org_id = c.org_id AND f.chat_id = c.chat_id)
      OR EXISTS (SELECT 1 FROM kin_floor_runs r WHERE r.org_id = c.org_id AND r.chat_id = c.chat_id))
    ORDER BY c.chat_id`;
  for (const { chatId } of chats) {
    const id = KinChatId.make(chatId);
    // Every file keeps its name and readers; the sweep removes those no row names.
    const files = yield* sql<{ id: string }>`SELECT DISTINCT attachment_id AS id
      FROM kin_message_attachments WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
    yield* keepFileAccess({ orgId, chatId: id, ids: files.map((row) => row.id), keptAtMs: nowMs });
    yield* repo.clearChat({ orgId, chatId: id, clearedAt: nowIso, clearedAtMs: nowMs });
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
  yield* blankDrafts(sql, orgId, nowMs);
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

  // Every agent starts a new conversation; the old ones stay in T3, unread by Kin.
  yield* sql`UPDATE kin_agent_threads SET ended_at = ${nowIso}
    WHERE org_id = ${orgId} AND ended_at IS NULL`;
  yield* sql`UPDATE kin_leads SET thread_id = NULL WHERE org_id = ${orgId} AND thread_id IS NOT NULL`;
  yield* sql`DELETE FROM kin_session_seen WHERE org_id = ${orgId}`;

  const groups = yield* deleteGroups(orgId);

  // No queued work answers what is gone: a message, card, reaction, question, ask, bill read or
  // removed comment. Reminders, routines, mail and GitHub still run, and kept their groups above.
  const commented =
    comments.length === 0
      ? sql`0`
      : sql`(json_extract(json, '$.reason') = 'commented'
          AND json_extract(json, '$.recordId') || '#' || json_extract(json, '$.seq')
            IN ${sql.in(comments.map((row) => `${row.recordId}#${row.seq}`))})`;
  yield* sql`UPDATE kin_events SET state = 'expired'
    WHERE org_id = ${orgId} AND state IN ('queued', 'claimed') AND (
      ${answersChat(sql)}
      OR ${commented})`;

  // Pushes about chats; what a remaining push was about stays.
  yield* sql`DELETE FROM kin_push_sent WHERE org_id = ${orgId}
    AND (chat_id IS NOT NULL OR message_id IS NOT NULL)`;
  yield* sql`DELETE FROM kin_push_outcomes WHERE org_id = ${orgId}
    AND (chat_id IS NOT NULL OR message_id IS NOT NULL)`;
  yield* sql`DELETE FROM kin_push_about WHERE org_id = ${orgId}
    AND ref NOT IN (SELECT topic FROM kin_push_sent WHERE org_id = ${orgId})
    AND ref NOT IN (SELECT message_id FROM kin_messages WHERE org_id = ${orgId})`;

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
  const changed = Object.fromEntries([
    ...Object.entries(statesBefore).flatMap(([what, count]) =>
      count - (statesAfter[what] ?? 0) > 0 ? [[what, count - (statesAfter[what] ?? 0)]] : [],
    ),
    ...(keptOutcomes.length > 0 ? [[KEPT_OUTCOMES, keptOutcomes.length]] : []),
  ]);
  const tables = [...before].map(([table, rows]) => ({
    table,
    before: rows,
    after: after.get(table) ?? 0,
  }));
  const report = {
    orgId,
    chatsCleared: chats.length,
    groupsDeleted: groups.deleted,
    groupsKept: groups.kept,
    groupPointersLeft: groups.left,
    tables,
    changed,
    keptOutcomes,
    sending: sending?.count ?? 0,
    oldAgentConversations: old?.count ?? 0,
    empty:
      chats.length === 0 &&
      groups.deleted === 0 &&
      Object.keys(changed).length === 0 &&
      tables.every((row) => row.before === row.after),
  } satisfies ClearAllChatsReport;
  yield* beforeCommit(report);
  return report;
});

/**
 * The clear in one transaction. `beforeCommit` sees the report last, inside it: a failure there
 * (a backup that doesn't match, mail still sending) rolls everything back.
 */
export const runClearInTransaction = Effect.fn("KinClearAllChats.run")(function* <E, R>(
  orgId: KinOrgId,
  beforeCommit: (report: ClearAllChatsReport) => Effect.Effect<void, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(clearInTransaction(orgId, beforeCommit));
});
