import {
  AvalonChatId,
  AvalonMessageId,
  type AvalonAgentId,
  type AvalonOrgId,
  type AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { queuePersonPush } from "../push/personPost.ts";
import { HELD_ID } from "../triggers/heldDelivery.ts";
import { holdFor, holdLine } from "../triggers/quietHold.ts";

const HOLDER_ID = STORED_ID.holderDash;

/** Whether `messageId` is a holder notice, posted now or after being held (`deliverHeld`). */
export const isHolderNotice = Effect.fn("AvalonPulse.isHolderNotice")(function* (
  orgId: AvalonOrgId,
  messageId: AvalonMessageId,
) {
  if (messageId.startsWith(HOLDER_ID)) return true;
  if (!messageId.startsWith(HELD_ID)) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_held_posts
    WHERE org_id = ${orgId} AND hold_id = ${messageId.slice(HELD_ID.length)}
      AND substr(kind, 1, ${HOLDER_ID.length}) = ${HOLDER_ID}
    LIMIT 1`;
  return rows.length > 0;
});

/**
 * Posts `body` as Avalon's notice to a holder, in their direct chat with `agentId` (else the team
 * agent, as assignment notices pick), opened if needed; in their quiet hours or while away it is
 * held until they are back. A person's answer posts during quiet hours and waits to notify.
 * `key` names it, so a retry posts nothing more.
 */
export const noticeHolder = Effect.fn("AvalonPulse.noticeHolder")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly agentId: AvalonAgentId;
  readonly body: string;
  readonly key: string;
  /** Drawn as a page under the reader's greeting (`AvalonMessage.form`). */
  readonly form?: "brief";
  readonly requestedBy?: { readonly senderId: AvalonPersonId; readonly sourceChatId: AvalonChatId };
}) {
  const { orgId, personId, body, requestedBy } = input;
  const chats = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chats)) return undefined;
  const sql = yield* SqlClient.SqlClient;
  // A restricted pair hears it from the team agent, if that may message them; else no chat.
  const via = yield* Reach.carrierFor(orgId, personId, input.agentId);
  if (via === null) return undefined;
  const [open] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct'
      AND c.direct_key = ${LeadAccess.directKey(personId, via)}
    ORDER BY c.chat_id LIMIT 1`;
  const chatId =
    open !== undefined
      ? AvalonChatId.make(open.chatId)
      : yield* chats.value
          .createDirect({ _tag: "person", orgId, personId }, { orgId, agentId: via })
          .pipe(
            Effect.map((chat) => chat.chatId),
            Effect.orElseSucceed(() => undefined),
          );
  if (chatId === undefined) return undefined;
  const messageId = AvalonMessageId.make(`${HOLDER_ID}${input.key}`);
  const held = yield* holdFor({ orgId, personId, chatId });
  if (held !== undefined && (requestedBy === undefined || held.why === "away")) {
    yield* holdLine({
      orgId,
      chatId,
      personId,
      key: messageId,
      body,
      audience: "chat",
      at: held.at,
      quiet: held.why,
    });
    return messageId;
  }
  const chat = chats.value;
  const post = chat.notice({
    orgId,
    chatId,
    messageId,
    audience: "chat",
    body,
    ...(input.form === undefined ? {} : { form: input.form }),
  });
  const posted = yield* sql
    .withTransaction(
      post.pipe(
        Effect.tap(() =>
          requestedBy === undefined
            ? Effect.void
            : queuePersonPush({ orgId, chatId, personId, messageId, ...requestedBy }, chat),
        ),
      ),
    )
    .pipe(
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.logWarning("Avalon couldn't tell a holder", { orgId, cause }).pipe(Effect.as(false)),
      ),
    );
  return posted ? messageId : undefined;
});
