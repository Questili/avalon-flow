import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

const prefix = "personal-deferral:";
const key = (itemId: string, kind: "schedule" | "deferral", sourceEvent: string) =>
  `personal-${kind}:${itemId}:${sourceEvent}`;

export const MEMBER_SCHEDULE_LIMIT = 20;

export const privateDirectChat = Effect.fn("KinScheduled.privateDirectChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const [chat] = yield* sql`SELECT 1 FROM kin_chats c
    JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.left_at IS NULL AND m.person_id = ${personId}
    JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id AND p.removed_at IS NULL
    WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
      AND c.archived_at IS NULL AND c.direct_key = ${`${personId}:${agentId}`}
      AND NOT EXISTS (SELECT 1 FROM kin_chat_members x WHERE x.org_id = c.org_id
        AND x.chat_id = c.chat_id AND x.left_at IS NULL AND
        ((x.principal_kind = 'person' AND x.person_id IS NOT ${personId})
          OR (x.principal_kind = 'agent' AND x.agent_id IS NOT ${agentId})))
    ORDER BY c.chat_id LIMIT 1`;
  return chat !== undefined;
});

type Turn = { readonly orgId: KinOrgId; readonly wakeupId: string };

// The claimed event can be requeued; bind to its ID, not its current wake-up.
export const recordPersonalSetup = (
  sql: SqlClient.SqlClient,
  turn: Turn,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string,
  personId: string,
) =>
  sql`INSERT INTO kin_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
    VALUES (${turn.orgId}, ${turn.wakeupId}, ${key(itemId, kind, sourceEvent)}, ${personId})
    ON CONFLICT DO NOTHING RETURNING 1`;

export const dropPersonalReminderSetup = (sql: SqlClient.SqlClient, turn: Turn, itemId: string) =>
  sql`DELETE FROM kin_lead_tool_calls WHERE org_id = ${turn.orgId}
    AND wakeup_id = ${turn.wakeupId} AND substr(call_key, 1, ${prefix.length + itemId.length + 1}) = ${`${prefix}${itemId}:`}`;

export const personalSetter = Effect.fn("KinScheduled.personalSetter")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string | undefined,
) {
  if (sourceEvent === undefined) return undefined;
  const [row] = yield* sql<{ personId: string }>`SELECT request_hash AS "personId"
    FROM kin_lead_tool_calls WHERE org_id = ${orgId} AND call_key = ${key(itemId, kind, sourceEvent)}
    ORDER BY wakeup_id LIMIT 1`;
  return row?.personId;
});

export const memberScheduleRoom = Effect.fn("KinScheduled.memberScheduleRoom")(function* (
  sql: SqlClient.SqlClient,
  turn: Turn,
  personId: string,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string,
) {
  const [row] = yield* sql<{ count: number; retry: number }>`SELECT
    (SELECT count(*) FROM kin_schedules s WHERE s.org_id = ${turn.orgId}
       AND s.said_by = ${personId} AND s.deleted_at IS NULL AND s.check_in = 0)
    + (SELECT count(*) FROM kin_scheduled_memory m
       JOIN kin_scheduled_tasks t ON t.org_id = m.org_id AND t.item_id = m.item_id
       WHERE m.org_id = ${turn.orgId} AND m.owner_person_id = ${personId}
         AND m.id = 'schedule:' || m.item_id AND t.state = 'active'
         AND NOT EXISTS (SELECT 1 FROM kin_scheduled_control x WHERE x.org_id = m.org_id
           AND x.id = m.id AND x.deleted_at IS NOT NULL))
    + (SELECT count(*) FROM kin_scheduled_memory m
       JOIN kin_deferral_runs d ON d.org_id = m.org_id AND d.item_id = m.item_id
       WHERE m.org_id = ${turn.orgId} AND m.owner_person_id = ${personId}
         AND m.id = 'deferral:' || m.item_id AND d.state IN ('armed', 'snoozed')
         AND NOT EXISTS (SELECT 1 FROM kin_scheduled_control x WHERE x.org_id = m.org_id
           AND x.id = m.id AND x.deleted_at IS NOT NULL))
    + (SELECT count(*) FROM kin_lead_tool_calls c JOIN kin_wakeups w
       ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
       WHERE c.org_id = ${turn.orgId} AND c.request_hash = ${personId}
         AND c.call_key LIKE 'personal-deferral:%'
         AND (w.status = 'running' OR w.memory_commit IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM kin_deferral_runs d WHERE d.org_id = c.org_id
           AND substr(c.call_key, 1, ${prefix.length} + length(d.item_id) + 1)
             = 'personal-deferral:' || d.item_id || ':')) AS count,
    EXISTS (SELECT 1 FROM kin_lead_tool_calls c WHERE c.org_id = ${turn.orgId}
      AND c.wakeup_id = ${turn.wakeupId} AND c.call_key = ${key(itemId, kind, sourceEvent)}
      AND c.request_hash = ${personId}
      AND (${kind} = 'deferral' OR EXISTS (SELECT 1 FROM kin_schedules s
        WHERE s.org_id = c.org_id AND s.schedule_id = ${itemId} AND s.said_by = ${personId}
          AND s.deleted_at IS NULL))) AS retry`;
  return row !== undefined && (row.retry === 1 || row.count < MEMBER_SCHEDULE_LIMIT);
});

const OUTBOUND = new Set([
  "kin_ask",
  "kin_relay",
  "kin_hand_off",
  "kin_take_private",
  "team_open",
  "team_say",
  "kin_connection_call",
  "kin_connection_offer",
  "mail_rule",
  "kin_github_review_ask",
  "kin_github_review",
  "kin_github_comment",
  "kin_github_watch",
  "pulse_nudge",
  "record_assign",
]);

const CHAT_DESTINATION = new Set(["kin_chat_post", "kin_widget_upsert"]);

export const personalRunMayUse = Effect.fn("KinScheduled.personalRunMayUse")(function* (
  turn: Turn & { readonly agentId: string },
  tool: string,
  args: unknown,
) {
  const outward = OUTBOUND.has(tool);
  if (!outward && !CHAT_DESTINATION.has(tool)) return true;
  const sql = yield* SqlClient.SqlClient;
  const [run] = yield* sql<{
    chatId: string | null;
  }>`SELECT json_extract(e.json, '$.chatId') AS "chatId"
    FROM kin_events e JOIN kin_lead_tool_calls c ON c.org_id = e.org_id
      AND c.request_hash = json_extract(e.json, '$.origin.personId')
      AND substr(c.call_key, 1, length('personal-schedule:') + length(json_extract(e.json, '$.subject.itemId')) + 1)
        = 'personal-schedule:' || json_extract(e.json, '$.subject.itemId') || ':'
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'deferral.due'
      AND json_extract(e.json, '$.subject.type') = 'scheduled_task'
    ORDER BY e.event_id LIMIT 1`;
  return (
    run === undefined ||
    (!outward &&
      run.chatId !== null &&
      Predicate.hasProperty(args, "chatId") &&
      args.chatId === run.chatId)
  );
});
