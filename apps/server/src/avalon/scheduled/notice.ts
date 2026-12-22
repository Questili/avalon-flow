import {
  AvalonMessageId,
  type AvalonChatId,
  type AvalonOrgId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { iso } from "../dayText.ts";
import { hex } from "../triggers/deferrals.ts";

export const notice = Effect.fn("AvalonHandler.noticeSkippedTask")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  runId: string,
  body: string,
  now: number,
  audience: Repository.WriteAudience = "owner",
) {
  const repo = yield* Repository.AvalonChatRepository;
  return yield* repo.insertMessage({
    orgId,
    chatId,
    audience,
    messageId: AvalonMessageId.make(`${STORED_ID.runSkipped}${hex(runId)}`),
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
