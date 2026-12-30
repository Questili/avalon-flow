import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { typedBy } from "../chat/keySent.ts";

/**
 * Whether `personId` already has a request `asker` passed on through `agentId` in `chatId` that
 * they haven't read or answered, posted before `beforeSeq` when given: a burst alerts once, and
 * each later one still counts on their badge.
 */
export const relayBurst = Effect.fn("AvalonRelay.burst")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: string;
  readonly personId: AvalonPersonId;
  readonly agentId: AvalonAgentId;
  readonly asker: AvalonPersonId;
  readonly messageId: string;
  readonly beforeSeq?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_waiting w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    WHERE w.org_id = ${input.orgId} AND w.chat_id = ${input.chatId}
      AND w.person_id = ${input.personId} AND w.reason = 'question'
      AND w.widget_id IS NULL AND w.resolved_at IS NULL
      AND m.status = 'posted' AND m.message_id <> ${input.messageId}
      ${input.beforeSeq === undefined ? sql`` : sql`AND m.seq < ${input.beforeSeq}`}
      AND json_extract(m.relay_json, '$.kind') = 'sent_by'
      AND json_extract(m.relay_json, '$.agentId') = ${input.agentId}
      AND json_extract(m.relay_json, '$.personId') = ${input.asker}
      AND m.seq > COALESCE((
        SELECT r.last_read_seq FROM avalon_read_state r
        JOIN avalon_chat_members cm ON cm.org_id = r.org_id AND cm.chat_id = r.chat_id
          AND cm.member_id = r.member_id
        WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id
          AND cm.principal_kind = 'person' AND cm.person_id = ${input.personId}
          AND cm.left_at IS NULL
        LIMIT 1
      ), 0)
      AND NOT EXISTS (
        SELECT 1 FROM avalon_messages reply
        WHERE reply.org_id = m.org_id
          AND ${typedBy(sql, "reply", input.personId, sql.literal("m.chat_id"))}
          AND reply.status = 'posted' AND reply.seq > m.seq
      )
    LIMIT 1`;
  return rows.length > 0;
});
