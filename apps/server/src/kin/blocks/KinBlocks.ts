import type {
  KinAgentId,
  KinBlockRuleId,
  KinEvent,
  KinOrgId,
  KinPersonId,
  KinRpcs,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS, WEEK_MS } from "../durations.ts";
import type { RecordedToolAttempt } from "../lead/AgentSession.ts";

const ATTEMPTS = {
  "item/commandExecution/requestApproval": "shell",
  execCommandApproval: "shell",
  "terminal/create": "shell",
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
  | (typeof KinRpcs)[number]["_tag"]
  | "turn"
  | "notice"
  | "relay"
  | "reply"
  | "chat_write"
  | "chat_read"
  | "memory_write"
  | "mail_rule";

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
  readonly rule: KinBlockRuleId;
  readonly attempted: Attempt;
  readonly place: BlockPlace;
  readonly orgId: KinOrgId;
  readonly agentId?: KinAgentId | undefined;
  readonly personId?: KinPersonId | undefined;
  readonly wakeupId?: string | undefined;
}

/** Set while a read tool runs on a reader (`mcp/readTools.ts`), which records these after it. */
export const heldBlocks = Context.Reference<Array<BlockHit> | undefined>(
  "t3/kin/blocks/KinBlocks/heldBlocks",
  { defaultValue: () => undefined },
);

export const record = Effect.fn("KinBlocks.record")(
  function* (hit: BlockHit) {
    const held = yield* heldBlocks;
    if (held !== undefined) {
      held.push(hit);
      return;
    }
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id)
      VALUES (${yield* Clock.currentTimeMillis}, ${hit.rule}, ${hit.attempted}, ${hit.place},
        ${hit.orgId}, ${hit.agentId ?? null}, ${hit.personId ?? null}, ${hit.wakeupId ?? null})`;
  },
  Effect.catchCause(() =>
    Effect.logWarning("Avalon Flow couldn't record a blocked action", { dropped: 1 }),
  ),
);

export const eventAsker = (event: KinEvent) =>
  ("origin" in event ? event.origin?.personId : undefined) ??
  ("askedBy" in event ? event.askedBy : undefined) ??
  (event.provenance._tag === "human" ? event.provenance.personId : undefined);

export const onlyAsker = (people: Iterable<KinPersonId | undefined>) => {
  const distinct = new Set(Array.from(people).filter((person) => person !== undefined));
  return distinct.size === 1 ? distinct.values().next().value : undefined;
};

export const turnAsker = Effect.fn("KinBlocks.turnAsker")(
  function* (turn: {
    readonly orgId: KinOrgId;
    readonly wakeupId: string;
    readonly agentId: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ personId: KinPersonId }>`
      WITH contributing(event_id) AS (
        SELECT event_id FROM kin_events WHERE org_id = ${turn.orgId}
          AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
        UNION
        SELECT ids.value FROM kin_wakeups w JOIN json_each(w.event_ids) ids
        WHERE w.org_id = ${turn.orgId} AND w.agent_id = ${turn.agentId} AND w.wakeup_id = ${turn.wakeupId}
      )
      SELECT DISTINCT p.person_id AS "personId"
      FROM contributing ids JOIN kin_events e ON e.event_id = ids.event_id
      JOIN kin_people p ON p.org_id = e.org_id AND p.person_id = COALESCE(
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

const top = Effect.fn("KinBlocks.top")(function* (orgId: KinOrgId, sinceDays: number) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - Math.min(WEEK_MS, sinceDays * DAY_MS);
  return yield* sql<{ rule: string; attempted: string; place: string; count: number }>`
    SELECT rule, attempted, place, COUNT(*) AS count FROM kin_gate_hits
    WHERE org_id = ${orgId} AND at >= ${since}
    GROUP BY rule, attempted, place ORDER BY count DESC, rule, attempted, place`;
});

export interface RecentFilter {
  readonly days: number;
  readonly rule?: string | undefined;
  readonly attempted?: string | undefined;
  readonly place?: string | undefined;
  readonly chatId?: string | undefined;
  readonly wakeupId?: string | undefined;
  readonly before?: { readonly at: number; readonly seq: number } | undefined;
  readonly limit: number;
}

const recent = Effect.fn("KinBlocks.recent")(function* (orgId: KinOrgId, filter: RecentFilter) {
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
      : sql`AND h.wakeup_id IS NOT NULL AND (
          EXISTS (SELECT 1 FROM kin_events e WHERE e.wakeup_id = h.wakeup_id AND e.org_id = h.org_id
            AND json_extract(e.json, '$.chatId') = ${filter.chatId})
          OR EXISTS (SELECT 1 FROM kin_wakeups w JOIN json_each(w.event_ids) ids
            JOIN kin_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.event_id = ids.value
            WHERE w.org_id = h.org_id AND w.wakeup_id = h.wakeup_id
              AND json_extract(e.json, '$.chatId') = ${filter.chatId})
          OR EXISTS (SELECT 1 FROM kin_messages m WHERE m.org_id = h.org_id
            AND m.chat_id = ${filter.chatId} AND m.source_wakeup_id = h.wakeup_id))`;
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
  }>`
    SELECT h.rowid AS seq, h.at, h.rule, h.attempted, h.place, h.agent_id AS "agentId",
      a.display_name AS "agentName", h.person_id AS "personId", p.display_name AS "personName",
      h.wakeup_id AS "wakeupId"
    FROM kin_gate_hits h
    LEFT JOIN kin_agents a ON a.org_id = h.org_id AND a.agent_id = h.agent_id
    LEFT JOIN kin_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
    WHERE h.org_id = ${orgId} AND h.at >= ${since}
      ${match("h.rule", filter.rule)} ${match("h.attempted", filter.attempted)}
      ${match("h.place", filter.place)} ${match("h.wakeup_id", filter.wakeupId)} ${before} ${chat}
    ORDER BY h.at DESC, h.rowid DESC LIMIT ${filter.limit + 1}`;
  const page = rows.slice(0, filter.limit);
  const last = page.at(-1);
  return {
    rows: page,
    next: rows.length > filter.limit && last !== undefined ? { at: last.at, seq: last.seq } : null,
  };
});

export class KinBlocks extends Context.Service<KinBlocks, Effect.Success<typeof make>>()(
  "t3/kin/blocks/KinBlocks",
) {}

const make = Effect.map(SqlClient.SqlClient, (sql) => ({
  record: (...args: Parameters<typeof record>) =>
    record(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  top: (...args: Parameters<typeof top>) =>
    top(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  recent: (...args: Parameters<typeof recent>) =>
    recent(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
}));

export const layer = Layer.effect(KinBlocks, make);
