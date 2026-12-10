import {
  KinMessageId,
  KinPersonId,
  type KinEventId,
  type KinOrgId,
  type KinWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevelSql } from "../people/KinAccess.ts";

export const CardTapAnswer = Schema.Struct({
  personId: KinPersonId,
  optionId: Schema.String,
  revision: Schema.Number,
  label: Schema.String,
  agentName: Schema.String,
});
export const decodeCardTapAnswer = Schema.decodeUnknownEffect(CardTapAnswer);

export const cardTapFailureId = (eventId: KinEventId) =>
  KinMessageId.make(`kin-card-tap-failed:${eventId}`);

/** Delivery kinds that still happen late past their deadline; every other kind lapses then. */
const RUNS_LATE_KINDS: ReadonlyArray<string> = ["scheduled_task", "card_tap"];
/** Whether a delivery still queued past its deadline is kept to run late (`LeadDelivery.settle`). */
export const runsLate = (kind: string, budgetDeferred: number | null) =>
  budgetDeferred !== 1 && RUNS_LATE_KINDS.includes(kind);
/** `runsLate`'s negation in SQL, for delivery row `d` of event row `e`, so counts never drift. */
export const lapsesAtDeadline = (sql: SqlClient.SqlClient, d: string, e: string) =>
  sql`(${sql.literal(d)}.kind NOT IN ${sql.in(RUNS_LATE_KINDS)}
    OR COALESCE(${sql.literal(e)}.budget_deferred, 0) = 1)`;

/**
 * One run per schedule ever waits: while this card's run is still owed or going, a new
 * occurrence is folded into it, and a queued one counts it (`$._folded`) for its prompt.
 */
export const foldIntoWaitingRun = Effect.fn("KinLeadDelivery.foldIntoWaitingRun")(function* (
  orgId: KinOrgId,
  widgetId: KinWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [waiting] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
    FROM kin_lead_deliveries WHERE org_id = ${orgId} AND kind = 'scheduled_task'
      AND widget_id = ${widgetId} AND status = 'pending'
    ORDER BY created_at, event_id LIMIT 1`;
  if (waiting === undefined) return false;
  yield* sql`UPDATE kin_events
    SET json = json_set(json, '$._folded', COALESCE(json_extract(json, '$._folded'), 0) + 1)
    WHERE org_id = ${orgId} AND event_id = ${waiting.eventId} AND state = 'queued'`;
  return true;
});

export const LATE_NOTICE_PREFIX = "kin-late:";
/** Kin's "running late" line for a delivery still queued past its time; it marks the event late. */
export const lateNoticeId = (eventId: KinEventId) =>
  KinMessageId.make(`${LATE_NOTICE_PREFIX}${eventId}`);

export const trackedCardTapIds = Effect.fn("KinLeadDelivery.trackedCardTapIds")(function* (
  orgId: KinOrgId,
  eventIds: ReadonlyArray<KinEventId>,
) {
  if (eventIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    eventId: KinEventId;
  }>`SELECT event_id AS "eventId" FROM kin_lead_deliveries
    WHERE org_id = ${orgId} AND kind = 'card_tap' AND event_id IN ${sql.in(eventIds)}`;
  return rows.map((row) => row.eventId);
});

export const mailOutcome = Effect.fn("KinLeadDelivery.mailOutcome")(function* (
  orgId: KinOrgId,
  widgetId: KinWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [mail] = yield* sql<{
    state: "sending" | "sent" | "failed";
    edited: number;
    subject: string | null;
    body: string | null;
    reason: string | null;
  }>`WITH latest AS (
      SELECT state, payload_json, reason FROM kin_connection_asks
      WHERE org_id = ${orgId} AND widget_id = ${widgetId}
        AND state IN ('sending', 'sent', 'failed') AND json_extract(payload_json, '$._tag') = 'email'
      ORDER BY (state = 'sending') DESC, done_at DESC, proposed_at DESC, rowid DESC
      LIMIT 1
    )
    SELECT state, COALESCE(json_type(payload_json, '$.confirmed') = 'object', 0) AS edited,
      json_extract(payload_json, '$.confirmed.subject') AS subject,
      json_extract(payload_json, '$.confirmed.body') AS body, reason
    FROM latest`;
  return mail;
});

/**
 * A teammate's call held on this card for an owner or co-owner, as it stands now: what the chat
 * it was asked in hears once it is decided. Undefined for any other card.
 */
export const heldCallOutcome = Effect.fn("KinLeadDelivery.heldCallOutcome")(function* (
  orgId: KinOrgId,
  widgetId: KinWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [call] = yield* sql<{
    state: string;
    reason: string | null;
    quoted: string | null;
    mayHaveGone: number | null;
    tool: string;
    connection: string;
    decider: string | null;
  }>`SELECT k.state, k.reason, json_extract(k.result_json, '$.quoted') AS quoted,
      json_extract(k.result_json, '$.mayHaveGone') AS "mayHaveGone", k.tool_name AS tool, COALESCE(c.label, 'the connection') AS connection,
      p.display_name AS decider
    FROM kin_connection_asks k
    LEFT JOIN kin_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    LEFT JOIN kin_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    WHERE k.org_id = ${orgId} AND k.widget_id = ${widgetId} AND k.teammate_held = 1
    ORDER BY k.proposed_at DESC, k.rowid DESC LIMIT 1`;
  return call;
});

/** What the asking chat's agent is told of a held call, once decided; undefined while it waits. */
export const heldCallText = (call: {
  /** A teammate's, told in the chat they asked from; or an owner's, told in the confirmer's. */
  readonly held?: "teammate" | "shared";
  readonly state: string;
  readonly reason: string | null;
  readonly quoted: string | null;
  readonly mayHaveGone: number | null;
  readonly tool: string;
  readonly connection: string;
  readonly decider: string | null;
}) => {
  const who = call.decider ?? "An owner";
  const what = `${call.tool} on ${call.connection}`;
  // In the confirmer's own chat they are the one reading: the chat it was asked in hears nothing.
  const tell = call.held === "shared" ? "Tell them here" : "Tell the person who asked";
  switch (call.state) {
    case "sending":
      return `${who} confirmed ${what}; it is running now, and its result comes in a later message. Don't say it is done yet.`;
    case "sent":
      return [
        `${who} confirmed ${what}, and it ran. ${tell}, in plain words, what came of it from the result below.`,
        call.quoted,
      ]
        .filter((part) => part !== null)
        .join("\n");
    case "failed":
      return [
        call.mayHaveGone === 1
          ? `${who} confirmed ${what}, and Avalon Flow can't tell whether it ran: ${call.reason ?? "it gave no clear answer."} ${tell}, in one short line.`
          : `${who} confirmed ${what}, but it didn't go through: ${call.reason ?? "Avalon Flow couldn't run it."} ${tell}, in one short line.`,
        call.quoted,
      ]
        .filter((part) => part !== null)
        .join("\n");
    case "declined":
      return `${who} declined ${what}, so nothing ran. ${tell}, in one short line.`;
    case "stale":
      return `${what} didn't run: ${call.reason ?? "it changed while the card waited."} ${tell}, in one short line.`;
    default:
      return undefined;
  }
};

/**
 * The held call on an ask's card that a wake in `chatId` hears in full, result and all, with the
 * outside stamp stored beside that result. A teammate's: in the chat they asked from. An owner's,
 * held because others read the chat she asked in: only in the confirmer's own chat with the agent,
 * while they are owner level and read it alone with the agent, still live, in it. Undefined in any other chat.
 */
export const heldCallIn = Effect.fn("KinLeadDelivery.heldCallIn")(function* (
  orgId: KinOrgId,
  askId: string,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [call] = yield* sql<{
    state: string;
    reason: string | null;
    quoted: string | null;
    mayHaveGone: number | null;
    outside: string | null;
    tool: string;
    connection: string;
    decider: string | null;
    held: "teammate" | "shared";
  }>`SELECT k.state, k.reason, json_extract(k.result_json, '$.quoted') AS quoted,
      json_extract(k.result_json, '$.mayHaveGone') AS "mayHaveGone",
      CASE WHEN k.teammate_held = 1 THEN 'teammate' ELSE 'shared' END AS held,
      json_extract(k.result_json, '$.outside') AS outside, k.tool_name AS tool,
      COALESCE(c.label, 'the connection') AS connection, p.display_name AS decider
    FROM kin_asks a
    JOIN kin_connection_asks k ON k.org_id = a.org_id AND k.widget_id = a.widget_id
    LEFT JOIN kin_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    LEFT JOIN kin_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    WHERE a.org_id = ${orgId} AND a.ask_id = ${askId} AND (
      (k.teammate_held = 1 AND a.asker_chat_id = ${chatId} AND a.chat_id <> a.asker_chat_id)
      OR (k.shared_held = 1 AND k.decided_by IS NOT NULL
        AND ${sql.literal(ownerLevelSql("k.org_id", "k.decided_by"))}
        AND EXISTS (SELECT 1 FROM kin_chats dc WHERE dc.org_id = k.org_id AND dc.chat_id = ${chatId}
          AND dc.kind = 'direct' AND dc.archived_at IS NULL
          AND dc.direct_key = k.decided_by || ':' || k.agent_id)
        AND NOT EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = k.org_id
          AND m.chat_id = ${chatId} AND m.person_id IS NOT NULL AND m.person_id <> k.decided_by
          AND m.left_at IS NULL)
        AND EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = k.org_id
          AND m.chat_id = ${chatId} AND m.person_id = k.decided_by AND m.left_at IS NULL)
        AND EXISTS (SELECT 1 FROM kin_chat_members m JOIN kin_agents a ON a.org_id = m.org_id
          AND a.agent_id = m.agent_id AND a.retired_at IS NULL
          WHERE m.org_id = k.org_id AND m.chat_id = ${chatId} AND m.agent_id = k.agent_id
            AND m.left_at IS NULL)))
    ORDER BY k.proposed_at DESC, k.rowid DESC LIMIT 1`;
  return call;
});

/**
 * Whether an ask's wake in `chatId` shows a held call's result (`heldCallIn`), sensitive as a read
 * is, and the outside stamp stored with that result: a wake showing it reads outside text.
 */
export const heldResultShown = Effect.fn("KinLeadDelivery.heldResultShown")(function* (
  orgId: KinOrgId,
  askId: string,
  chatId: string,
) {
  const call = yield* heldCallIn(orgId, askId, chatId);
  return call === undefined ||
    call.quoted === null ||
    (call.state !== "sent" && call.state !== "failed")
    ? undefined
    : { outside: call.outside ?? undefined };
});
