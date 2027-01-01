import {
  AvalonWaitingId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { ownerInChatSql } from "../people/AvalonAccess.ts";

/** Who may answer a follow-up's decision card in `chatId`, by the rule its taps are held to. */
export const decidersIn = Effect.fn("DeferralDecision.decidersIn")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      AND ${ownerInChatSql(sql, orgId, sql`${chatId}`, sql`p.person_id`)}
    ORDER BY p.person_id`;
  return rows.map((row) => row.personId);
});

/** Home lists a decision card for each person it awaits, and no longer once it is answered. */
export const trackDecision = Effect.fn("DeferralDecision.track")(function* <E, R>(
  widget: AvalonWidget,
  at: string,
  publish: (event: AvalonChatHubEvent) => Effect.Effect<void, E, R>,
) {
  const repo = yield* AvalonChatRepository;
  const { orgId, chatId, messageId, widgetId } = widget;
  const awaiting = widget.closedAt === null ? widget.awaiting : [];
  const tell = Effect.fn("DeferralDecision.tell")(function* (waitingId: AvalonWaitingId) {
    const item = yield* repo.getWaiting({ orgId, waitingId });
    if (Option.isSome(item)) yield* publish({ type: "waiting.updated", orgId, item: item.value });
  });
  for (const item of yield* repo.waitingForWidget(widget)) {
    if (awaiting.includes(item.personId) && item.chatId === chatId && item.messageId === messageId)
      continue;
    if (yield* repo.resolveWaiting({ ...item, resolution: "closed", resolvedAt: at }))
      yield* tell(item.waitingId);
  }
  for (const personId of awaiting) {
    const waitingId = AvalonWaitingId.make(SecureRandom.uuidV4Unsafe());
    const added = yield* repo.addWaiting({
      orgId,
      chatId,
      messageId,
      widgetId,
      waitingId,
      personId,
      reason: "decision",
      createdAt: at,
      resolvedAt: null,
      resolution: null,
    });
    if (added) yield* tell(waitingId);
  }
});
