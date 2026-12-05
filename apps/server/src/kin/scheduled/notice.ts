import { KinMessageId, type KinChatId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Repository from "../chat/KinChatRepository.ts";
import { iso } from "../dayText.ts";
import { hex } from "../triggers/deferrals.ts";

export const notice = Effect.fn("KinHandler.noticeSkippedTask")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
  runId: string,
  body: string,
  now: number,
  audience: Repository.WriteAudience = "owner",
) {
  const repo = yield* Repository.KinChatRepository;
  return yield* repo.insertMessage({
    orgId,
    chatId,
    audience,
    messageId: KinMessageId.make(`kin-run-skipped:${hex(runId)}`),
    author: { _tag: "system" },
    kind: "system",
    body,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: iso(now),
    editedAt: null,
  });
});
