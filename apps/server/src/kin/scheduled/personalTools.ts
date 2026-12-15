import type { KinAgentId, KinOrgId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

import { MAIL_TOOL } from "../connections/MailProvider.ts";
import { turnAsker, turnChat } from "../lead/Audience.ts";
import { nativeLane } from "./personal.ts";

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
  "files_list",
  "files_read",
  "doc_history",
  "deal_stages",
  "money_summary",
  "dates_query",
  "kin_connection_tools",
  "pipeline_read",
  "client_read",
  "numbers_read",
  "web_page",
  "kin_skip",
  "space_catalogue",
  "space_read",
  "space_shape",
  // Writes they may make in their own chat, through the same sight and edit rules (`teamGuard`).
  "doc_create",
  "doc_edit",
  "doc_restore",
  "record_comment",
  "record_link",
  "project_note",
  "number_record",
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
    AND key IN ${sql.in(keys)} AND register_id = 'work' AND (category IS NULL OR category = 'task')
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

/** What a person's own run may read in their own mailbox (`turnMailboxes` keeps it to theirs). */
const OWN_MAIL_READS: ReadonlySet<string> = new Set([
  MAIL_TOOL.list,
  MAIL_TOOL.search,
  MAIL_TOOL.read,
  MAIL_TOOL.events,
  MAIL_TOOL.event,
]);

// Comments notify existing participants even without mentions; hand-back uses the stored giver.
export const PERSONAL_RUN_TOOLS = new Map<
  string,
  "safe" | "send" | "create" | "update" | "mailRead" | "refused"
>([
  ...readOrKeep.map((name) => [name, "safe"] as const),
  ["kin_connection_call", "mailRead"],
  ["kin_send", "send"],
  ["record_create", "create"],
  ["record_update", "update"],
  ...[
    // Searches only for a person who typed the ask in their own chat; an unattended run never is.
    "kin_chat_search",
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
    "kin_schedule_control",
    "kin_cancel",
    "kin_github_review",
    "kin_github_comment",
    "kin_github_review_ask",
    "kin_github_link",
    "touch_log",
    "pulse_handle",
    "record_assign",
    "record_hand_back",
    "doc_rewrite",
    "files_make_folder",
    "files_rename",
    "files_move",
    "files_trash",
    "files_restore",
    "files_save",
    "doc_move",
    "doc_link",
    "pulse_nudge",
    "social_draft",
    "request_secret",
    "kin_connection_key",
  ].map((name) => [name, "refused"] as const),
]);

export const personalRunMayUse = Effect.fn("KinScheduled.personalRunMayUse")(function* (
  turn: { readonly orgId: KinOrgId; readonly agentId: KinAgentId; readonly wakeupId: string },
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
      AND s.schedule_id = COALESCE(json_extract(e.json, '$.subject.itemId'),
        json_extract(e.json, '$.checkIn.scheduleId'))
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND ((e.tag = 'deferral.due'
      AND json_extract(e.json, '$.subject.type') = 'scheduled_task'
      AND (s.schedule_id IS NOT NULL OR json_extract(e.json, '$.subject.triggerId') =
        'native:' || json_extract(e.json, '$.subject.itemId')))
      -- A teammate's own check-in is their unattended run too.
      OR (e.tag = 'pulse' AND json_extract(e.json, '$.checkIn.scheduleId') IS NOT NULL
        AND json_extract(e.json, '$.origin.personId') IS NOT NULL))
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
      case "mailRead":
        return Predicate.hasProperty(args, "tool") && OWN_MAIL_READS.has(String(args.tool));
      default:
        return false;
    }
  }
  return undefined;
});
