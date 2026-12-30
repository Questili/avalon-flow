import {
  AvalonPersonId,
  type AvalonAgentId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { typedBy } from "../chat/keySent.ts";
import { mailboxPerson } from "../connections/turnMailbox.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { turnHolds, turnChat } from "./Audience.ts";

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/**
 * The one person a secret card may ask in this turn: alone in their direct chat with the agent,
 * every event of the turn a message they typed or a tap they made there, read from the stored
 * message. Never words Avalon copied from a group (`AvalonHandoff.takePrivate`) or words a key sent.
 */
export const secretAsker = Effect.fn("AvalonSecretAsker")(function* (
  turn: Turn,
  options?: { readonly allowAfterOutside?: boolean },
) {
  const chat = yield* turnChat(turn);
  if (chat === undefined || !chat.asked) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const outsideClause =
    options?.allowAfterOutside === true
      ? sql``
      : sql`AND NOT EXISTS (SELECT 1 FROM avalon_event_outside o
            WHERE o.org_id = e.org_id AND o.event_id = e.event_id)`;
  const [found] = yield* sql<{
    personId: string;
    people: number;
    started: number;
    other: number;
    level: number;
  }>`
    WITH person AS (SELECT MIN(m.person_id) AS id, MIN(m.org_id) AS org, COUNT(*) AS people
        FROM avalon_chat_members m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.kind = 'direct'
        WHERE m.org_id = ${turn.orgId} AND m.chat_id = ${chat.chatId}
          AND m.principal_kind = 'person' AND m.left_at IS NULL),
      own AS (SELECT e.event_id FROM avalon_events e
        JOIN person p
        JOIN avalon_messages m ON m.org_id = e.org_id
          AND m.message_id = json_extract(e.json, '$.messageId')
          AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
        WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
          AND e.wakeup_id = ${turn.wakeupId} AND e.tag IN ('chat.message', 'widget.action')
          AND json_extract(e.json, '$.chatId') = ${chat.chatId}
          AND json_extract(e.json, '$.origin') IS NULL
          AND json_extract(e.json, '$.provenance._tag') = 'human'
          AND json_extract(e.json, '$.provenance.personId') = p.id
          AND ${typedBy(sql, "m", sql.literal("p.id"), chat.chatId)}
          ${outsideClause})
    SELECT p.id AS "personId", p.people,
      (SELECT COUNT(*) FROM own) AS started,
      (SELECT COUNT(*) FROM avalon_events e WHERE e.org_id = ${turn.orgId}
        AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
        AND e.event_id NOT IN (SELECT event_id FROM own)) AS other,
      (${sql.literal(ownerLevelSql("p.org", "p.id"))}) AS level
    FROM person p WHERE p.id IS NOT NULL`;
  return found !== undefined && found.people === 1 && found.started > 0 && found.other === 0
    ? { personId: AvalonPersonId.make(found.personId), ownerLevel: found.level === 1 }
    : undefined;
});

/** Only a person who manages connections may receive this request in their own direct chat. */
export const secretAddressee = Effect.fn("AvalonSecretAddressee")(function* (
  turn: Turn,
  options?: { readonly allowAfterOutside?: boolean },
) {
  const asker = yield* secretAsker(turn, options);
  if (asker === undefined) return undefined;
  return (yield* turnHolds(turn, "connections")) ? asker.personId : undefined;
});

/**
 * A teammate alone in their own direct chat with the agent, on a turn that is theirs alone
 * (`mailboxPerson`), with the names of their own key connections: the only thing a secret card
 * there may take is one of those keys.
 */
export const teammateAlone = Effect.fn("AvalonSecretAddressee.teammateAlone")(function* (
  turn: Turn,
) {
  const person = yield* mailboxPerson(turn);
  if (person === null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const owners = yield* sql`SELECT 1 FROM avalon_people p WHERE p.org_id = ${turn.orgId}
    AND p.person_id = ${person} AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}`;
  if (owners.length > 0) return undefined;
  const keys = yield* sql<{ label: string }>`SELECT label FROM avalon_connections
    WHERE org_id = ${turn.orgId} AND person_id = ${person} AND auth = 'key'
      AND removed_at IS NULL
    ORDER BY created_at, connection_id`;
  return { personId: person, keys: keys.map((row) => row.label) };
});
