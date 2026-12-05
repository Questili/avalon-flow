import type { KinAgentId, KinOrgId, KinWakeupId } from "@t3tools/contracts";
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
        AND m.chat_id = json_extract(e.json, '$.chatId')
        AND m.message_id = json_extract(e.json, '$.messageId') AND m.author_kind = 'human'
      WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId}
        AND e.tag IN ('chat.message', 'widget.action'))
    WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
});
