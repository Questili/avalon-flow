import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * The agent thread that speaks in `chat` (lead row `lead`): the named running turn, the turn
 * answering that chat, the last thread unless another chat's turn holds it, that chat's idle
 * thread, the last thread, or Avalon's own mark for a lead that has had no turn yet. A card never
 * borrows another person's turn.
 */
export const turnThreadSql = (
  sql: SqlClient.SqlClient,
  lead: string,
  chat: Statement.Fragment,
  wakeup?: Statement.Fragment,
) => {
  const org = sql.literal(`${lead}.org_id`);
  const agent = sql.literal(`${lead}.agent_id`);
  const last = sql.literal(`${lead}.thread_id`);
  const ownerChat = sql.literal(`${lead}.owner_chat_id`);
  const running = sql`FROM avalon_wakeups tw WHERE tw.org_id = ${org} AND tw.agent_id = ${agent}
    AND tw.status = 'running' AND tw.thread_id IS NOT NULL`;
  return sql`COALESCE(
    ${wakeup === undefined ? sql`NULL` : sql`(SELECT tw.thread_id ${running} AND tw.wakeup_id = ${wakeup})`},
    (SELECT tw.thread_id ${running} AND tw.reply_chat_id = ${chat}
      ORDER BY tw.started_at, tw.wakeup_id LIMIT 1),
    CASE WHEN NOT EXISTS (SELECT 1 ${running} AND tw.thread_id = ${last}) THEN ${last} END,
    (SELECT tt.thread_id FROM avalon_agent_threads tt WHERE tt.org_id = ${org}
      AND tt.agent_id = ${agent} AND tt.ended_at IS NULL
      AND COALESCE(tt.chat_id, ${ownerChat}) = ${chat}
      AND NOT EXISTS (SELECT 1 ${running} AND tw.thread_id = tt.thread_id)
      ORDER BY tt.started_at DESC, tt.thread_id LIMIT 1),
    ${last}, ${STORED_ID.host} || ${agent})`;
};

/** `turnThreadSql` for one agent and chat; undefined when there is no such lead. */
export const turnThreadFor = Effect.fn("AvalonTurnThread.for")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly chatId: string;
  readonly wakeupId?: string | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ threadId: string }>`SELECT ${turnThreadSql(
    sql,
    "l",
    sql`${input.chatId}`,
    input.wakeupId === undefined ? undefined : sql`${input.wakeupId}`,
  )} AS "threadId" FROM avalon_leads l
    WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}`;
  return row?.threadId;
});
