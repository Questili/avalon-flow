import {
  AvalonAgentId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEventId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isPrintRefusal } from "../files/printedPages.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { directKey } from "./LeadAccess.ts";

export const CardTapAnswer = Schema.Struct({
  personId: AvalonPersonId,
  optionId: Schema.String,
  revision: Schema.Number,
  label: Schema.String,
  agentName: Schema.String,
});
export const decodeCardTapAnswer = Schema.decodeUnknownEffect(CardTapAnswer);

export const cardTapFailureId = (eventId: AvalonEventId) =>
  AvalonMessageId.make(`${STORED_ID.cardTapFailed}${eventId}`);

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
export const foldIntoWaitingRun = Effect.fn("AvalonLeadDelivery.foldIntoWaitingRun")(function* (
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [waiting] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
    FROM avalon_lead_deliveries WHERE org_id = ${orgId} AND kind = 'scheduled_task'
      AND widget_id = ${widgetId} AND status = 'pending'
    ORDER BY created_at, event_id LIMIT 1`;
  if (waiting === undefined) return false;
  yield* sql`UPDATE avalon_events
    SET json = json_set(json, '$._folded', COALESCE(json_extract(json, '$._folded'), 0) + 1)
    WHERE org_id = ${orgId} AND event_id = ${waiting.eventId} AND state = 'queued'`;
  return true;
});

export const LATE_NOTICE_PREFIX = STORED_ID.late;
/** Avalon's "running late" line for a delivery still queued past its time; it marks the event late. */
export const lateNoticeId = (eventId: AvalonEventId) =>
  AvalonMessageId.make(`${LATE_NOTICE_PREFIX}${eventId}`);

export const trackedCardTapIds = Effect.fn("AvalonLeadDelivery.trackedCardTapIds")(function* (
  orgId: AvalonOrgId,
  eventIds: ReadonlyArray<AvalonEventId>,
) {
  if (eventIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    eventId: AvalonEventId;
  }>`SELECT event_id AS "eventId" FROM avalon_lead_deliveries
    WHERE org_id = ${orgId} AND kind = 'card_tap' AND event_id IN ${sql.in(eventIds)}`;
  return rows.map((row) => row.eventId);
});

export const mailOutcome = Effect.fn("AvalonLeadDelivery.mailOutcome")(function* (
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [mail] = yield* sql<{
    state: "sending" | "sent" | "failed";
    edited: number;
    subject: string | null;
    body: string | null;
    reason: string | null;
  }>`WITH latest AS (
      SELECT state, payload_json, reason FROM avalon_connection_asks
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
 * Why Confirm was refused on a mail that comes back by itself with its PDF made again. Its agent is
 * told only if it doesn't (`notBack`), or it would make the mail a second time.
 */
export const mailComingBack = Effect.fn("AvalonLeadDelivery.mailComingBack")(function* (
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [mail] = yield* sql<{ reason: string }>`SELECT reason FROM avalon_connection_asks
    WHERE org_id = ${orgId} AND widget_id = ${widgetId} AND state = 'stale' AND owes_card = 1
      AND reason IS NOT NULL`;
  return mail !== undefined && isPrintRefusal(mail.reason) ? mail.reason : undefined;
});

/**
 * A teammate's call held on this card for an owner or co-owner, as it stands now: what the chat
 * it was asked in hears once it is decided. Undefined for any other card.
 */
export const heldCallOutcome = Effect.fn("AvalonLeadDelivery.heldCallOutcome")(function* (
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [call] = yield* sql<{
    state: string;
    mailboxPerson: string | null;
    reason: string | null;
    quoted: string | null;
    mayHaveGone: number | null;
    tool: string;
    connection: string;
    decider: string | null;
  }>`SELECT k.state, k.reason, json_extract(k.payload_json, '$.mailboxPerson') AS "mailboxPerson",
      json_extract(k.result_json, '$.quoted') AS quoted,
      json_extract(k.result_json, '$.mayHaveGone') AS "mayHaveGone", k.tool_name AS tool, COALESCE(c.label, 'the connection') AS connection,
      p.display_name AS decider
    FROM avalon_connection_asks k
    LEFT JOIN avalon_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    LEFT JOIN avalon_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    WHERE k.org_id = ${orgId} AND k.widget_id = ${widgetId} AND k.teammate_held = 1
    ORDER BY k.proposed_at DESC, k.rowid DESC LIMIT 1`;
  return call;
});

/** What the asking chat's agent is told of a held call, once decided; undefined while it waits. */
export const heldCallText = (call: {
  /** A teammate's, told in the chat they asked from; or an owner's, told in the confirmer's. */
  readonly held?: "teammate" | "shared";
  readonly mailboxPerson?: string | null;
  readonly state: string;
  readonly reason: string | null;
  readonly quoted: string | null;
  readonly mayHaveGone: number | null;
  readonly tool: string;
  readonly connection: string;
  readonly decider: string | null;
}) => {
  if (call.mailboxPerson != null && call.state !== "sent")
    return call.state === "open" || call.state === "sending"
      ? undefined
      : "The mailbox read was not allowed. No mail was shared. Tell the person who asked.";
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

/** Why a confirmed held call's answer isn't given to its confirmer (`confirmerLane`). */
export type ConfirmerUndelivered =
  | "demoted"
  | "retired"
  | "archived"
  | "person_left"
  | "agent_left"
  | "other_reader";

/**
 * The one rule for where a confirmed held call's answer may go: the confirmer's own chat with the
 * agent, while they are owner level, the agent is live and in it, and nobody else reads it; else
 * why not. `missing` when they have no such chat yet, so one is made for it.
 */
export const confirmerLane = Effect.fn("AvalonLeadDelivery.confirmerLane")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const undelivered = (why: ConfirmerUndelivered) => ({ _tag: "undelivered" as const, why });
  if (!(yield* ownerLevel(orgId, AvalonPersonId.make(personId)))) return undelivered("demoted");
  const [agent] = yield* sql<{ retired: number }>`SELECT (retired_at IS NOT NULL) AS retired
    FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  if (agent === undefined || agent.retired === 1) return undelivered("retired");
  const [chat] = yield* sql<{
    chatId: AvalonChatId;
    archived: number;
    personIn: number;
    agentIn: number;
    others: number;
  }>`SELECT c.chat_id AS "chatId", (c.archived_at IS NOT NULL) AS archived,
      EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.person_id = ${personId} AND m.left_at IS NULL) AS "personIn",
      EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.principal_kind = 'agent' AND m.agent_id = ${agentId} AND m.left_at IS NULL) AS "agentIn",
      EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.person_id IS NOT NULL AND m.person_id <> ${personId} AND m.left_at IS NULL) AS others
    FROM avalon_chats c WHERE c.org_id = ${orgId} AND c.kind = 'direct'
      AND c.direct_key = ${directKey(AvalonPersonId.make(personId), AvalonAgentId.make(agentId))}`;
  if (chat === undefined) return { _tag: "missing" as const };
  if (chat.archived === 1) return undelivered("archived");
  if (chat.personIn === 0) return undelivered("person_left");
  if (chat.agentIn === 0) return undelivered("agent_left");
  if (chat.others === 1) return undelivered("other_reader");
  return { _tag: "delivered" as const, chatId: chat.chatId };
});

/**
 * The held call on an ask's card that a wake in `chatId` hears in full, result and all, with the
 * outside stamp stored beside that result. A teammate's: in the chat they asked from. An owner's,
 * held because others read the chat she asked in: only where `confirmerLane` delivers it.
 */
export const heldCallIn = Effect.fn("AvalonLeadDelivery.heldCallIn")(function* (
  orgId: AvalonOrgId,
  askId: string,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [call] = yield* sql<{
    state: string;
    mailboxPerson: string | null;
    reason: string | null;
    quoted: string | null;
    mayHaveGone: number | null;
    outside: string | null;
    tool: string;
    connection: string;
    decider: string | null;
    held: "teammate" | "shared";
    decidedBy: string | null;
    agentId: string;
    askerChatId: string;
    cardChatId: string;
    answer: string | null;
  }>`SELECT k.state, k.reason, json_extract(k.payload_json, '$.mailboxPerson') AS "mailboxPerson",
      json_extract(k.result_json, '$.quoted') AS quoted,
      json_extract(k.result_json, '$.mayHaveGone') AS "mayHaveGone",
      CASE WHEN k.teammate_held = 1 THEN 'teammate' ELSE 'shared' END AS held,
      json_extract(k.result_json, '$.outside') AS outside, k.tool_name AS tool,
      COALESCE(c.label, 'the connection') AS connection, p.display_name AS decider,
      k.decided_by AS "decidedBy", k.agent_id AS "agentId", a.asker_chat_id AS "askerChatId",
      a.chat_id AS "cardChatId", json_extract(k.result_json, '$.answer') AS answer
    FROM avalon_asks a
    JOIN avalon_connection_asks k ON k.org_id = a.org_id AND k.widget_id = a.widget_id
    LEFT JOIN avalon_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    LEFT JOIN avalon_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    WHERE a.org_id = ${orgId} AND a.ask_id = ${askId}
      AND (k.teammate_held = 1 OR k.shared_held = 1)
    ORDER BY k.proposed_at DESC, k.rowid DESC LIMIT 1`;
  if (call === undefined) return undefined;
  if (call.held === "teammate")
    return call.askerChatId === chatId && call.cardChatId !== call.askerChatId ? call : undefined;
  // One withheld at the settle stays withheld: its result is gone, and nothing is left to report.
  if (call.decidedBy === null || (call.answer !== null && call.answer !== "elsewhere"))
    return undefined;
  const lane = yield* confirmerLane(orgId, call.agentId, call.decidedBy);
  return lane._tag === "delivered" && lane.chatId === chatId ? call : undefined;
});

/**
 * Whether an ask's wake in `chatId` shows a held call's result (`heldCallIn`), sensitive as a read
 * is, and the outside stamp stored with that result: a wake showing it reads outside text.
 */
export const heldResultShown = Effect.fn("AvalonLeadDelivery.heldResultShown")(function* (
  orgId: AvalonOrgId,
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
