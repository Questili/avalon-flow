import { type KinChatId, KinMessageId, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { KinChatService } from "../chat/KinChatServiceKey.ts";
import { shortHash } from "../shortHash.ts";
import { DM_NEWS } from "../triggers/heldDelivery.ts";
import { holdFor, theirTime } from "../triggers/quietHold.ts";
import { textLocale } from "../work/companyProfile.ts";

type Recipient = {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly chatId: KinChatId;
};

type Post = Recipient & { readonly messageId: KinMessageId };

const pushId = (orgId: KinOrgId, personId: KinPersonId, messageId: KinMessageId) =>
  `person-push:${shortHash(JSON.stringify([orgId, personId, messageId]), 32)}`;

const notePrefix = "kin-notifies-";
export const isNotificationTimeNote = (messageId: KinMessageId) => messageId.startsWith(notePrefix);
const notificationTimeNoteId = (
  orgId: KinOrgId,
  senderId: KinPersonId,
  personId: KinPersonId,
  at: number,
) => KinMessageId.make(notePrefix + shortHash(JSON.stringify([orgId, senderId, personId, at]), 32));
const encodeReference = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Union([
      Schema.String,
      Schema.Struct({
        messageId: Schema.String,
        assignmentIds: Schema.Array(Schema.String),
      }),
    ]),
  ),
);

const pushKind = () => `${DM_NEWS}person:`;
const urgentKind = () => `${pushKind()}urgent`;
export const isPersonPush = (kind: string) => kind.startsWith(pushKind());

export const personPushMode = Effect.fn("KinPush.personMode")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  messageId: KinMessageId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ kind: string }>`SELECT kind FROM kin_held_posts
    WHERE hold_id = ${pushId(orgId, personId, messageId)}`;
  return row === undefined ? undefined : row.kind === urgentKind() ? "urgent" : "later";
});

export const tellWhenNotified = Effect.fn("KinPush.tellWhenNotified")(function* (
  input: Omit<Recipient, "chatId"> & {
    readonly senderId: KinPersonId;
    readonly sourceChatId?: KinChatId;
  },
  held: { readonly at: number; readonly zone: string },
  chat: Pick<KinChatService["Service"], "notice" | "createDirect">,
) {
  if (input.senderId === input.personId || input.sourceChatId === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  const [to] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`;
  if (to === undefined) return;
  const [member] = yield* sql`SELECT 1 FROM kin_chats c
    JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.sourceChatId}
      AND c.archived_at IS NULL AND m.principal_kind = 'person'
      AND m.person_id = ${input.senderId} AND m.left_at IS NULL LIMIT 1`;
  if (member === undefined) return;
  // Post the hold line only directly after the sender's own message, in the chat where it was sent.
  const [latest] = yield* sql<{
    authorKind: string;
    authorPersonId: string | null;
    kind: string;
  }>`SELECT author_kind AS "authorKind", author_person_id AS "authorPersonId", kind
    FROM kin_messages
    WHERE org_id = ${input.orgId} AND chat_id = ${input.sourceChatId}
      AND status = 'posted' AND substr(message_id, 1, ${notePrefix.length}) <> ${notePrefix}
    ORDER BY seq DESC LIMIT 1`;
  if (
    latest === undefined ||
    latest.kind !== "text" ||
    latest.authorKind !== "human" ||
    latest.authorPersonId !== input.senderId
  )
    return;
  const messageId = notificationTimeNoteId(input.orgId, input.senderId, input.personId, held.at);
  const [already] = yield* sql`SELECT 1 FROM kin_messages
    WHERE org_id = ${input.orgId} AND message_id = ${messageId}`;
  if (already !== undefined) return;
  const chatId = input.sourceChatId;
  const text = theirTime(held.at, held.zone, yield* textLocale(input.orgId));
  yield* chat
    .notice({
      orgId: input.orgId,
      chatId,
      messageId,
      audience: "chat",
      body: `${to.name} will be notified at ${text}.`,
      silent: true,
      when: {
        at: DateTime.formatIso(DateTime.makeUnsafe(held.at)),
        zone: held.zone,
        text,
        of: to.name,
      },
    })
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Kin couldn't say when a person will be notified", cause),
      ),
    );
});

/** Shares the post's transaction so the push mode is committed before the hub publishes. */
export const queuePersonPush = Effect.fn("KinPush.queuePerson")(function* (
  input: Post & {
    readonly senderId: KinPersonId;
    readonly sourceChatId?: KinChatId;
    readonly urgent?: boolean;
    readonly groupDirect?: true;
    readonly notBefore?: number;
    readonly assignmentIds?: ReadonlyArray<string>;
  },
  chat?: Pick<KinChatService["Service"], "notice" | "createDirect">,
) {
  const sql = yield* SqlClient.SqlClient;
  const held =
    input.urgent === true
      ? undefined
      : yield* holdFor({ ...input, chatId: undefined, notBefore: input.notBefore });
  if (held?.why === "away" || (held === undefined && input.urgent !== true)) return;
  const direct = held !== undefined && input.groupDirect === true;
  const kind =
    held === undefined ? urgentKind() : direct ? `${DM_NEWS}${input.messageId}` : pushKind();
  const ref =
    held === undefined || input.assignmentIds === undefined
      ? input.messageId
      : { messageId: input.messageId, assignmentIds: input.assignmentIds };
  const body = direct ? input.messageId : yield* encodeReference(ref).pipe(Effect.orDie);
  const now = yield* Clock.currentTimeMillis;
  const inserted = yield* sql`INSERT INTO kin_held_posts (hold_id, org_id, chat_id, person_id,
      kind, body, audience, held_at, deliver_at, delivered_at)
    VALUES (${pushId(input.orgId, input.personId, input.messageId)}, ${input.orgId}, ${input.chatId},
      ${input.personId}, ${kind}, ${body}, 'chat', ${now}, ${held?.at ?? now},
      ${held === undefined ? now : null})
    ON CONFLICT (hold_id) DO NOTHING RETURNING hold_id`;
  if (held !== undefined && inserted.length > 0 && chat !== undefined)
    yield* tellWhenNotified(input, held, chat);
});
