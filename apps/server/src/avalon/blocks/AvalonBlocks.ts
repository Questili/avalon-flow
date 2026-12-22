import {
  AVALON_BLOCK_DETAIL_CODES,
  AVALON_BLOCK_NOTE_RULES,
  type AvalonBlockDetail,
  type AvalonChatId,
  type AvalonAgentId,
  type AvalonBlockRuleId,
  type AvalonEvent,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonRpcs,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS, WEEK_MS } from "../durations.ts";
import { CHAT_ANSWER_TAGS } from "../lead/Audience.ts";
import type { RecordedToolAttempt } from "../lead/AgentSession.ts";

const ATTEMPTS = {
  "item/commandExecution/requestApproval": "shell",
  execCommandApproval: "shell",
  "terminal/create": "shell",
  bash: "shell",
  read: "file_read",
  grep: "Grep",
  glob: "Glob",
  edit: "file_change",
  webfetch: "WebFetch",
  websearch: "WebSearch",
  external_directory: "permission",
  "item/fileChange/requestApproval": "file_change",
  applyPatchApproval: "file_change",
  "fs/write_text_file": "file_change",
  "fs/read_text_file": "file_read",
  "session/request_permission": "permission",
  "item/permissions/requestApproval": "permission",
  Bash: "Bash",
  PowerShell: "PowerShell",
  BashOutput: "BashOutput",
  KillShell: "KillShell",
  KillBash: "KillBash",
  Monitor: "Monitor",
  Read: "Read",
  Grep: "Grep",
  Glob: "Glob",
  Edit: "Edit",
  MultiEdit: "MultiEdit",
  Write: "Write",
  NotebookEdit: "NotebookEdit",
  WebSearch: "WebSearch",
  WebFetch: "WebFetch",
  Task: "Task",
  Agent: "Agent",
  Workflow: "Workflow",
  other_tool: "other_tool",
} as const;

type ProviderAttempt = (typeof ATTEMPTS)[keyof typeof ATTEMPTS] | "unknown_tool";
const providerAttempts: Readonly<Partial<Record<string, ProviderAttempt>>> = ATTEMPTS;
export const providerAttempt = (name: string): ProviderAttempt =>
  (Object.hasOwn(providerAttempts, name) ? providerAttempts[name] : undefined) ?? "unknown_tool";

type Attempt =
  | ReturnType<typeof providerAttempt>
  | RecordedToolAttempt
  | (typeof AvalonRpcs)[number]["_tag"]
  | "turn"
  | "notice"
  | "relay"
  | "reply"
  | "chat_write"
  | "chat_read"
  | "memory_write"
  | "mail_rule"
  | "bill_mail"
  | "outside_server";

type BlockPlace =
  | "owner"
  | "shared"
  | "delegated"
  | "bills"
  | "review"
  | "triage"
  | "teammate"
  | "chat"
  | "member"
  | "co_owner"
  | "unknown";

export interface BlockHit {
  readonly rule: AvalonBlockRuleId;
  readonly attempted: Attempt;
  readonly place: BlockPlace;
  readonly orgId: AvalonOrgId;
  readonly agentId?: AvalonAgentId | undefined;
  readonly personId?: AvalonPersonId | undefined;
  readonly wakeupId?: string | undefined;
  readonly chatId?: AvalonChatId | undefined;
  readonly detail?: AvalonBlockDetail | undefined;
  readonly releaseAt?: number | undefined;
  readonly threadId?: ThreadId | undefined;
}

/** Set while a read tool runs on a reader (`mcp/readTools.ts`), which records these after it. */
export const heldBlocks = Context.Reference<Array<BlockHit> | undefined>(
  "t3/avalon/blocks/AvalonBlocks/heldBlocks",
  { defaultValue: () => undefined },
);

export const record = Effect.fn("AvalonBlocks.record")(
  function* (hit: BlockHit) {
    const held = yield* heldBlocks;
    if (held !== undefined) {
      held.push(hit);
      return;
    }
    const sql = yield* SqlClient.SqlClient;
    const details: Partial<Record<AvalonBlockRuleId, ReadonlyArray<AvalonBlockDetail>>> =
      AVALON_BLOCK_DETAIL_CODES;
    const detail =
      hit.detail !== undefined && details[hit.rule]?.includes(hit.detail) ? hit.detail : null;
    const releaseAt =
      hit.releaseAt !== undefined && Number.isSafeInteger(hit.releaseAt) && hit.releaseAt >= 0
        ? hit.releaseAt
        : null;
    const threadChat =
      hit.threadId === undefined
        ? sql`NULL`
        : sql`(
      SELECT COALESCE((SELECT w.reply_chat_id FROM avalon_wakeups w WHERE w.org_id = t.org_id
          AND w.thread_id = t.thread_id AND w.status = 'running'), t.chat_id,
        CASE WHEN l.thread_id = t.thread_id THEN l.owner_chat_id END)
      FROM avalon_agent_threads t
      LEFT JOIN avalon_leads l ON l.org_id = t.org_id AND l.agent_id = t.agent_id
      WHERE t.org_id = ${hit.orgId} AND t.thread_id = ${hit.threadId} AND t.ended_at IS NULL
      ORDER BY t.started_at DESC LIMIT 1
    )`;
    const turnChat =
      hit.chatId !== undefined
        ? sql`${hit.chatId}`
        : hit.wakeupId === undefined || hit.agentId === undefined
          ? threadChat
          : sql`(
        SELECT COALESCE((
          SELECT json_extract(e.json, '$.chatId') FROM avalon_events e
          WHERE e.org_id = w.org_id AND e.agent_id = w.agent_id
            AND e.event_id IN (
              SELECT active.event_id FROM avalon_events active
              WHERE active.org_id = w.org_id AND active.agent_id = w.agent_id AND active.wakeup_id = w.wakeup_id
              UNION SELECT value FROM json_each(w.event_ids)
            )
            AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)} AND json_extract(e.json, '$.chatId') IS NOT NULL
          ORDER BY e.priority, e.received_at, e.event_id LIMIT 1
        ), l.owner_chat_id)
        FROM avalon_wakeups w LEFT JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id
        WHERE w.org_id = ${hit.orgId} AND w.wakeup_id = ${hit.wakeupId} AND w.agent_id = ${hit.agentId}
      )`;
    const chatId =
      hit.chatId === undefined &&
      hit.threadId === undefined &&
      (hit.wakeupId === undefined || hit.agentId === undefined)
        ? sql`NULL`
        : sql`(SELECT c.chat_id FROM avalon_chats c
        WHERE c.org_id = ${hit.orgId} AND c.chat_id = ${turnChat})`;
    yield* sql`INSERT INTO avalon_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id,
        wakeup_id, chat_id, detail, release_at)
      VALUES (${yield* Clock.currentTimeMillis}, ${hit.rule}, ${hit.attempted}, ${hit.place},
        ${hit.orgId}, ${hit.agentId ?? null}, ${hit.personId ?? null}, ${hit.wakeupId ?? null},
        ${chatId}, ${detail}, ${releaseAt})`;
  },
  Effect.catchCause(() =>
    Effect.logWarning("Avalon Flow couldn't record a blocked action", { dropped: 1 }),
  ),
);

export const eventAsker = (event: AvalonEvent) =>
  ("origin" in event ? event.origin?.personId : undefined) ??
  ("askedBy" in event ? event.askedBy : undefined) ??
  (event.provenance._tag === "human" ? event.provenance.personId : undefined);

export const onlyAsker = (people: Iterable<AvalonPersonId | undefined>) => {
  const distinct = new Set(Array.from(people).filter((person) => person !== undefined));
  return distinct.size === 1 ? distinct.values().next().value : undefined;
};

export const turnAsker = Effect.fn("AvalonBlocks.turnAsker")(
  function* (turn: {
    readonly orgId: AvalonOrgId;
    readonly wakeupId: string;
    readonly agentId: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ personId: AvalonPersonId }>`
      WITH contributing(event_id) AS (
        SELECT event_id FROM avalon_events WHERE org_id = ${turn.orgId}
          AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
        UNION
        SELECT ids.value FROM avalon_wakeups w JOIN json_each(w.event_ids) ids
        WHERE w.org_id = ${turn.orgId} AND w.agent_id = ${turn.agentId} AND w.wakeup_id = ${turn.wakeupId}
      )
      SELECT DISTINCT p.person_id AS "personId"
      FROM contributing ids JOIN avalon_events e ON e.event_id = ids.event_id
      JOIN avalon_people p ON p.org_id = e.org_id AND p.person_id = COALESCE(
        json_extract(e.json, '$.origin.personId'),
        json_extract(e.json, '$.askedBy'),
        CASE WHEN json_extract(e.json, '$.provenance._tag') = 'human'
          THEN json_extract(e.json, '$.provenance.personId') END)
      WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      ORDER BY p.person_id LIMIT 2`;
    return rows.length === 1 ? rows[0]?.personId : undefined;
  },
  Effect.catchCause(() =>
    Effect.logWarning("Avalon Flow couldn't identify the asker of a blocked action").pipe(
      Effect.as(undefined),
    ),
  ),
);

const top = Effect.fn("AvalonBlocks.top")(function* (orgId: AvalonOrgId, sinceDays: number) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - Math.min(WEEK_MS, sinceDays * DAY_MS);
  return yield* sql<{
    rule: string;
    attempted: string;
    place: string;
    detail: string | null;
    count: number;
  }>`
    SELECT rule, attempted, place, detail, COUNT(*) AS count FROM avalon_gate_hits
    WHERE org_id = ${orgId} AND at >= ${since} AND rule NOT IN ${sql.in(AVALON_BLOCK_NOTE_RULES)}
    GROUP BY rule, attempted, place, detail ORDER BY count DESC, rule, attempted, place, detail`;
});

export interface RecentFilter {
  readonly days: number;
  readonly rule?: string | undefined;
  readonly attempted?: string | undefined;
  readonly place?: string | undefined;
  readonly detail?: string | null | undefined;
  readonly chatId?: string | undefined;
  readonly wakeupId?: string | undefined;
  readonly before?: { readonly at: number; readonly seq: number } | undefined;
  readonly limit: number;
}

const recent = Effect.fn("AvalonBlocks.recent")(function* (
  orgId: AvalonOrgId,
  filter: RecentFilter,
) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - Math.min(WEEK_MS, filter.days * DAY_MS);
  const match = (column: string, value: string | undefined) =>
    value === undefined ? sql`` : sql`AND ${sql.literal(column)} = ${value}`;
  const before =
    filter.before === undefined
      ? sql``
      : sql`AND (h.at < ${filter.before.at} OR (h.at = ${filter.before.at} AND h.rowid < ${filter.before.seq}))`;
  // Releasing events clears their wakeup_id, not the wake-up’s snapshot of event_ids.
  const chat =
    filter.chatId === undefined
      ? sql``
      : sql`AND (h.chat_id = ${filter.chatId} OR (h.chat_id IS NULL AND h.wakeup_id IS NOT NULL AND (
          EXISTS (SELECT 1 FROM avalon_events e WHERE e.wakeup_id = h.wakeup_id AND e.org_id = h.org_id
            AND json_extract(e.json, '$.chatId') = ${filter.chatId})
          OR EXISTS (SELECT 1 FROM avalon_wakeups w JOIN json_each(w.event_ids) ids
            JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.event_id = ids.value
            WHERE w.org_id = h.org_id AND w.wakeup_id = h.wakeup_id
              AND json_extract(e.json, '$.chatId') = ${filter.chatId})
          OR EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = h.org_id
            AND m.chat_id = ${filter.chatId} AND m.source_wakeup_id = h.wakeup_id))))`;
  const detail =
    filter.detail === null ? sql`AND h.detail IS NULL` : match("h.detail", filter.detail);
  const rows = yield* sql<{
    seq: number;
    at: number;
    rule: string;
    attempted: string;
    place: string;
    agentId: string | null;
    agentName: string | null;
    personId: string | null;
    personName: string | null;
    wakeupId: string | null;
    chatId: string | null;
    detail: string | null;
    releaseAt: number | null;
  }>`
    SELECT h.rowid AS seq, h.at, h.rule, h.attempted, h.place, h.agent_id AS "agentId",
      a.display_name AS "agentName", h.person_id AS "personId", p.display_name AS "personName",
      h.wakeup_id AS "wakeupId", h.chat_id AS "chatId", h.detail, h.release_at AS "releaseAt"
    FROM avalon_gate_hits h
    LEFT JOIN avalon_agents a ON a.org_id = h.org_id AND a.agent_id = h.agent_id
    LEFT JOIN avalon_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
    WHERE h.org_id = ${orgId} AND h.at >= ${since}
      ${match("h.rule", filter.rule)} ${match("h.attempted", filter.attempted)}
      ${match("h.place", filter.place)} ${match("h.wakeup_id", filter.wakeupId)} ${before} ${chat} ${detail}
    ORDER BY h.at DESC, h.rowid DESC LIMIT ${filter.limit + 1}`;
  const page = rows.slice(0, filter.limit);
  const last = page.at(-1);
  return {
    rows: page,
    next: rows.length > filter.limit && last !== undefined ? { at: last.at, seq: last.seq } : null,
  };
});

export class AvalonBlocks extends Context.Service<AvalonBlocks, Effect.Success<typeof make>>()(
  "t3/avalon/blocks/AvalonBlocks",
) {}

const make = Effect.map(SqlClient.SqlClient, (sql) => ({
  record: (...args: Parameters<typeof record>) =>
    record(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  top: (...args: Parameters<typeof top>) =>
    top(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  recent: (...args: Parameters<typeof recent>) =>
    recent(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
}));

export const layer = Layer.effect(AvalonBlocks, make);
