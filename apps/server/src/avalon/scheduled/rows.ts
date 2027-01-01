import { nativeSetupMissing, reminderSetupMissing, teammateScheduleSql } from "./personal.ts";
import type { AvalonOrgId, AvalonPersonAccess } from "@t3tools/contracts/avalonChat";
import type { MemoryItemHead } from "@t3tools/contracts/avalonLead";
import type { AvalonScheduledId } from "@t3tools/contracts/avalonScheduled";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonTriggerSchedule } from "@t3tools/contracts/avalonTriggers";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { accessSql, ownerInChatSql } from "../people/AvalonAccess.ts";
import { SEEDED_CHECK_IN_IDS } from "../pulse/checkInSeeds.ts";
import { hostTimeZone } from "../triggers/avalonSchedules.ts";
import { scheduleWords } from "../triggers/scheduleLive.ts";
import { LIVE_RUN_STATES, scheduledMoved } from "./wait.ts";

export const decodeSchedule = Schema.decodeUnknownEffect(
  Schema.fromJsonString(AvalonTriggerSchedule),
);

const scheduleSetter = Effect.fn("AvalonScheduled.setter")(function* (
  sql: SqlClient.SqlClient,
  item: MemoryItemHead,
  legacyHandles = false,
) {
  if (item.said_by === undefined) return undefined;
  const chatSource =
    item.chat !== undefined &&
    item.source_event !== undefined &&
    (item.trust === "owner" || item.trust === "member");
  const [person] = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM avalon_people p
    LEFT JOIN avalon_events e ON e.org_id = p.org_id AND e.event_id = ${chatSource ? item.source_event : null}
    WHERE p.org_id = ${item.orgId} AND p.person_id = COALESCE(
      CASE WHEN json_valid(e.json) AND json_extract(e.json, '$.provenance._tag') = 'human'
        THEN json_extract(e.json, '$.provenance.personId') END,
      (SELECT a.person_id FROM avalon_people a WHERE a.org_id = p.org_id
        AND (a.person_id = ${item.said_by} OR (${chatSource || legacyHandles ? 1 : 0} = 1
          AND (a.handle = ${item.said_by} OR
            (${item.said_by} = 'owner' AND ${sql.literal(accessSql("a"))} = 'owner'))))
        ORDER BY
          CASE WHEN ${item.said_by} = 'owner' AND ${sql.literal(accessSql("a"))} = 'owner' THEN 0
            WHEN a.person_id = ${item.said_by} THEN 1 ELSE 2 END,
          a.removed_at IS NOT NULL, a.person_id LIMIT 1))
    ORDER BY p.person_id LIMIT 1`;
  return person?.personId;
});

export const reminderPerson = (sql: SqlClient.SqlClient, item: MemoryItemHead) =>
  item.trust === "owner" || item.trust === "member"
    ? scheduleSetter(sql, item, true)
    : Effect.undefined;

export const rememberSchedule = Effect.fn("AvalonScheduled.rememberMemory")(function* (
  item: MemoryItemHead,
  id: string,
  agent?: { readonly ownerPersonId: string; readonly ownerChatId: string } | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const setter = agent === undefined ? yield* scheduleSetter(sql, item) : agent?.ownerPersonId;
  if (setter === undefined) {
    const dropped = yield* sql`DELETE FROM avalon_scheduled_memory
      WHERE org_id = ${item.orgId} AND id = ${id} RETURNING id`;
    if (dropped.length > 0) yield* scheduledMoved(item.orgId);
    return;
  }
  const kept =
    yield* sql`INSERT INTO avalon_scheduled_memory (org_id, id, item_id, owner_person_id, chat_id, title, words)
    SELECT p.org_id, ${id}, ${item.id}, p.person_id, c.chat_id, ${item.title}, ${item.what ?? item.title}
    FROM avalon_people p LEFT JOIN avalon_chats c ON c.org_id = p.org_id AND c.chat_id = ${agent?.ownerChatId ?? item.chat ?? null}
    WHERE p.org_id = ${item.orgId} AND p.person_id = ${setter}
      AND NOT EXISTS (SELECT 1 FROM avalon_scheduled_control x WHERE x.org_id = p.org_id
        AND x.id = ${id} AND x.deleted_at IS NOT NULL)
    ON CONFLICT (org_id, id) DO UPDATE SET owner_person_id = excluded.owner_person_id,
      chat_id = excluded.chat_id, title = excluded.title, words = excluded.words
    WHERE owner_person_id IS NOT excluded.owner_person_id OR chat_id IS NOT excluded.chat_id
      OR title IS NOT excluded.title OR words IS NOT excluded.words RETURNING id`;
  if (kept.length > 0) yield* scheduledMoved(item.orgId);
});

export interface SourceRow {
  readonly id: AvalonScheduledId;
  readonly kind: "native" | "memory" | "once";
  readonly itemId: string;
  readonly checkIn: number;
  readonly seeded: number;
  readonly ownerId: string;
  readonly ownerName: string;
  readonly ownerAccess: AvalonPersonAccess;
  readonly ownerLeft: number;
  readonly title: string;
  readonly words: string;
  readonly agentId: string | null;
  readonly agentName: string | null;
  readonly chatId: string | null;
  readonly chatName: string | null;
  readonly on: number;
  readonly completed: number;
  /** Its time came and its card asks a person what to do: over for the scheduler, not for them. */
  readonly asks: number;
  /** That card, where the reader may answer it. */
  readonly asksChatId: string | null;
  readonly asksMessageId: string | null;
  /** A delete leaves its open card offering the reader Start again. */
  readonly startsAgain: number;
  readonly setupMissing: number;
  readonly repeats: number;
  readonly agentRuns: number;
  readonly schedule: string;
  readonly ownerTime: string | null;
  readonly looseAt: string | null;
  readonly snoozedUntil: number | null;
  readonly zone: string;
  readonly dueAt: number | null;
  readonly dueState: string | null;
  readonly nextAt: number | null;
  readonly createdAt: number;
  /** When a completed item settled: its last result, else when its source last changed. */
  readonly finishedAt: number | null;
  readonly pausedAt: number | null;
  readonly pausedBy: string | null;
  readonly pausedName: string | null;
  readonly pausedByOwner: number | null;
  readonly note: string | null;
  readonly waitingUntil: number | null;
  readonly waitingFire: string | null;
  /** What starts it when no time does, to its person alone (`triggers/mailWish.ts`). */
  readonly ownMail: string | null;
  /** Whether `filter.reader` is a current person member of the item's chat. */
  readonly readerIn: number;
  readonly runState: "starting" | "running" | null;
}

export const activeCheckIns = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql<{ readonly itemId: string; readonly runState: "starting" | "running" }>`
    SELECT s.schedule_id AS "itemId",
      CASE WHEN MAX(e.state = 'claimed') THEN 'running' ELSE 'starting' END AS "runState"
    FROM avalon_schedules s
    -- Read every few seconds: CROSS JOIN starts at the schedules, not at the company's every event.
    CROSS JOIN avalon_events e ON e.org_id = s.org_id AND e.agent_id = s.agent_id
      AND e.state IN ('queued', 'claimed') AND e.tag = 'pulse'
      AND CASE WHEN json_valid(e.json) THEN json_extract(e.json, '$.checkIn.scheduleId') END = s.schedule_id
    WHERE s.org_id = ${orgId} AND s.check_in = 1 AND s.deleted_at IS NULL
    GROUP BY s.schedule_id ORDER BY s.schedule_id`;

/** What anyone but its person reads for a schedule set in their private turn. */
export const PRIVATE_SCHEDULE_TITLE = "Private schedule";

export const scheduleRows = Effect.fn("AvalonScheduled.rows")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  filter: {
    readonly owner?: string;
    readonly id?: string;
    readonly finishedSince?: number;
    readonly reader?: string;
    readonly includeCheckIns?: boolean;
  } = {},
) {
  // One set in a turn private to its person (`private_to`): anyone else reads only that it exists.
  const hidden =
    filter.reader === undefined
      ? sql`0`
      : sql`(s.private_to IS NOT NULL AND s.private_to <> ${filter.reader})`;
  const where = (id: string, owner: string) =>
    sql`${filter.id === undefined ? sql`` : sql`AND ${sql.literal(id)} = ${filter.id}`}
      ${filter.owner === undefined ? sql`` : sql`AND ${sql.literal(owner)} = ${filter.owner}`}`;
  return yield* sql<SourceRow>`WITH source AS (
    SELECT s.org_id, 'native:' || s.schedule_id AS id, 'native' AS kind, s.schedule_id AS item_id,
      s.said_by AS owner_id, s.agent_id, s.chat_id,
      CASE WHEN ${hidden} THEN ${PRIVATE_SCHEDULE_TITLE} ELSE ${scheduleWords(sql, "title")} END AS title,
      CASE WHEN s.content_sha256 IS NULL OR ${hidden} THEN '' ELSE ${scheduleWords(sql, "prompt")} END AS words,
      COALESCE(s.pending_enabled, n.enabled) AS on_switch,
      CASE WHEN ${nativeSetupMissing(sql)} THEN 1
        WHEN NOT EXISTS (SELECT 1 FROM avalon_agents a JOIN avalon_leads l ON l.org_id = a.org_id
          AND l.agent_id = a.agent_id WHERE a.org_id = s.org_id AND a.agent_id = s.agent_id
          AND a.role = 'lead' AND a.retired_at IS NULL) THEN 2 ELSE 0 END AS setup_missing,
      json_extract(n.schedule_json, '$.type') = 'once' AND n.next_run_at IS NULL
        AND n.last_run_at IS NOT NULL AS completed,
      json_extract(n.schedule_json, '$.type') <> 'once' AS repeats, 1 AS agent_runs,
      n.schedule_json AS schedule, s.owner_time_json AS owner_time, s.loose_at AS loose_at,
      NULL AS snoozed_until, COALESCE(s.scheduled_zone, ${hostTimeZone()}) AS zone,
      NULL AS due_at, NULL AS due_state, unixepoch(n.next_run_at, 'subsec') * 1000 AS next_at, s.created_at,
      unixepoch(n.last_run_at, 'subsec') * 1000 AS settled_at, s.run_now_at, s.task_id,
      -- A teammate's own check-in is their routine here, theirs to pause, edit and delete.
      s.check_in = 1 AND NOT ${teammateScheduleSql(sql)} AS check_in,
      s.source_event LIKE ${`${STORED_ID.seed}%`}
        OR (s.check_in = 1 AND s.schedule_id IN ${sql.in(SEEDED_CHECK_IN_IDS)}) AS seeded,
      CASE WHEN ${hidden} THEN NULL ELSE s.own_mail_json END AS own_mail
    FROM avalon_schedules s JOIN scheduled_tasks n ON n.task_id = s.task_id
    WHERE s.org_id = ${orgId} AND s.deleted_at IS NULL
      AND (((s.check_in = 0 OR ${teammateScheduleSql(sql)}) AND (s.source_event NOT LIKE ${`${STORED_ID.settings}%`}
        OR s.source_event = ${`${STORED_ID.settings}scheduled:`} || s.org_id || ':' || s.schedule_id))
        ${filter.includeCheckIns ? sql`OR s.check_in = 1` : sql``})
      ${where("'native:' || s.schedule_id", "s.said_by")}
    UNION ALL
    SELECT m.org_id, m.id, CASE WHEN d.item_id IS NOT NULL THEN 'once' ELSE 'memory' END,
      m.item_id, m.owner_person_id, COALESCE(
        CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.reminderAgent') END,
        c.lead_agent_id, l.agent_id, CASE WHEN c.kind = 'direct'
        THEN substr(c.direct_key, instr(c.direct_key, ':') + 1) END),
      m.chat_id, m.title, m.words,
      CASE WHEN d.item_id IS NOT NULL THEN 1 ELSE t.enabled AND NOT k.paused END,
      CASE WHEN ${reminderSetupMissing(sql)} THEN 1
        WHEN NOT (d.item_id IS NOT NULL AND d.state NOT IN ('armed','snoozed'))
          AND EXISTS (SELECT 1 FROM avalon_retirement_holds h WHERE h.org_id = m.org_id
            AND h.kind = 'trigger' AND h.target_id = m.id) THEN 2 ELSE 0 END,
      d.item_id IS NOT NULL AND d.state NOT IN ('armed','snoozed'), d.item_id IS NULL,
      d.on_due IS NULL OR d.on_due <> 'remind'
        OR CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.reminderAgent') IS NOT NULL ELSE 0 END,
      t.schedule_json, NULL, NULL,
      CASE WHEN d.state = 'snoozed' AND json_valid(d.snapshot_json)
        THEN json_extract(d.snapshot_json, '$.snoozedUntil') END,
      t.time_zone, d.due_at,
      d.state, t.next_run_at, t.created_at, d.updated_at, k.run_now_at, NULL, 0, 0, NULL
    FROM avalon_scheduled_memory m JOIN avalon_triggers t ON t.org_id = m.org_id AND t.trigger_id = m.id
    LEFT JOIN avalon_scheduled_tasks k ON k.org_id = m.org_id AND k.item_id = m.item_id AND m.id LIKE 'schedule:%'
    LEFT JOIN avalon_deferral_runs d ON d.org_id = m.org_id AND d.item_id = m.item_id AND m.id LIKE 'deferral:%'
    LEFT JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    LEFT JOIN avalon_leads l ON l.org_id = m.org_id AND l.owner_chat_id = c.chat_id
    WHERE m.org_id = ${orgId} AND (k.state = 'active' OR (d.item_id IS NOT NULL
      AND d.state NOT IN ('disarmed','undone')))
      ${where("m.id", "m.owner_person_id")}
  ), timed AS (
    SELECT s.*, CASE WHEN s.completed THEN COALESCE((SELECT MAX(r.at) FROM avalon_scheduled_results r
      WHERE r.org_id = s.org_id AND r.id = s.id), s.settled_at, s.created_at) END AS finished_at
    FROM source s
  )
  SELECT s.id, s.kind, s.item_id AS "itemId", s.check_in AS "checkIn", s.seeded, s.owner_id AS "ownerId", p.display_name AS "ownerName",
    ${sql.literal(accessSql("p"))} AS "ownerAccess", p.removed_at IS NOT NULL AS "ownerLeft",
    s.title, s.words, s.agent_id AS "agentId", a.name AS "agentName", s.chat_id AS "chatId",
    COALESCE(c.title, a.name) AS "chatName", s.on_switch AS "on", s.completed,
    s.due_state IS 'asked' AS asks, decision.chat_id AS "asksChatId", decision.message_id AS "asksMessageId", s.repeats, s.setup_missing AS "setupMissing",
    s.kind = 'once' AND s.due_state IN ${sql.in(LIVE_RUN_STATES)} AND EXISTS (SELECT 1 FROM avalon_widgets card
      WHERE card.org_id = s.org_id AND card.widget_id = 'deferral:' || s.org_id || ':' || s.item_id
        AND card.closed_at IS NULL
        AND (${ownerInChatSql(sql, orgId, sql`card.chat_id`, sql`${filter.reader ?? null}`)}
          OR (json_extract(card.state_json, '$.askedBy.personId') = ${filter.reader ?? null}
            AND EXISTS (SELECT 1 FROM avalon_chat_members cm WHERE cm.org_id = card.org_id
              AND cm.chat_id = card.chat_id AND cm.person_id = ${filter.reader ?? null}
              AND cm.left_at IS NULL)))) AS "startsAgain",
    s.agent_runs AS "agentRuns", s.schedule, s.owner_time AS "ownerTime", s.loose_at AS "looseAt",
    s.snoozed_until AS "snoozedUntil", s.zone, s.due_at AS "dueAt", s.due_state AS "dueState",
    s.next_at AS "nextAt", s.created_at AS "createdAt", s.finished_at AS "finishedAt", x.paused_at AS "pausedAt",
    x.paused_by AS "pausedBy", who.display_name AS "pausedName",
    x.paused_by_owner AS "pausedByOwner", x.note, x.waiting_until AS "waitingUntil",
    x.waiting_fire AS "waitingFire", s.own_mail AS "ownMail",
    CASE
      ${filter.includeCheckIns ? sql`WHEN pulse.runState IS NOT NULL THEN pulse.runState` : sql``}
      WHEN s.kind <> 'once' AND EXISTS (SELECT 1 FROM avalon_lead_deliveries d
        WHERE d.org_id = s.org_id AND d.status = 'pending' AND d.kind = 'scheduled_task'
          AND d.widget_id = 'scheduled:' || s.org_id || ':' || s.item_id) THEN 'running'
      WHEN s.run_now_at IS NOT NULL OR EXISTS (
        SELECT 1 FROM avalon_trigger_inbox i WHERE i.org_id = s.org_id AND i.consumed_at IS NULL
          AND (i.fire_id LIKE 'scheduled-now:%' OR (s.task_id IS NOT NULL
            AND substr(i.fire_id, 1, length('ns:' || s.task_id || ':tap:')) = 'ns:' || s.task_id || ':tap:'))
          AND CASE WHEN json_valid(i.payload_json) THEN json_extract(i.payload_json, '$.payload.triggerId') END = s.id
      ) THEN 'starting'
    END AS "runState",
    EXISTS (SELECT 1 FROM avalon_chat_members rm
      WHERE rm.org_id = s.org_id AND rm.chat_id = s.chat_id AND rm.principal_kind = 'person'
        AND rm.person_id = ${filter.reader ?? null} AND rm.left_at IS NULL) AS "readerIn"
  FROM timed s JOIN avalon_people p ON p.org_id = s.org_id AND p.person_id = s.owner_id
  ${
    filter.includeCheckIns
      ? sql`LEFT JOIN (${activeCheckIns(sql, orgId)}) pulse
    ON s.check_in = 1 AND pulse.itemId = s.item_id`
      : sql``
  }
  LEFT JOIN avalon_leads a ON a.org_id = s.org_id AND a.agent_id = s.agent_id
  LEFT JOIN avalon_chats c ON c.org_id = s.org_id AND c.chat_id = s.chat_id
  LEFT JOIN avalon_scheduled_control x ON x.org_id = s.org_id AND x.id = s.id
  LEFT JOIN avalon_people who ON who.org_id = x.org_id AND who.person_id = x.paused_by
  LEFT JOIN avalon_widgets decision ON s.due_state = 'asked' AND decision.org_id = s.org_id
    AND decision.widget_id = 'deferral:' || s.org_id || ':' || s.item_id AND decision.closed_at IS NULL
    AND ${ownerInChatSql(sql, orgId, sql`decision.chat_id`, sql`${filter.reader ?? null}`)}
  WHERE s.org_id = ${orgId} AND x.deleted_at IS NULL
    ${filter.finishedSince === undefined ? sql`` : sql`AND (NOT s.completed OR s.due_state IS 'asked' OR s.finished_at >= ${filter.finishedSince})`}
  ORDER BY s.next_at IS NULL, s.next_at, s.id`.pipe(NodeSqliteClient.readOnly);
});

export const personAccess = Effect.fn("AvalonScheduled.personAccess")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  personId: string,
) {
  const [row] = yield* sql<{ access: AvalonPersonAccess; zone: string | null }>`SELECT
      ${sql.literal(accessSql("p"))} AS access, time_zone AS zone
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
      AND p.removed_at IS NULL ORDER BY person_id`.pipe(NodeSqliteClient.readOnly);
  return row;
});

export { scheduledId } from "./wait.ts";
