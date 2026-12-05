import { turnAsker, turnChat } from "../lead/Audience.ts";
import type { KinAgentId, KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Predicate from "effect/Predicate";
import type { Fragment } from "effect/sql/Statement";
import { isOwnerLevelSql } from "../people/KinAccess.ts";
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

export const PERSONAL_RUN_REFUSAL =
  "This personal run can't use that tool or those arguments; report in the person's chat instead.";

const readOrKeep = [
  "kin_chat_read",
  "kin_leads",
  "kin_computer",
  "kin_place",
  "people_read",
  "memory_search",
  "memory_read",
  "memory_write",
  "kin_journal",
  "kin_github_diff",
  "kin_github_read",
  "records_query",
  "record_get",
  "pulse_read",
  "doc_read",
  "docs_search",
  "doc_history",
  "deal_stages",
  "money_summary",
  "dates_query",
  "kin_connection_tools",
  "pipeline_read",
  "web_page",
  "kin_skip",
] as const;

const ownFields = new Set([
  "title",
  "notes",
  "owner",
  "alsoOn",
  "promisedTo",
  "due",
  "state",
  "steps",
  "urgent",
  "waitingOn",
]);
const updateFields = new Set([...ownFields, "sourceEventId", "key", "keys", "expectedRev"]);
const createFields = new Set([...ownFields, "list", "category"]);
const own = (value: unknown) => value === undefined || value === "me";
const ownWork = (value: unknown, fields: ReadonlySet<string>) =>
  Predicate.isReadonlyObject(value) &&
  Object.keys(value).every((name) => fields.has(name)) &&
  own(value.owner) &&
  own(value.promisedTo) &&
  own(value.waitingOn) &&
  (value.alsoOn === undefined ||
    (Array.isArray(value.alsoOn) && value.alsoOn.every((person: unknown) => person === "me")));
const ownCreate = (args: unknown) =>
  Predicate.hasProperty(args, "records") &&
  Array.isArray(args.records) &&
  args.records.every(
    (row: unknown) =>
      Predicate.isReadonlyObject(row) &&
      (row.list === undefined || row.list === "work") &&
      (row.category === undefined || row.category === "task") &&
      row.owner === "me" &&
      ownWork(row, createFields),
  );

const ownUpdate = Effect.fn("KinScheduled.ownRecordUpdate")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  setter: string,
  args: unknown,
) {
  if (!Predicate.isReadonlyObject(args) || !ownWork(args, updateFields)) return false;
  const keys = Array.isArray(args.keys) ? args.keys : [args.key];
  if (keys.length === 0 || !keys.every((key): key is string => typeof key === "string"))
    return false;
  const rows = yield* sql`SELECT key FROM kin_records WHERE org_id = ${orgId}
    AND key IN ${sql.in(keys)} AND register_id = 'work' AND category = 'task'
    AND owner_kind = 'person' AND owner_id = ${setter}
    AND (assigned_by_person_id IS NULL OR assigned_by_person_id = ${setter})
    AND assigned_by_agent_id IS NULL AND project_id IS NULL AND party_id IS NULL
    AND (waiting_on_kind IS NULL OR (waiting_on_kind = 'person' AND waiting_on_id = ${setter}))
    AND json_valid(fields_json)
    AND NOT EXISTS (SELECT 1 FROM json_each(fields_json, '$.alsoOn') WHERE value IS NOT ${`person:${setter}`})
    AND (json_extract(fields_json, '$.promisedTo') IS NULL
      OR json_extract(fields_json, '$.promisedTo') = ${`person:${setter}`})
    ORDER BY key`;
  return rows.length === new Set(keys).size;
});

// Comments notify existing participants even without mentions; hand-back uses the stored giver.
export const PERSONAL_RUN_TOOLS = new Map<
  string,
  "safe" | "send" | "create" | "update" | "refused"
>([
  ...readOrKeep.map((name) => [name, "safe"] as const),
  ["kin_send", "send"],
  ["record_create", "create"],
  ["record_update", "update"],
  ...[
    "kin_chat_post",
    "kin_widget_upsert",
    "kin_ask",
    "kin_react",
    "message_withdraw",
    "message_replace",
    "kin_chart",
    "kin_visual",
    "kin_picture",
    "people_update",
    "away_set",
    "kin_hand_off",
    "kin_take_private",
    "kin_relay",
    "kin_defer",
    "kin_schedule",
    "kin_cancel",
    "kin_github_review",
    "kin_github_comment",
    "kin_github_review_ask",
    "kin_github_link",
    "touch_log",
    "pulse_handle",
    "record_assign",
    "record_hand_back",
    "record_comment",
    "record_link",
    "doc_create",
    "doc_edit",
    "doc_rewrite",
    "doc_move",
    "doc_link",
    "kin_connection_call",
    "social_draft",
  ].map((name) => [name, "refused"] as const),
]);

export const personalRunMayUse = Effect.fn("KinScheduled.personalRunMayUse")(function* (
  turn: Turn & { readonly agentId: KinAgentId },
  tool: string,
  args: unknown,
) {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* sql<{
    scheduleId: string | null;
    saidBy: string;
    sourceEvent: string;
    chatId: string;
    audience: string;
    destination: string | null;
    person: string | null;
    deletedAt: number | null;
  }>`SELECT s.schedule_id AS "scheduleId", s.said_by AS "saidBy", s.source_event AS "sourceEvent",
      s.chat_id AS "chatId", s.audience, s.deleted_at AS "deletedAt",
      json_extract(e.json, '$.chatId') AS destination,
      json_extract(e.json, '$.origin.personId') AS person
    FROM kin_events e LEFT JOIN kin_schedules s ON s.org_id = e.org_id AND s.agent_id = e.agent_id
      AND s.schedule_id = json_extract(e.json, '$.subject.itemId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'deferral.due'
      AND json_extract(e.json, '$.subject.type') = 'scheduled_task'
      AND (s.schedule_id IS NOT NULL OR json_extract(e.json, '$.subject.triggerId') =
        'native:' || json_extract(e.json, '$.subject.itemId'))
    ORDER BY e.event_id`.pipe(NodeSqliteClient.readOnly);
  for (const run of runs) {
    if (run.scheduleId === null) return false;
    const lane = yield* nativeLane(sql, { ...turn, ...run, scheduleId: run.scheduleId });
    if (run.deletedAt !== null || lane === "closed" || lane === "missing") return false;
    if (lane === "owner") continue;
    if (
      runs.length !== 1 ||
      run.person !== run.saidBy ||
      run.destination !== run.chatId ||
      (yield* turnChat(turn))?.chatId !== run.chatId ||
      (yield* turnAsker(turn)) !== run.saidBy
    )
      return false;
    switch (PERSONAL_RUN_TOOLS.get(tool)) {
      case "safe":
        return true;
      case "send":
        return (
          Predicate.hasProperty(args, "level") && (args.level === "now" || args.level === "quiet")
        );
      case "create":
        return ownCreate(args);
      case "update":
        return yield* ownUpdate(sql, turn.orgId, run.saidBy, args);
      default:
        return false;
    }
  }
  return undefined;
});
