import { KinMessageId, type KinChatId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../shortHash.ts";
import { KinChatHub } from "./KinChatHub.ts";
import { KinChatRepository } from "./KinChatRepository.ts";

/** A replayed notice keeps its identity even when a new wake-up handles the request. */
export const systemNoticeId = (chatId: KinChatId, kind: string, subject: ReadonlyArray<string>) =>
  KinMessageId.make(`${kind}:subject:${sha256Hex(JSON.stringify([chatId, kind, subject]))}`);

export const replaceSystemNotice = Effect.fn("KinChat.replaceSystemNotice")(function* (input: {
  readonly orgId: KinOrgId;
  readonly messageId: KinMessageId;
  readonly before: string;
  readonly body: string;
  readonly at: string;
  readonly dismiss?: true;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* Effect.serviceOption(KinChatHub);
  const { orgId, messageId, before, body, at, dismiss } = input;
  const updated = yield* sql`UPDATE kin_messages SET body = ${body}, edited_at = ${at},
      status = ${dismiss === true ? "dismissed" : "posted"}
    WHERE org_id = ${orgId} AND message_id = ${messageId}
      AND author_kind = 'system' AND kind = 'system' AND status = 'posted' AND body = ${before}
    RETURNING message_id`;
  if (updated.length === 0) return;
  const message = yield* repo.getMessage(input);
  if (Option.isSome(hub) && Option.isSome(message))
    yield* sql.afterCommit(
      hub.value.publish({ type: "message.changed", orgId, message: message.value }),
    );
});
