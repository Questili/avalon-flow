import { KinPersonId, type KinAgentId, type KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

import { aborted, chatAsker, scheduleSetter, turnAsker, turnChat } from "../lead/Audience.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { endCarry } from "../lead/sessionCarry.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { mailboxPerson } from "./turnMailbox.ts";
import { typedBy } from "../chat/keySent.ts";

type Turn = {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
};

/**
 * Whose own mailbox the turn read, if any (`kin_private_turns`): what it holds is that person's,
 * and its writes are fenced (`privateRefusal`). Null for every other turn.
 */
export const privateTo = Effect.fn("KinPrivateTurn.privateTo")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ personId: string | null }>`SELECT person_id AS "personId"
    FROM kin_private_turns WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
  return row?.personId ?? null;
});

/**
 * Whom a turn may ask: its one asker; else, for a run that only that person's own live schedule
 * or reminder woke (`scheduleSetter`), its setter, in their own chat, unless the turn read
 * someone else's mailbox. Being private to someone says nothing about who woke the turn.
 */
export const confinedAsker = Effect.fn("KinPrivateTurn.confinedAsker")(function* (
  turn: Turn,
  direct: string | undefined,
) {
  const asker = yield* turnAsker(turn);
  if (asker !== null) return asker;
  const setter = yield* scheduleSetter(turn);
  if (setter === null || direct !== setter) return null;
  const mine = yield* privateTo(turn);
  return mine === null || mine === setter ? setter : null;
});

/**
 * In the caller's transaction, before a read's result leaves: the turn is `personId`'s from now
 * on, and so is every connection call it made, refused ones included. Its session ends with it:
 * the next turn there starts fresh, so their mail is never carried into a turn that isn't theirs.
 */
export const markPrivate = Effect.fn("KinPrivateTurn.markPrivate")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO kin_private_turns (org_id, wakeup_id, person_id, marked_at)
    VALUES (${turn.orgId}, ${turn.wakeupId}, ${personId}, ${now})
    ON CONFLICT (org_id, wakeup_id) DO UPDATE SET from_history = 0`;
  yield* sql`UPDATE kin_operations SET private_to = ${personId}
    WHERE org_id = ${turn.orgId} AND via = ${`turn:${turn.wakeupId}`} AND private_to IS NULL`;
  yield* endCarry(turn, "own_mailbox");
});

/**
 * A turn made from one whose wake-up was private (a reminder or schedule it set) is private to
 * the same person, before its prompt is read.
 */
export const inheritPrivacy = Effect.fn("KinPrivateTurn.inherit")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  sourceEventIds: ReadonlyArray<string>,
) {
  if (sourceEventIds.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const [from] = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM kin_events e JOIN kin_private_turns p ON p.org_id = e.org_id
      AND p.wakeup_id = e.wakeup_id
    WHERE e.org_id = ${turn.orgId} AND e.event_id IN ${sql.in(sourceEventIds)}
    ORDER BY e.event_id LIMIT 1`;
  if (from !== undefined) yield* markPrivate(turn, from.personId);
});

/**
 * Who a memory view reads for: the person whose own mailbox the turn read, else the one person
 * it is for alone (`mailboxPerson`). Only they see memory saved private to them (`private_to`).
 */
export const memoryReader = Effect.fn("KinPrivateTurn.memoryReader")(function* (turn: Turn) {
  return (yield* privateTo(turn)) ?? (yield* mailboxPerson(turn));
});

/**
 * Whom what this turn saves to memory is private to. A turn its person typed that is private only
 * by its history (`privateCarry.ts`) saves as any turn of theirs, to company memory.
 */
export const memoryPrivateTo = Effect.fn("KinPrivateTurn.memoryPrivateTo")(function* (turn: Turn) {
  const personId = yield* privateTo(turn);
  if (personId === null) return null;
  const sql = yield* SqlClient.SqlClient;
  const [mark] = yield* sql<{ fromHistory: number }>`SELECT from_history AS "fromHistory"
    FROM kin_private_turns WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
  return mark?.fromHistory === 1 && (yield* startedBy(turn, personId)) ? null : personId;
});

/**
 * Whose a connection call is, for the owner's log: the turn's mailbox person once it read their
 * mailbox, or the one person below owner level a turn is for; else nobody's (the company's).
 */
export const callPrivacy = Effect.fn("KinPrivateTurn.callPrivacy")(function* (turn: Turn) {
  const marked = yield* privateTo(turn);
  if (marked !== null) return marked;
  const person = yield* mailboxPerson(turn);
  if (person === null) return null;
  return (yield* ownerLevel(turn.orgId, person)) ? null : person;
});

/** Whether `personId`'s own message, tap or reaction in their own chat with this agent woke it. */
export const startedBy = Effect.fn("KinPrivateTurn.startedBy")(function* (
  turn: Turn,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_events e
    JOIN kin_chats c ON c.org_id = e.org_id AND c.chat_id = json_extract(e.json, '$.chatId')
      AND c.kind = 'direct' AND c.direct_key = ${directKey(KinPersonId.make(personId), turn.agentId)}
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId}
      AND json_extract(e.json, '$.origin') IS NULL
      AND ((e.tag IN ('chat.message', 'widget.action') AND EXISTS (SELECT 1 FROM kin_messages m
          WHERE m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
            AND ${typedBy(sql, "m", personId, sql.literal("c.chat_id"))}))
        OR (e.tag = 'chat.reaction' AND json_extract(e.json, '$.provenance._tag') = 'human'
          AND json_extract(e.json, '$.provenance.personId') = ${personId}))
    LIMIT 1`;
  return rows.length > 0;
});

/** In a private turn nobody asked in person: reads, and only into that person's own chat. */
const WOKEN_PRIVATE_TOOLS: ReadonlySet<string> = new Set([
  "records_query",
  "record_get",
  "client_read",
  "pulse_read",
  "people_read",
  "kin_leads",
  "dates_query",
  "deal_stages",
  "money_summary",
  "pipeline_read",
  "docs_search",
  "doc_read",
  "doc_history",
  "memory_search",
  "memory_read",
  // Saved private to them (`private_to`), as from their own ask.
  "memory_write",
  "kin_chat_read",
  "kin_chat_post",
  "kin_widget_upsert",
  "kin_ask",
  "money_propose",
  "kin_react",
  "kin_send",
  "kin_skip",
  "kin_chart",
  "kin_visual",
  "kin_connection_tools",
  "kin_connection_call",
  // A reminder in their own chat, which runs private to them too (`inheritPrivacy`).
  "kin_defer",
  "kin_cancel",
]);
/** The owner's journal, and who may know an item: nothing read in someone's own mailbox goes there. */
const MEMORY_WRITES: ReadonlySet<string> = new Set(["memory_label", "kin_journal"]);

export const PRIVATE_WRITE = (name: string) =>
  `This came from ${name}'s own mailbox: put it to them in this chat; they can tell you to add it.`;
export const PRIVATE_NOTES = (name: string) =>
  `This turn read ${name}'s own mailbox, so nothing from it goes in your journal or to the team: save it with memory_write, which keeps it private to ${name}.`;

/**
 * Whether only `personId`'s own check-ins or briefs woke the turn: each one they set
 * (`kin_schedules.said_by`), none run for someone else. `chatAsker` counts schedules, not these.
 */
const ownCheckIn = Effect.fn("KinPrivateTurn.ownCheckIn")(function* (turn: Turn, personId: string) {
  if (yield* aborted(turn)) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ events: number; own: number }>`SELECT COUNT(*) AS events,
      COUNT(s.task_id) AS own FROM kin_events e
    LEFT JOIN kin_schedules s ON e.tag = 'pulse' AND s.org_id = e.org_id
      AND s.agent_id = e.agent_id AND s.check_in = 1 AND s.deleted_at IS NULL
      AND s.schedule_id = json_extract(e.json, '$.checkIn.scheduleId') AND s.said_by = ${personId}
      AND COALESCE(json_extract(e.json, '$.origin.personId'), ${personId}) = ${personId}
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId}`;
  return row !== undefined && row.events > 0 && row.own === row.events;
});

/**
 * Why a private turn may not call `tool`, or undefined: never the journal or labels. A turn the
 * person started, or their own schedule, check-in or brief woke in their own chat, writes as any
 * of theirs (taps still guard what reaches others); any other wake gets only `WOKEN_PRIVATE_TOOLS`.
 */
export const privateRefusal = Effect.fn("KinPrivateTurn.refusal")(function* (
  turn: Turn,
  tool: string,
  args: unknown,
) {
  const personId = yield* privateTo(turn);
  if (personId === null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
    WHERE org_id = ${turn.orgId} AND person_id = ${personId}`;
  const name = person?.name ?? "this person";
  if (MEMORY_WRITES.has(tool) && (yield* memoryPrivateTo(turn)) !== null)
    return PRIVATE_NOTES(name);
  if (yield* startedBy(turn, personId)) return undefined;
  const chat = yield* turnChat(turn);
  if (
    chat !== undefined &&
    ((yield* chatAsker(turn)) === personId || (yield* ownCheckIn(turn, personId)))
  ) {
    const own = yield* sql`SELECT 1 FROM kin_chats WHERE org_id = ${turn.orgId}
      AND chat_id = ${chat.chatId} AND kind = 'direct'
      AND direct_key = ${directKey(KinPersonId.make(personId), turn.agentId)}`;
    if (own.length > 0) return undefined;
  }
  if (!WOKEN_PRIVATE_TOOLS.has(tool)) return PRIVATE_WRITE(name);
  // A post or card names its chat: only the turn's own, which is theirs.
  const chatId = Predicate.hasProperty(args, "chatId") ? args.chatId : undefined;
  if (chatId !== undefined && chatId !== (yield* turnChat(turn))?.chatId)
    return PRIVATE_WRITE(name);
  return undefined;
});
