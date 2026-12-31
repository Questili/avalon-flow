import {
  type AvalonChatId,
  AvalonMessageId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { shortHash } from "../shortHash.ts";
import { DM_NEWS } from "../triggers/heldDelivery.ts";

type Recipient = {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly chatId: AvalonChatId;
};

type Post = Recipient & { readonly messageId: AvalonMessageId };

const pushId = (orgId: AvalonOrgId, personId: AvalonPersonId, messageId: AvalonMessageId) =>
  `person-push:${shortHash(JSON.stringify([orgId, personId, messageId]), 32)}`;

const notePrefix = STORED_ID.notifiesDash;
export const isNotificationTimeNote = (messageId: AvalonMessageId) =>
  messageId.startsWith(notePrefix);
const encodeReference = Schema.encodeEffect(Schema.fromJsonString(Schema.String));

const pushKind = () => `${DM_NEWS}person:`;
const urgentKind = () => `${pushKind()}urgent`;
export const isPersonPush = (kind: string) => kind.startsWith(pushKind());

export const personPushMode = Effect.fn("AvalonPush.personMode")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  messageId: AvalonMessageId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ kind: string }>`SELECT kind FROM avalon_held_posts
    WHERE hold_id = ${pushId(orgId, personId, messageId)}`;
  return row === undefined ? undefined : row.kind === urgentKind() ? "urgent" : "later";
});

/** Shares the post's transaction so the push mode is committed before the hub publishes. */
export const queuePersonPush = Effect.fn("AvalonPush.queuePerson")(function* (
  input: Post & { readonly urgent?: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  // Everything else rings, or stays silent in quiet hours, as its message does.
  if (input.urgent !== true) return;
  const body = yield* encodeReference(input.messageId).pipe(Effect.orDie);
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id,
      kind, body, audience, held_at, deliver_at, delivered_at)
    VALUES (${pushId(input.orgId, input.personId, input.messageId)}, ${input.orgId}, ${input.chatId},
      ${input.personId}, ${urgentKind()}, ${body}, 'chat', ${now}, ${now}, ${now})
    ON CONFLICT (hold_id) DO NOTHING`;
});
