import {
  AVALON_REPLY_FAILURE_KIND,
  type AvalonAgentId,
  type AvalonChatId,
  AvalonMessageId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEventId } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../shortHash.ts";
import { AvalonChatHub } from "./AvalonChatHub.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import { historyFloor } from "./sharing.ts";

/** A replayed notice keeps its identity even when a new wake-up handles the request. */
export const systemNoticeId = (
  chatId: AvalonChatId,
  kind: string,
  subject: ReadonlyArray<string>,
) => AvalonMessageId.make(`${kind}:subject:${sha256Hex(JSON.stringify([chatId, kind, subject]))}`);

export const failedReplyRequest = Effect.fn("AvalonChat.failedReplyRequest")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly wakeupId: AvalonWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, chatId, wakeupId } = input;
  const rows = yield* sql<{
    eventId: AvalonEventId;
    agentId: AvalonAgentId;
    messageId: AvalonMessageId;
    personId: AvalonPersonId;
    receivedAt: number;
  }>`
    SELECT e.event_id AS "eventId", e.agent_id AS "agentId", m.message_id AS "messageId",
      m.author_person_id AS "personId", e.received_at AS "receivedAt"
    FROM avalon_wakeups w, json_each(w.event_ids) ids
    JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.event_id = ids.value
    JOIN avalon_messages m ON m.org_id = e.org_id AND m.chat_id = ${chatId}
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
        noticeId: systemNoticeId(chatId, AVALON_REPLY_FAILURE_KIND, [row.agentId, row.messageId]),
      }
    : undefined;
});

export const replaceSystemNotice = Effect.fn("AvalonChat.replaceSystemNotice")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly messageId: AvalonMessageId;
  readonly before: string;
  readonly body: string;
  readonly at: string;
  readonly dismiss?: true;
  /** Restore the same failed-request line with the new failure as its retry generation. */
  readonly retryFrom?: AvalonWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  const { orgId, messageId, before, body, at, dismiss, retryFrom } = input;
  const updated = yield* sql`UPDATE avalon_messages SET body = ${body}, edited_at = ${at},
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
