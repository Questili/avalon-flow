import type { KinAgentId, KinOrgId, KinWakeupId, KinMessage } from "@t3tools/contracts";
import type { KinWhyCode } from "./schema.ts";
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
  yield* sql`UPDATE kin_wakeups SET why_chat_id = ${chat?.chatId ?? null}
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
