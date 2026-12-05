import type { KinAgentId, KinOrgId, KinWakeupId, KinMessage, KinWhyCode } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnChat } from "../lead/Audience.ts";

export const rememberTurn = Effect.fn("KinWhy.rememberTurn")(function* (turn: {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: KinWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* turnChat(turn);
  yield* sql`UPDATE kin_wakeups SET why_chat_id = ${chat?.chatId ?? null},
    why_person_id = (SELECT CASE WHEN COUNT(DISTINCT m.author_person_id) = 1
      THEN MIN(m.author_person_id) END
      FROM kin_events e JOIN kin_messages m ON m.org_id = e.org_id
        AND m.chat_id = json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.chatId')
        AND m.message_id = json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.messageId') AND m.author_kind = 'human'
      WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId}
        AND e.tag IN ('chat.message', 'widget.action'))
    WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
});

export const rememberNoTurn = Effect.fn("KinWhy.rememberNoTurn")(
  function* (
    message: Pick<KinMessage, "orgId" | "chatId" | "messageId">,
    code: Extract<
      KinWhyCode,
      "reach_restricted" | "person_turn_limit" | "agent_retired" | "memory"
    >,
  ) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_messages SET why_no_turn = ${code}
      WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND message_id = ${message.messageId}
        AND author_kind = 'human' AND why_no_turn IS NULL`;
  },
  Effect.catch(() => Effect.logWarning("Avalon Flow couldn't record why a turn was not queued")),
);
