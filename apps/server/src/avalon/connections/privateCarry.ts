import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { peopleBehind } from "../lead/Audience.ts";
import { markPrivate, privateTo } from "./privateTurn.ts";
import { mailboxPerson } from "./turnMailbox.ts";

/*
 * What a turn that read someone's own mailbox leaves behind stays theirs: an event it makes to
 * wake another turn (a hand-off) wakes that turn private to them too, and a message it posted
 * reads only where they alone are, or where everyone the reading turn is for reads it already.
 */

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/** Whatever turn `eventId` wakes is `personId`'s alone (`inheritCarried`). */
export const markEventPrivate = Effect.fn("AvalonPrivateCarry.markEvent")(function* (
  orgId: AvalonOrgId,
  eventId: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_private_events (org_id, event_id, person_id)
    VALUES (${orgId}, ${eventId}, ${personId}) ON CONFLICT DO NOTHING`;
});

/** An event a private turn makes to wake another (a hand-off) is private to the same person. */
export const carryPrivacy = Effect.fn("AvalonPrivateCarry.carry")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  eventId: string,
) {
  const personId = yield* privateTo(turn);
  if (personId === null) return;
  yield* markEventPrivate(turn.orgId, eventId, personId);
});

/** Before a turn's prompt is read: one woken by a private turn's hand-off is that person's too. */
export const inheritCarried = Effect.fn("AvalonPrivateCarry.inherit")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
) {
  const sql = yield* SqlClient.SqlClient;
  const [carried] = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM avalon_events e JOIN avalon_private_events p ON p.org_id = e.org_id AND p.event_id = e.event_id
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId}
    ORDER BY e.event_id LIMIT 1`;
  if (carried !== undefined) yield* markPrivate(turn, carried.personId);
});

/** Which of `messageIds` a private turn posted, by message, to whom. */
const privateMessages = Effect.fn("AvalonPrivateCarry.messages")(function* (
  orgId: string,
  messageIds: ReadonlyArray<string>,
) {
  if (messageIds.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ messageId: string; personId: string }>`SELECT
      m.message_id AS "messageId", p.person_id AS "personId" FROM avalon_messages m
    JOIN avalon_private_turns p ON p.org_id = m.org_id AND p.wakeup_id = m.posting_wakeup_id
    WHERE m.org_id = ${orgId} AND m.message_id IN ${sql.in(messageIds)}`;
  return new Map(rows.map((row) => [row.messageId, row.personId]));
});

/**
 * Of `messages`, what this turn may read. One a private turn posted reads in a turn that is its
 * person's alone (`mailboxPerson`), which makes this turn theirs too, or where everyone this turn
 * is for reads its chat already. Else it is left out.
 */
export const readablePrivately = Effect.fn("AvalonPrivateCarry.readable")(function* <
  M extends { readonly messageId: string; readonly chatId: string },
>(turn: Turn, messages: ReadonlyArray<M>) {
  const owners = yield* privateMessages(
    turn.orgId,
    messages.map((message) => message.messageId),
  );
  if (owners.size === 0) return messages;
  const alone = yield* mailboxPerson(turn);
  const behind = yield* peopleBehind(turn);
  const people = [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])];
  const sql = yield* SqlClient.SqlClient;
  const chats = [...new Set(messages.map((message) => message.chatId))];
  const members = yield* sql<{ chatId: string; personId: string }>`SELECT chat_id AS "chatId",
      person_id AS "personId" FROM avalon_chat_members WHERE org_id = ${turn.orgId}
      AND chat_id IN ${sql.in(chats)} AND person_id IS NOT NULL AND left_at IS NULL`;
  const readsIt = (chatId: string) =>
    people.length > 0 &&
    people.every((person) =>
      members.some((member) => member.chatId === chatId && member.personId === person),
    );
  let theirs = false;
  const kept = messages.filter((message) => {
    const owner = owners.get(message.messageId);
    if (owner === undefined) return true;
    if (owner === alone) return (theirs = true);
    return readsIt(message.chatId);
  });
  // Private by its history alone: a mailbox read of its own makes it a full private turn.
  if (theirs && alone !== null) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql`INSERT INTO avalon_private_turns (org_id, wakeup_id, person_id, marked_at, from_history)
      VALUES (${turn.orgId}, ${turn.wakeupId}, ${alone}, ${now}, 1)
      ON CONFLICT (org_id, wakeup_id) DO NOTHING`;
  }
  return kept;
});

/**
 * A run already going on a session (a finished task's) can't start fresh. Where a turn of that
 * session read someone's own mailbox, this one is theirs too, marked as by its history.
 */
export const inheritOwnMailbox = Effect.fn("AvalonPrivateCarry.inheritOwnMailbox")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  fromWakeupIds: ReadonlyArray<string>,
) {
  if (fromWakeupIds.length === 0 || (yield* privateTo(turn)) !== null) return;
  const sql = yield* SqlClient.SqlClient;
  const [own] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
    FROM avalon_private_turns WHERE org_id = ${turn.orgId} AND wakeup_id IN ${sql.in(fromWakeupIds)}
      AND from_history = 0 ORDER BY marked_at DESC, wakeup_id LIMIT 1`;
  if (own === undefined) return;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO avalon_private_turns (org_id, wakeup_id, person_id, marked_at, from_history)
    VALUES (${turn.orgId}, ${turn.wakeupId}, ${own.personId}, ${now}, 1) ON CONFLICT DO NOTHING`;
  // As `markPrivate`: a connection call the run made before this is theirs in the owner's log.
  yield* sql`UPDATE avalon_operations SET private_to = ${own.personId}
    WHERE org_id = ${turn.orgId} AND via = ${`turn:${turn.wakeupId}`} AND private_to IS NULL`;
});
