import { agentWorkLimits } from "../agentWorkLimits.ts";
import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Fragment } from "effect/sql/Statement";
import { isOwnerLevelSql } from "../people/KinAccess.ts";
import * as SqlClient from "effect/sql/SqlClient";

const prefix = "personal-deferral:";
const key = (itemId: string, kind: "schedule" | "deferral", sourceEvent: string) =>
  `personal-${kind}:${itemId}:${sourceEvent}`;

export const MEMBER_SCHEDULE_LIMIT = 20;

export const privateDirectChatSql = (
  sql: SqlClient.SqlClient,
  org: Fragment,
  chat: Fragment,
  person: Fragment,
  agent: Fragment,
) => sql`EXISTS (SELECT 1 FROM kin_chats direct
    JOIN kin_chat_members m ON m.org_id = direct.org_id AND m.chat_id = direct.chat_id
      AND m.principal_kind = 'person' AND m.left_at IS NULL AND m.person_id = ${person}
    JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id AND p.removed_at IS NULL
    WHERE direct.org_id = ${org} AND direct.chat_id = ${chat} AND direct.kind = 'direct'
      AND direct.archived_at IS NULL AND direct.direct_key = ${person} || ':' || ${agent}
      AND NOT EXISTS (SELECT 1 FROM kin_chat_members x WHERE x.org_id = direct.org_id
        AND x.chat_id = direct.chat_id AND x.left_at IS NULL AND
        ((x.principal_kind = 'person' AND x.person_id IS NOT ${person})
          OR (x.principal_kind = 'agent' AND x.agent_id IS NOT ${agent}))))`;

export const privateDirectChat = Effect.fn("KinScheduled.privateDirectChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const [row] = yield* sql<{ allowed: number }>`SELECT ${privateDirectChatSql(
    sql,
    sql`${orgId}`,
    sql`${chatId}`,
    sql`${personId}`,
    sql`${agentId}`,
  )} AS allowed`;
  return row?.allowed === 1;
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

export const LOST_SETUP =
  "This item lost its setup record, so it will not run. Delete it and set it again.";

const binding = (
  sql: SqlClient.SqlClient,
  org: Fragment,
  item: Fragment,
  kind: "schedule" | "deferral",
  source: Fragment,
) => sql`SELECT request_hash FROM kin_lead_tool_calls WHERE org_id = ${org}
  AND call_key = ${`personal-${kind}:`} || ${item} || ':' || ${source}
  ORDER BY wakeup_id LIMIT 1`;

export const personalSetter = Effect.fn("KinScheduled.personalSetter")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string | undefined,
) {
  const [row] = yield* sql<{ personId: string | null }>`SELECT
    (${binding(sql, sql`${orgId}`, sql`${itemId}`, kind, sql`${sourceEvent ?? null}`)}) AS "personId"`;
  return row?.personId ?? undefined;
});

const liveOwnerSetter = (sql: SqlClient.SqlClient, org: Fragment, setter: Fragment) =>
  sql`EXISTS (SELECT 1 FROM kin_people p WHERE p.org_id = ${org} AND p.person_id = ${setter}
    AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))})`;

export const nativeSetupMissing = (sql: SqlClient.SqlClient) => {
  const person = sql`(${binding(sql, sql`s.org_id`, sql`s.schedule_id`, "schedule", sql`s.source_event`)})`;
  return sql`NOT COALESCE(${person} = s.said_by, ${liveOwnerSetter(sql, sql`s.org_id`, sql`s.said_by`)})`;
};

export const ownerRoutineSetter = Effect.fn("KinScheduled.ownerRoutineSetter")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  personId: string,
) {
  const [row] = yield* sql<{ allowed: number }>`SELECT
    ${liveOwnerSetter(sql, sql`${orgId}`, sql`${personId}`)} AS allowed`;
  return row?.allowed === 1;
});

export const nativeLane = Effect.fn("KinScheduled.nativeLane")(function* (
  sql: SqlClient.SqlClient,
  row: {
    readonly orgId: string;
    readonly scheduleId: string;
    readonly saidBy: string;
    readonly sourceEvent: string;
    readonly chatId: string;
    readonly agentId: string;
    readonly audience: string;
  },
) {
  const person = yield* personalSetter(sql, row.orgId, row.scheduleId, "schedule", row.sourceEvent);
  if (person === undefined)
    return (yield* ownerRoutineSetter(sql, row.orgId, row.saidBy)) ? "owner" : "missing";
  if (person !== row.saidBy) return "missing";
  return row.audience === "owner_only" &&
    (yield* privateDirectChat(sql, row.orgId, row.chatId, person, row.agentId))
    ? "personal"
    : "closed";
});

export const reminderSetupMissing = (sql: SqlClient.SqlClient) => {
  const source = sql`CASE WHEN json_valid(d.snapshot_json)
    THEN json_extract(d.snapshot_json, '$.source.sourceEvent') END`;
  return sql`COALESCE(d.on_due = 'remind' AND ${source} IS NOT NULL
    AND (c.kind = 'direct' OR c.kind IS NULL)
    AND NOT COALESCE((${binding(sql, sql`m.org_id`, sql`m.item_id`, "deferral", source)}) = m.owner_person_id,
      ${liveOwnerSetter(sql, sql`m.org_id`, sql`m.owner_person_id`)}), 0)`;
};

export const memberScheduleRoom = Effect.fn("KinScheduled.memberScheduleRoom")(function* (
  sql: SqlClient.SqlClient,
  turn: Turn,
  personId: string,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string,
  replacing?: string,
) {
  if (!(yield* agentWorkLimits)) return true;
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
         AND m.id = 'deferral:' || m.item_id || ':due' AND d.state IN ('armed', 'snoozed')
         AND m.item_id IS NOT ${replacing ?? null}
         AND NOT EXISTS (SELECT 1 FROM kin_scheduled_control x WHERE x.org_id = m.org_id
           AND x.id = m.id AND x.deleted_at IS NOT NULL))
    + (SELECT count(*) FROM kin_lead_tool_calls c JOIN kin_wakeups w
       ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
       WHERE c.org_id = ${turn.orgId} AND c.request_hash = ${personId}
         AND c.call_key LIKE 'personal-deferral:%'
         AND (${replacing ?? null} IS NULL OR substr(c.call_key, 1,
           length(${replacing ?? ""}) + ${prefix.length + 1}) IS NOT ${`${prefix}${replacing ?? ""}:`})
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
