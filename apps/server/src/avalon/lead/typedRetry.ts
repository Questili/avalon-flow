import {
  AVALON_REPLY_FAILURE_PREFIX,
  AvalonMessageId,
  AvalonWakeupId,
  type AvalonPersonId,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import { AVALON_HOST_TROUBLE_CARD } from "@t3tools/contracts/avalonHostCare";
import { AvalonEventId } from "@t3tools/contracts/avalonLead";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { typedBy } from "../chat/keySent.ts";
import { failedReplyRequest, replaceSystemNotice } from "../chat/systemNotice.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";

const BARE_RETRY =
  /^(?:(?:ok|okay|please)[,\s]+)?(?:try(?:\s+(?:it|that))?\s+again|retry(?:\s+(?:it|that))?)(?:[,\s]+please)?[\s.!]*$/i;

/** "try again", "retry", "please try that again!": the words of a Retry tap, and nothing else. */
const isBareRetry = (body: string) => BARE_RETRY.test(body.trim());

/**
 * A bare "try again" the person typed (`typedBy`) is the Retry of what failed in this chat: an
 * open outage card's held turns for the owner level, else their own failed request when its
 * notice is the last thing said before these words. True when a turn runs again.
 */
export const retryTyped = Effect.fn("AvalonChatWake.retryTyped")(function* (
  message: Pick<AvalonMessage, "orgId" | "chatId" | "messageId" | "body" | "mentions">,
) {
  if (message.mentions.length > 0 || !isBareRetry(message.body)) return false;
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue;
  const { orgId, chatId } = message;
  const [typed] = yield* sql<{ personId: AvalonPersonId; seq: number }>`SELECT
      m.author_person_id AS "personId", m.seq FROM avalon_messages m
    WHERE m.org_id = ${orgId} AND m.message_id = ${message.messageId}
      AND ${typedBy(sql, "m", sql.literal("m.author_person_id"), chatId)}`;
  if (typed === undefined) return false;
  const { personId } = typed;
  if (yield* ownerLevel(orgId, personId)) {
    const held = yield* sql<{ eventId: string }>`SELECT e.event_id AS "eventId"
      FROM avalon_widgets w JOIN avalon_events e ON e.org_id = w.org_id AND e.held_by = w.widget_id
      WHERE w.org_id = ${orgId} AND w.chat_id = ${chatId} AND w.type = ${AVALON_HOST_TROUBLE_CARD}
        AND w.closed_at IS NULL AND e.state IN ('queued', 'failed')
      ORDER BY e.event_id`;
    if (held.length > 0) {
      const moved = yield* queue.wake(
        orgId,
        held.map((row) => AvalonEventId.make(row.eventId)),
      );
      if (moved > 0) return true;
    }
  }
  const [notice] = yield* sql<{ messageId: string; body: string; wakeupId: string }>`SELECT
      message_id AS "messageId", body, source_wakeup_id AS "wakeupId" FROM avalon_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND author_kind = 'system'
      AND kind = 'system' AND status = 'posted' AND source_wakeup_id IS NOT NULL
      AND substr(message_id, 1, ${AVALON_REPLY_FAILURE_PREFIX.length}) = ${AVALON_REPLY_FAILURE_PREFIX}
      AND seq = (SELECT MAX(x.seq) FROM avalon_messages x WHERE x.org_id = ${orgId}
        AND x.chat_id = ${chatId} AND x.status = 'posted' AND x.seq < ${typed.seq})
    ORDER BY seq DESC LIMIT 1`;
  if (notice === undefined) return false;
  const wakeupId = AvalonWakeupId.make(notice.wakeupId);
  const request = yield* failedReplyRequest({ orgId, chatId, wakeupId });
  if (
    request === undefined ||
    request.noticeId !== notice.messageId ||
    request.personId !== personId ||
    !(yield* queue.retryFailedChatRequest({ orgId, chatId, eventId: request.eventId, wakeupId }))
  )
    return false;
  yield* replaceSystemNotice({
    orgId,
    messageId: AvalonMessageId.make(notice.messageId),
    before: notice.body,
    body: notice.body,
    at: yield* DateTime.now.pipe(Effect.map(DateTime.formatIso)),
    dismiss: true,
  });
  return true;
});
