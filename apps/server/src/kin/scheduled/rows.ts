import {
  KinScheduledId,
  KinTriggerSchedule,
  type KinOrgId,
  type KinPersonAccess,
  type MemoryItemHead,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { accessSql } from "../people/KinAccess.ts";
import { hostTimeZone } from "../triggers/kinSchedules.ts";

export const decodeSchedule = Schema.decodeUnknownEffect(Schema.fromJsonString(KinTriggerSchedule));

export const rememberSchedule = Effect.fn("KinScheduled.rememberMemory")(function* (
  item: MemoryItemHead,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  if (item.said_by === undefined) {
    yield* sql`DELETE FROM kin_scheduled_memory WHERE org_id = ${item.orgId} AND id = ${id}`;
    return;
  }
  yield* sql`INSERT INTO kin_scheduled_memory (org_id, id, item_id, owner_person_id, chat_id, title, words)
    SELECT p.org_id, ${id}, ${item.id}, p.person_id, c.chat_id, ${item.title}, ${item.what ?? item.title}
    FROM kin_people p LEFT JOIN kin_chats c ON c.org_id = p.org_id AND c.chat_id = ${item.chat ?? null}
    WHERE p.org_id = ${item.orgId} AND p.person_id = ${item.said_by}
      AND NOT EXISTS (SELECT 1 FROM kin_scheduled_control x WHERE x.org_id = p.org_id
        AND x.id = ${id} AND x.deleted_at IS NOT NULL)
    ON CONFLICT (org_id, id) DO UPDATE SET owner_person_id = excluded.owner_person_id,
      chat_id = excluded.chat_id, title = excluded.title, words = excluded.words
    WHERE owner_person_id IS NOT excluded.owner_person_id OR chat_id IS NOT excluded.chat_id
      OR title IS NOT excluded.title OR words IS NOT excluded.words`;
});

export interface SourceRow {
  readonly id: KinScheduledId;
  readonly kind: "native" | "memory" | "once";
  readonly itemId: string;
  readonly ownerId: string;
  readonly ownerName: string;
  readonly ownerAccess: KinPersonAccess;
  readonly ownerLeft: number;
  readonly title: string;
  readonly words: string;
  readonly agentId: string | null;
  readonly agentName: string | null;
  readonly chatId: string | null;
  readonly chatName: string | null;
  readonly on: number;
  readonly completed: number;
  readonly repeats: number;
  readonly agentRuns: number;
  readonly schedule: string;
  readonly zone: string;
  readonly dueAt: number | null;
  readonly dueState: string | null;
  readonly nextAt: number | null;
  readonly createdAt: number;
  readonly pausedAt: number | null;
  readonly pausedBy: string | null;
  readonly pausedName: string | null;
  readonly pausedByOwner: number | null;
  readonly note: string | null;
  readonly waitingUntil: number | null;
  readonly waitingFire: string | null;
}

export const scheduleRows = Effect.fn("KinScheduled.rows")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  filter: { readonly owner?: string; readonly id?: string; readonly upcoming?: boolean } = {},
) {
  const where = (id: string, owner: string) =>
    sql`${filter.id === undefined ? sql`` : sql`AND ${sql.literal(id)} = ${filter.id}`}
      ${filter.owner === undefined ? sql`` : sql`AND ${sql.literal(owner)} = ${filter.owner}`}`;
  return yield* sql<SourceRow>`WITH source AS (
    SELECT s.org_id, 'native:' || s.schedule_id AS id, 'native' AS kind, s.schedule_id AS item_id,
      s.said_by AS owner_id, s.agent_id, s.chat_id, n.title,
      CASE WHEN s.content_sha256 IS NULL THEN '' ELSE n.prompt END AS words,
      COALESCE(s.pending_enabled, n.enabled) AS on_switch,
      json_extract(n.schedule_json, '$.type') = 'once' AND n.next_run_at IS NULL
        AND n.last_run_at IS NOT NULL AS completed,
      json_extract(n.schedule_json, '$.type') <> 'once' AS repeats, 1 AS agent_runs,
      n.schedule_json AS schedule, COALESCE(s.scheduled_zone, ${hostTimeZone()}) AS zone,
      NULL AS due_at, NULL AS due_state, unixepoch(n.next_run_at, 'subsec') * 1000 AS next_at, s.created_at
    FROM kin_schedules s JOIN scheduled_tasks n ON n.task_id = s.task_id
    WHERE s.org_id = ${orgId} AND s.check_in = 0 AND s.deleted_at IS NULL
      AND (s.source_event NOT LIKE 'kin-settings:%' OR s.source_event = 'kin-settings:scheduled:' || s.org_id || ':' || s.schedule_id)
      ${where("'native:' || s.schedule_id", "s.said_by")}
    UNION ALL
    SELECT m.org_id, m.id, CASE WHEN d.item_id IS NOT NULL THEN 'once' ELSE 'memory' END,
      m.item_id, m.owner_person_id, COALESCE(c.lead_agent_id, l.agent_id, CASE WHEN c.kind = 'direct'
        THEN substr(c.direct_key, instr(c.direct_key, ':') + 1) END), m.chat_id, m.title, m.words,
      CASE WHEN d.item_id IS NOT NULL THEN 1 ELSE t.enabled AND NOT k.paused END,
      d.item_id IS NOT NULL AND d.state NOT IN ('armed','snoozed'), d.item_id IS NULL,
      d.on_due IS NULL OR d.on_due <> 'remind', t.schedule_json, t.time_zone, d.due_at,
      d.state, t.next_run_at, t.created_at
    FROM kin_scheduled_memory m JOIN kin_triggers t ON t.org_id = m.org_id AND t.trigger_id = m.id
    LEFT JOIN kin_scheduled_tasks k ON k.org_id = m.org_id AND k.item_id = m.item_id AND m.id LIKE 'schedule:%'
    LEFT JOIN kin_deferral_runs d ON d.org_id = m.org_id AND d.item_id = m.item_id AND m.id LIKE 'deferral:%'
    LEFT JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    LEFT JOIN kin_leads l ON l.org_id = m.org_id AND l.owner_chat_id = c.chat_id
    WHERE m.org_id = ${orgId} AND (k.state = 'active' OR (d.item_id IS NOT NULL
      AND d.state NOT IN ('disarmed','undone')))
      ${where("m.id", "m.owner_person_id")}
  )
  SELECT s.id, s.kind, s.item_id AS "itemId", s.owner_id AS "ownerId", p.display_name AS "ownerName",
    ${sql.literal(accessSql("p"))} AS "ownerAccess", p.removed_at IS NOT NULL AS "ownerLeft",
    s.title, s.words, s.agent_id AS "agentId", a.name AS "agentName", s.chat_id AS "chatId",
    COALESCE(c.title, a.name) AS "chatName", s.on_switch AS "on", s.completed, s.repeats,
    s.agent_runs AS "agentRuns", s.schedule, s.zone, s.due_at AS "dueAt", s.due_state AS "dueState",
    s.next_at AS "nextAt", s.created_at AS "createdAt", x.paused_at AS "pausedAt",
    x.paused_by AS "pausedBy", who.display_name AS "pausedName",
    x.paused_by_owner AS "pausedByOwner", x.note, x.waiting_until AS "waitingUntil",
    x.waiting_fire AS "waitingFire"
  FROM source s JOIN kin_people p ON p.org_id = s.org_id AND p.person_id = s.owner_id
  LEFT JOIN kin_leads a ON a.org_id = s.org_id AND a.agent_id = s.agent_id
  LEFT JOIN kin_chats c ON c.org_id = s.org_id AND c.chat_id = s.chat_id
  LEFT JOIN kin_scheduled_control x ON x.org_id = s.org_id AND x.id = s.id
  LEFT JOIN kin_people who ON who.org_id = x.org_id AND who.person_id = x.paused_by
  WHERE s.org_id = ${orgId} AND x.deleted_at IS NULL
    ${filter.upcoming === true ? sql`AND NOT s.completed` : sql``}
  ORDER BY s.next_at IS NULL, s.next_at, s.id`.pipe(NodeSqliteClient.readOnly);
});

export const personAccess = Effect.fn("KinScheduled.personAccess")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  personId: string,
) {
  const [row] = yield* sql<{ access: KinPersonAccess; zone: string | null }>`SELECT
      ${sql.literal(accessSql("p"))} AS access, time_zone AS zone
    FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
      AND p.removed_at IS NULL ORDER BY person_id`.pipe(NodeSqliteClient.readOnly);
  return row;
});

export const scheduledId = (kind: "native" | "memory" | "once", itemId: string) =>
  KinScheduledId.make(
    kind === "native"
      ? `native:${itemId}`
      : kind === "memory"
        ? `schedule:${itemId}`
        : `deferral:${itemId}:due`,
  );
