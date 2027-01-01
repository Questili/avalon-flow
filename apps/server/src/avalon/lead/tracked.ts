import { paused } from "../scheduled/controls.ts";
import { scheduleRows } from "../scheduled/rows.ts";
import { privateDirectChat } from "../scheduled/personal.ts";
import { encoded } from "./quote.ts";
import { AvalonAgentId, AvalonChatId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonCardAsker, MemoryItemEvery } from "@t3tools/contracts/avalonLead";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceDecodeError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { historyFloor } from "../chat/sharing.ts";
import { inOwnerTime } from "../pulse/checkInSeeds.ts";
import { ownerZone } from "../work/recordRows.ts";
import { scheduleWords } from "../triggers/scheduleLive.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";

const TrackedRow = Schema.Struct({
  kind: Schema.Literals(["reminder", "follow_up", "scheduled"]),
  title: Schema.String,
  dueAt: Schema.NullOr(Schema.Number),
  chatId: Schema.NullOr(AvalonChatId),
  agentId: Schema.NullOr(AvalonAgentId),
  anchorSeq: Schema.NullOr(Schema.Number),
  itemId: Schema.NullOr(Schema.String),
  /** A room's own card's `askedBy` and a routine card's `every`, as stored JSON. */
  askedBy: Schema.NullOr(Schema.String),
  every: Schema.NullOr(Schema.String),
  /** A native schedule's: its `every` is on the host's clock, and this the owner's own time. */
  hostClock: Schema.Number,
  ownerTime: Schema.NullOr(Schema.String),
  paused: Schema.Number,
});
const decodeTracked = Schema.decodeUnknownEffect(Schema.Array(TrackedRow));

/**
 * What each lead has set to come, from stored rows: the deferrals still waiting to
 * come due and the scheduled tasks still on. A deferral belongs to its chat's first-joined
 * lead, the one the trigger wakes for it (`orgLeads.liveLead`); a native schedule to its row's.
 */
export const tracked = Effect.fn("AvalonTracked.tracked")(function* (
  orgId: AvalonOrgId,
  alarmChatId?: string,
  includePaused = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const firstLead = sql`(SELECT m.agent_id FROM avalon_chat_members m
      JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        AND a.role = 'lead' AND a.retired_at IS NULL
      WHERE m.org_id = w.org_id AND m.chat_id = w.chat_id AND m.principal_kind = 'agent'
        AND m.left_at IS NULL
      ORDER BY m.joined_at, m.agent_id LIMIT 1)`;
  const rows = yield* sql`
    SELECT CASE r.on_due WHEN 'remind' THEN 'reminder' ELSE 'follow_up' END AS kind,
      COALESCE(json_extract(w.state_json, '$.title'), '') AS title,
      COALESCE(f.next_run_at, r.due_at) AS "dueAt", w.chat_id AS "chatId",
      ${firstLead} AS "agentId", 2 AS rank, COALESCE(f.next_run_at, r.due_at, r.updated_at) AS at,
      (SELECT m.seq FROM avalon_messages m WHERE m.org_id = w.org_id AND m.message_id = w.message_id)
        AS "anchorSeq", r.item_id AS "itemId", json_extract(w.state_json, '$.askedBy') AS "askedBy",
      json_extract(w.state_json, '$.every') AS every, 0 AS "hostClock", NULL AS "ownerTime",
      0 AS paused
    FROM avalon_deferral_runs r
    JOIN avalon_widgets w ON w.org_id = r.org_id
      AND w.widget_id = 'deferral:' || r.org_id || ':' || r.item_id
    LEFT JOIN avalon_triggers f ON f.org_id = r.org_id
      AND f.trigger_id = 'deferral:' || r.item_id || ':due' AND f.enabled = 1
    WHERE r.org_id = ${orgId} AND (r.state = 'asked'
      OR (r.state IN ('armed', 'heads_up', 'grace', 'snoozed') AND f.next_run_at IS NOT NULL))
      ${alarmChatId === undefined ? sql`` : sql`AND w.chat_id = ${alarmChatId} AND r.state <> 'asked'`}
    UNION ALL
    SELECT 'scheduled', COALESCE(json_extract(w.state_json, '$.title'), ''), NULL, w.chat_id,
      ${firstLead}, 3, t.updated_at, (SELECT m.seq FROM avalon_messages m WHERE m.org_id = w.org_id AND m.message_id = w.message_id), t.item_id, json_extract(w.state_json, '$.askedBy'), json_extract(w.state_json, '$.every'), 0, NULL, t.paused
    FROM avalon_scheduled_tasks t
    JOIN avalon_widgets w ON w.org_id = t.org_id
      AND w.widget_id = 'scheduled:' || t.org_id || ':' || t.item_id
    LEFT JOIN avalon_triggers f ON f.org_id = t.org_id
      AND f.trigger_id = 'schedule:' || t.item_id AND f.enabled = 1 AND f.next_run_at IS NOT NULL
    WHERE t.org_id = ${orgId} AND t.state = 'active' AND ((t.paused=0 AND f.enabled=1) OR (t.paused=1 AND ${includePaused || alarmChatId !== undefined}))
      ${alarmChatId === undefined ? sql`` : sql`AND w.chat_id = ${alarmChatId}`}
    UNION ALL
    SELECT 'scheduled', s.title, NULL, COALESCE(w.chat_id, s.chat_id), s.agent_id, 3, s.updated_at,
      (SELECT m.seq FROM avalon_messages m WHERE m.org_id = w.org_id AND m.message_id = w.message_id), s.schedule_id, json_extract(w.state_json, '$.askedBy'), json_extract(w.state_json, '$.every'),
      1, s.owner_time_json, NOT s.configured_on OR x.paused_at IS NOT NULL
    FROM (${scheduleState(sql)}) s
    LEFT JOIN avalon_scheduled_control x ON x.org_id=s.org_id AND x.id='native:' || s.schedule_id
    LEFT JOIN avalon_widgets w ON w.org_id = s.org_id
      AND w.widget_id = 'scheduled:' || s.org_id || ':' || s.schedule_id
    WHERE s.org_id = ${orgId} AND x.deleted_at IS NULL AND (${includePaused} OR x.paused_at IS NULL) AND (s.live OR
      (${includePaused} AND NOT s.configured_on AND s.has_native_task AND s.deleted_at IS NULL AND s.lead_active AND NOT s.setup_missing))
      AND ${alarmChatId === undefined}
    ORDER BY rank, at, title`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.tracked")),
  );
  return yield* decodeTracked(rows).pipe(
    Effect.mapError(toPersistenceDecodeError("AvalonLeadProvision.tracked")),
  );
});

const decodeAsker = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonCardAsker));
const decodeEvery = Schema.decodeUnknownOption(Schema.fromJsonString(MemoryItemEvery));
type SetInChat =
  | {
      readonly kind: "reminder";
      readonly itemId: string;
      readonly title: string;
      readonly dueAt: number;
      readonly asker: AvalonCardAsker;
    }
  | {
      readonly kind: "routine";
      readonly paused: boolean;
      readonly itemId: string;
      readonly title: string;
      readonly every: MemoryItemEvery;
      readonly asker: AvalonCardAsker;
    };

/**
 * A shared chat's own reminders and routines, in due order, reminders first: the same list
 * the leads' tracking reads (`tracked`), kept to this chat, each routine (including paused ones) in the owner's own time.
 * A title is omitted when its card is below the room’s history floor.
 */
export const setInChat = Effect.fn("AvalonTracked.setInChat")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  const zone = yield* ownerZone(orgId);
  const now = yield* Clock.currentTimeMillis;
  const sql = yield* SqlClient.SqlClient;
  const { floor, items } = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<{ floor: number | null }>`
      SELECT ${historyFloor(sql, orgId, chatId)} AS floor`;
        return { floor: row?.floor ?? 0, items: yield* tracked(orgId, undefined, true) };
      }),
    )
    .pipe(NodeSqliteClient.readOnly);
  return items.flatMap((item): ReadonlyArray<SetInChat> => {
    if (item.chatId !== chatId || item.itemId === null || item.askedBy === null) return [];
    const asker = Option.getOrUndefined(decodeAsker(item.askedBy));
    if (asker === undefined) return [];
    if (item.kind === "reminder" && item.dueAt !== null)
      return [
        {
          kind: "reminder" as const,
          itemId: item.itemId,
          title: (item.anchorSeq ?? 0) < floor ? "" : item.title,
          dueAt: item.dueAt,
          asker,
        },
      ];
    const card = item.every === null ? undefined : Option.getOrUndefined(decodeEvery(item.every));
    if (item.kind === "scheduled" && card !== undefined) {
      const every = item.hostClock === 1 ? inOwnerTime(card, item.ownerTime, zone, now) : card;
      return [
        {
          kind: "routine" as const,
          itemId: item.itemId,
          title: (item.anchorSeq ?? 0) < floor ? "" : item.title,
          every,
          asker,
          paused: Boolean(item.paused),
        },
      ];
    }
    return [];
  });
});

/** What `personId` asked this agent to tell them of from their own mail, in their own chat. */
export const mailWishesInDirect = Effect.fn("AvalonTracked.mailWishesInDirect")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* privateDirectChat(sql, orgId, chatId, personId, agentId))) return [];
  const rows = yield* sql<{ id: string; words: string }>`SELECT s.schedule_id AS id,
      ${scheduleWords(sql, "prompt")} AS words
    FROM avalon_schedules s JOIN scheduled_tasks n ON n.task_id = s.task_id
    WHERE s.org_id = ${orgId} AND s.agent_id = ${agentId} AND s.chat_id = ${chatId}
      AND s.said_by = ${personId} AND s.own_mail_json IS NOT NULL AND s.deleted_at IS NULL
    ORDER BY s.created_at, s.schedule_id`.pipe(NodeSqliteClient.readOnly);
  return rows.map(({ id, words }) => encoded([id, words]));
});

/** Whether `personId` has asked any agent to tell them of their own new mail, paused or not. */
export const hearsOwnMail = Effect.fn("AvalonTracked.hearsOwnMail")(function* (
  orgId: AvalonOrgId,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_schedules WHERE org_id = ${orgId}
    AND said_by = ${personId} AND own_mail_json IS NOT NULL AND deleted_at IS NULL LIMIT 1`.pipe(
    NodeSqliteClient.readOnly,
  );
  return rows.length > 0;
});

// Direct chats have no shared card index. Read the same personal rows as Scheduled, even when off.
export const pausedInDirect = Effect.fn("AvalonTracked.pausedInDirect")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* privateDirectChat(sql, orgId, chatId, personId, agentId))) return undefined;
  const rows = yield* scheduleRows(sql, orgId, { owner: personId, reader: personId });
  const names = rows
    .filter(
      (row) => row.chatId === chatId && row.agentId === agentId && !row.completed && paused(row),
    )
    .slice(0, 20)
    .map((row) => encoded([row.itemId, row.title]));
  return names.length
    ? "Paused in Scheduled (resume with avalon_schedule_control): " + names.join(", ")
    : undefined;
});
