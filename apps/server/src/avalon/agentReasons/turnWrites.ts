import type {
  AvalonAgentId,
  AvalonOrgId,
  AvalonWakeupId,
  AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import type { AvalonWhyCode } from "./schema.ts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnChat } from "../lead/Audience.ts";

export const rememberTurn = Effect.fn("AvalonWhy.rememberTurn")(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: AvalonWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* turnChat(turn);
  yield* sql`UPDATE avalon_wakeups SET why_chat_id = ${chat?.chatId ?? null}
    WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
});

export const rememberNoTurn = Effect.fn("AvalonWhy.rememberNoTurn")(
  function* (
    message: Pick<AvalonMessage, "orgId" | "chatId" | "messageId">,
    code: Extract<
      AvalonWhyCode,
      "reach_restricted" | "person_turn_limit" | "agent_retired" | "memory"
    >,
  ) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_messages SET why_no_turn = ${code}
      WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND message_id = ${message.messageId}
        AND author_kind = 'human' AND why_no_turn IS NULL`;
  },
  Effect.catch(() => Effect.logWarning("Avalon Flow couldn't record why a turn was not queued")),
);
