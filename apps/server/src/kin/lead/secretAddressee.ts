import { KinPersonId, type KinAgentId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { keySentSql } from "../chat/keySent.ts";
import { ownerLevelSql } from "../people/KinAccess.ts";
import { effectiveAudience, turnChat } from "./Audience.ts";

type Turn = { readonly orgId: KinOrgId; readonly agentId: KinAgentId; readonly wakeupId: string };

/**
 * The one person a secret card may ask in this turn: alone in their direct chat with the agent,
 * every event of the turn a message they typed or a tap they made there, read from the stored
 * message. Never words Kin copied from a group (`KinHandoff.takePrivate`) or words a key sent.
 */
export const secretAsker = Effect.fn("KinSecretAsker")(function* (turn: Turn) {
  const chat = yield* turnChat(turn);
  if (chat === undefined || !chat.asked) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{
    personId: string;
    people: number;
    started: number;
    other: number;
    level: number;
  }>`
    WITH person AS (SELECT MIN(m.person_id) AS id, MIN(m.org_id) AS org, COUNT(*) AS people
        FROM kin_chat_members m
        JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.kind = 'direct'
        WHERE m.org_id = ${turn.orgId} AND m.chat_id = ${chat.chatId}
          AND m.principal_kind = 'person' AND m.left_at IS NULL),
      own AS (SELECT e.event_id FROM kin_events e
        JOIN person p
        JOIN kin_messages m ON m.org_id = e.org_id
          AND m.message_id = json_extract(e.json, '$.messageId')
          AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
        WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
          AND e.wakeup_id = ${turn.wakeupId} AND e.tag IN ('chat.message', 'widget.action')
          AND json_extract(e.json, '$.chatId') = ${chat.chatId}
          AND json_extract(e.json, '$.origin') IS NULL
          AND json_extract(e.json, '$.provenance._tag') = 'human'
          AND json_extract(e.json, '$.provenance.personId') = p.id
          AND m.chat_id = ${chat.chatId} AND m.author_kind = 'human' AND m.author_person_id = p.id
          AND COALESCE(m.client_message_id, '') NOT LIKE 'send:private:%'
          AND NOT ${sql.literal(keySentSql("m.client_message_id"))}
          AND NOT EXISTS (SELECT 1 FROM kin_event_outside o
            WHERE o.org_id = e.org_id AND o.event_id = e.event_id))
    SELECT p.id AS "personId", p.people,
      (SELECT COUNT(*) FROM own) AS started,
      (SELECT COUNT(*) FROM kin_events e WHERE e.org_id = ${turn.orgId}
        AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
        AND e.event_id NOT IN (SELECT event_id FROM own)) AS other,
      (${sql.literal(ownerLevelSql("p.org", "p.id"))}) AS level
    FROM person p WHERE p.id IS NOT NULL`;
  return found !== undefined && found.people === 1 && found.started > 0 && found.other === 0
    ? { personId: KinPersonId.make(found.personId), ownerLevel: found.level === 1 }
    : undefined;
});

/** The owner or co-owner a secret card may ask: `secretAsker`, owner level, in an owner-only turn. */
export const secretAddressee = Effect.fn("KinSecretAddressee")(function* (turn: Turn) {
  const asker = yield* secretAsker(turn);
  if (asker === undefined || !asker.ownerLevel) return undefined;
  return (yield* effectiveAudience(turn)) === "owner_only" ? asker.personId : undefined;
});

/**
 * A teammate alone in their own direct chat with the agent, with the names of their own key
 * connections: the only thing a secret card there may take is one of those keys.
 */
export const teammateAlone = Effect.fn("KinSecretAddressee.teammateAlone")(function* (turn: Turn) {
  const chat = yield* turnChat(turn);
  if (chat === undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT m.person_id AS "personId"
    FROM kin_chat_members m
    JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.kind = 'direct'
    WHERE m.org_id = ${turn.orgId} AND m.chat_id = ${chat.chatId}
      AND m.principal_kind = 'person' AND m.left_at IS NULL
      AND NOT ${sql.literal(ownerLevelSql("m.org_id", "m.person_id"))}`;
  const [only] = rows;
  if (only === undefined || rows.length !== 1) return undefined;
  const keys = yield* sql<{ label: string }>`SELECT label FROM kin_connections
    WHERE org_id = ${turn.orgId} AND person_id = ${only.personId} AND auth = 'key'
      AND removed_at IS NULL
    ORDER BY created_at, connection_id`;
  return { personId: KinPersonId.make(only.personId), keys: keys.map((row) => row.label) };
});
