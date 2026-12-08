import {
  KIN_HOST_TROUBLE_CARD,
  KIN_REPLY_FAILURE_PREFIX,
  KinEventId,
  KinMessageId,
  KinWakeupId,
  type KinMessage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { failedReplyRequest, replaceSystemNotice } from "../chat/systemNotice.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { KinEventQueue } from "./KinEventQueue.ts";

const BARE_RETRY =
  /^(?:(?:ok|okay|please)[,\s]+)?(?:try(?:\s+(?:it|that))?\s+again|retry(?:\s+(?:it|that))?)(?:[,\s]+please)?[\s.!]*$/i;

/** "try again", "retry", "please try that again!": the words of a Retry tap, and nothing else. */
const isBareRetry = (body: string) => BARE_RETRY.test(body.trim());

/**
 * A person's bare "try again", naming no one, in a chat that holds what failed is that thing's
 * Retry: an open outage card's held turns (for the owner level, as its tap), else their own request
 * whose reply failed there. The turn that failed runs again; true when one did.
 */
export const retryTyped = Effect.fn("KinChatWake.retryTyped")(function* (
  message: Pick<KinMessage, "orgId" | "chatId" | "author" | "body" | "mentions">,
) {
  if (message.author._tag !== "human" || message.mentions.length > 0) return false;
  if (!isBareRetry(message.body)) return false;
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* KinEventQueue;
  const { orgId, chatId } = message;
  const personId = message.author.personId;
  if (yield* ownerLevel(orgId, personId)) {
    const held = yield* sql<{ eventId: string }>`SELECT e.event_id AS "eventId"
      FROM kin_widgets w JOIN kin_events e ON e.org_id = w.org_id AND e.held_by = w.widget_id
      WHERE w.org_id = ${orgId} AND w.chat_id = ${chatId} AND w.type = ${KIN_HOST_TROUBLE_CARD}
        AND w.closed_at IS NULL AND e.state IN ('queued', 'failed')
      ORDER BY e.event_id`;
    if (held.length > 0) {
      const moved = yield* queue.wake(
        orgId,
        held.map((row) => KinEventId.make(row.eventId)),
      );
      if (moved > 0) return true;
    }
  }
  const [notice] = yield* sql<{ messageId: string; body: string; wakeupId: string }>`SELECT
      message_id AS "messageId", body, source_wakeup_id AS "wakeupId" FROM kin_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND author_kind = 'system'
      AND kind = 'system' AND status = 'posted' AND source_wakeup_id IS NOT NULL
      AND substr(message_id, 1, ${KIN_REPLY_FAILURE_PREFIX.length}) = ${KIN_REPLY_FAILURE_PREFIX}
    ORDER BY seq DESC LIMIT 1`;
  if (notice === undefined) return false;
  const wakeupId = KinWakeupId.make(notice.wakeupId);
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
    messageId: KinMessageId.make(notice.messageId),
    before: notice.body,
    body: notice.body,
    at: yield* DateTime.now.pipe(Effect.map(DateTime.formatIso)),
    dismiss: true,
  });
  return true;
});
