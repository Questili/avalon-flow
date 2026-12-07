import {
  KIN_REPLY_FAILURE_KIND,
  type KinAgentId,
  type KinChatId,
  type KinEventId,
  KinMessageId,
  type KinOrgId,
  type KinPersonId,
  type KinWakeupId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../shortHash.ts";
import { KinChatHub } from "./KinChatHub.ts";
import { KinChatRepository } from "./KinChatRepository.ts";
import { historyFloor } from "./sharing.ts";

/** A replayed notice keeps its identity even when a new wake-up handles the request. */
export const systemNoticeId = (chatId: KinChatId, kind: string, subject: ReadonlyArray<string>) =>
  KinMessageId.make(`${kind}:subject:${sha256Hex(JSON.stringify([chatId, kind, subject]))}`);

export const failedReplyRequest = Effect.fn("KinChat.failedReplyRequest")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly wakeupId: KinWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, chatId, wakeupId } = input;
  const rows = yield* sql<{
    eventId: KinEventId;
    agentId: KinAgentId;
    messageId: KinMessageId;
    personId: KinPersonId;
    receivedAt: number;
  }>`
    SELECT e.event_id AS "eventId", e.agent_id AS "agentId", m.message_id AS "messageId",
      m.author_person_id AS "personId", e.received_at AS "receivedAt"
    FROM kin_wakeups w, json_each(w.event_ids) ids
    JOIN kin_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.event_id = ids.value
    JOIN kin_messages m ON m.org_id = e.org_id AND m.chat_id = ${chatId}
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId} AND w.aborted_at IS NULL
      AND e.why_wakeup_id = w.wakeup_id AND e.tag = 'chat.message'
      AND e.state = 'failed' AND e.replied_at IS NULL
      AND json_extract(e.json, '$.chatId') = ${chatId}
      AND json_extract(e.json, '$.provenance._tag') = 'human'
      AND json_extract(e.json, '$.provenance.personId') = m.author_person_id
      AND json_extract(e.json, '$.origin') IS NULL
      AND m.author_kind = 'human' AND m.kind = 'text' AND m.status = 'posted'
      AND m.seq >= COALESCE(${historyFloor(sql, orgId, chatId)}, 0)
    LIMIT 2`;
  const [row] = rows;
  return rows.length === 1 && row !== undefined
    ? {
        ...row,
        noticeId: systemNoticeId(chatId, KIN_REPLY_FAILURE_KIND, [row.agentId, row.messageId]),
      }
    : undefined;
});

export const replaceSystemNotice = Effect.fn("KinChat.replaceSystemNotice")(function* (input: {
  readonly orgId: KinOrgId;
  readonly messageId: KinMessageId;
  readonly before: string;
  readonly body: string;
  readonly at: string;
  readonly dismiss?: true;
  /** Restore the same failed-request line with the new failure as its retry generation. */
  readonly retryFrom?: KinWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* Effect.serviceOption(KinChatHub);
  const { orgId, messageId, before, body, at, dismiss, retryFrom } = input;
  const updated = yield* sql`UPDATE kin_messages SET body = ${body}, edited_at = ${at},
      status = ${dismiss === true ? "dismissed" : "posted"}
      ${retryFrom === undefined ? sql`` : sql`, source_wakeup_id = ${retryFrom}`}
    WHERE org_id = ${orgId} AND message_id = ${messageId}
      AND author_kind = 'system' AND kind = 'system'
      AND status = ${retryFrom === undefined ? "posted" : "dismissed"} AND body = ${before}
      AND (${retryFrom ?? null} IS NULL OR source_wakeup_id IS NOT ${retryFrom ?? null})
    RETURNING message_id`;
  if (updated.length === 0) return;
  const message = yield* repo.getMessage(input);
  if (Option.isSome(hub) && Option.isSome(message))
    yield* sql.afterCommit(
      hub.value.publish({ type: "message.changed", orgId, message: message.value }),
    );
});
