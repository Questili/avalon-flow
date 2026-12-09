import {
  kinIsPeopleChat,
  type KinChat,
  type KinMessage,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { isOwnerLevelSql, ownerLevelSql } from "../people/KinAccess.ts";

export const canManageGroup = Effect.fn("KinChatSharing.canManageGroup")(function* (
  chat: Pick<KinChat, "orgId" | "chatId" | "kind" | "teamId">,
  personId: KinPersonId,
) {
  if (chat.kind === "direct" || kinIsPeopleChat(chat)) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM kin_people p
    WHERE p.org_id = ${chat.orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("p"))}
      AND EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = p.org_id
        AND m.chat_id = ${chat.chatId} AND m.principal_kind = 'person' AND m.role = 'owner')
      AND EXISTS (SELECT 1 FROM kin_chat_members mine WHERE mine.org_id = p.org_id
        AND mine.chat_id = ${chat.chatId} AND mine.principal_kind = 'person'
        AND mine.person_id = p.person_id AND mine.left_at IS NULL)
    LIMIT 1`;
  return row !== undefined;
});

/**
 * SQL over trusted column names: `person` is not the chat's owner, its `owner` member. Every
 * lead a chat holds is that person's (`KinGroups.ownersLead`, `createDirect`).
 */
const notOwnerSql = (org: string, chat: string, person: string) =>
  `NOT EXISTS (SELECT 1 FROM kin_chat_members owner WHERE owner.org_id = ${org}
    AND owner.chat_id = ${chat} AND owner.role = 'owner' AND owner.principal_kind = 'person'
    AND owner.person_id = ${person})`;

const nonOwnerMemberSql = (alias: string) =>
  `${alias}.principal_kind = 'person' AND ${alias}.left_at IS NULL
    AND NOT ${ownerLevelSql(`${alias}.org_id`, `${alias}.person_id`)}
    AND NOT (${alias}.role = 'owner' AND EXISTS (SELECT 1 FROM kin_agents a
      WHERE a.org_id = ${alias}.org_id AND a.owner_person_id = ${alias}.person_id))`;

/**
 * In the transaction that makes a member active: a person besides the owner reads from the next
 * seq on (or from `shared_from_seq` when `showEarlier` and the chat is already shared right now).
 * When no other active non-owner-level reader was present, `shared_from_seq` advances to the next
 * seq so any owner-only interval stays behind the floor. `kin_chats.shared_at` is left unused.
 */
export const recordJoin = Effect.fn("KinChatSharing.recordJoin")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: string;
    readonly chatId: string;
    readonly memberId: string;
    readonly preserveHistory?: true;
    readonly showEarlier?: boolean | undefined;
  },
) {
  const showEarlier = input.showEarlier === true ? 1 : 0;
  const otherActiveNonOwner = sql`EXISTS (SELECT 1 FROM kin_chat_members other
    WHERE other.org_id = c.org_id AND other.chat_id = c.chat_id
      AND other.member_id <> ${input.memberId}
      AND ${sql.literal(nonOwnerMemberSql("other"))})`;
  if (input.preserveHistory === true) {
    yield* sql`UPDATE kin_chat_members AS m SET joined_seq = (
      SELECT CASE
        WHEN ${otherActiveNonOwner} AND c.shared_from_seq IS NOT NULL
        THEN MAX(COALESCE(m.joined_seq, 0), c.shared_from_seq)
        ELSE c.last_seq + 1 END
      FROM kin_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id)
    WHERE m.org_id = ${input.orgId} AND m.member_id = ${input.memberId} AND m.left_at IS NULL
      AND ${sql.literal(nonOwnerMemberSql("m"))}
      AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}
      AND EXISTS (SELECT 1 FROM kin_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id
        AND c.kind <> 'direct' AND c.task_record_id IS NULL
        AND (c.team_id IS NULL OR c.team_id NOT LIKE 'people:%'))`;
  } else {
    yield* sql`UPDATE kin_chat_members AS m SET joined_seq = CASE
      WHEN m.principal_kind = 'person' AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}
      THEN (SELECT CASE
        WHEN ${showEarlier} = 1 AND ${otherActiveNonOwner}
        THEN COALESCE(c.shared_from_seq, c.last_seq + 1)
        ELSE c.last_seq + 1 END
        FROM kin_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id)
      WHEN m.principal_kind = 'agent'
      THEN (SELECT CASE WHEN c.kind <> 'direct' AND c.last_seq > 0 THEN c.last_seq + 1 ELSE 0 END
        FROM kin_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id)
      ELSE 0 END
    WHERE m.org_id = ${input.orgId} AND m.member_id = ${input.memberId} AND m.left_at IS NULL`;
  }
  const preserveOwner = input.preserveHistory === true;
  const shared = yield* sql`UPDATE kin_chats AS c SET shared_from_seq = c.last_seq + 1
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId}
      AND (c.shared_from_seq IS NULL
        OR (c.task_record_id IS NULL AND NOT ${otherActiveNonOwner}
          AND (${preserveOwner ? 0 : 1} = 1 OR EXISTS (SELECT 1 FROM kin_chat_members nm
            WHERE nm.org_id = c.org_id AND nm.chat_id = c.chat_id
              AND nm.member_id = ${input.memberId} AND ${sql.literal(nonOwnerMemberSql("nm"))}))))
      AND EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = c.org_id
        AND m.chat_id = c.chat_id AND m.member_id = ${input.memberId} AND m.left_at IS NULL
        AND m.principal_kind = 'person' AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))})
    RETURNING chat_id`;
  return shared.length > 0;
});

/**
 * Whether anyone below owner level (`KinAccess`), other than the owner member of the chat's
 * leads, reads the chat right now (active members only; `kin_chats.shared_at` is left unused).
 * A co-owner's own chat with a lead is theirs as the owner's is his. None found is shared.
 */
export const chatShared = Effect.fn("KinChatSharing.chatShared")(function* (
  sql: SqlClient.SqlClient,
  input: { readonly orgId: string; readonly chatId: string },
) {
  const rows = yield* sql`SELECT 1 FROM kin_chats c
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId}
      AND NOT EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = c.org_id
        AND m.chat_id = c.chat_id AND ${sql.literal(nonOwnerMemberSql("m"))})
    LIMIT 1`;
  return rows.length === 0;
});

/**
 * The chat's history floor: the first seq a shared turn may see of it. The latest join among the
 * people in it now besides its owner, never below where it was first shared; a re-join raises it.
 * NULL for a chat never shared or not found, so a shared turn sees none of it.
 */
export const historyFloor = (
  sql: SqlClient.SqlClient,
  orgId: string | Statement.Fragment,
  chatId: string | Statement.Fragment,
) =>
  sql`(SELECT MAX(c.shared_from_seq, COALESCE((SELECT MAX(m.joined_seq) FROM kin_chat_members m
      WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'person'
        AND m.left_at IS NULL AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}), 0))
    FROM kin_chats c WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId})`;

/** The first seq `memberId` may read: their join's, 0 for the owner; no member reads from 0. */
const joinedFrom = (sql: SqlClient.SqlClient, orgId: string, memberId: string) =>
  sql`COALESCE((SELECT joined.joined_seq FROM kin_chat_members joined
    WHERE joined.org_id = ${orgId} AND joined.member_id = ${memberId}), 0)`;

const handoffPrefixes = ["kin-handoff:", "kin-handoff-back:", "kin-forwarded-context-"] as const;

export const visibleToPeople = (sql: SqlClient.SqlClient, alias = "kin_messages") =>
  sql`NOT (${sql.literal(`${alias}.discussion_id IS NULL AND (${alias}.relay_json IS NULL
    OR json_extract(${alias}.relay_json, '$.personId') IS NULL)`)}
    AND (${sql.or(
      handoffPrefixes.map(
        (prefix) =>
          sql`substr(${sql.literal(`${alias}.message_id`)}, 1, ${prefix.length}) = ${prefix}`,
      ),
    )}))`;

export const isAgentHandoff = (message: KinMessage) =>
  message.discussionId === undefined &&
  message.relay?.personId === undefined &&
  handoffPrefixes.some((prefix) => message.messageId.startsWith(prefix));

/**
 * Whether a row of `kin_messages` (unaliased) is one `memberId` may read: from their join on,
 * and not a tap on a card from before it, whose text would carry that card's. Undefined: any.
 * `floorOf`, a shared turn's read of that chat: from its history floor on too.
 */
export const readableBy = (
  sql: SqlClient.SqlClient,
  orgId: string,
  memberId: string | undefined,
  floorOf?: string,
) => {
  const floor = floorOf === undefined ? undefined : historyFloor(sql, orgId, floorOf);
  const joined = memberId === undefined ? undefined : joinedFrom(sql, orgId, memberId);
  const from =
    joined === undefined ? floor : floor === undefined ? joined : sql`MAX(${joined}, ${floor})`;
  if (from === undefined) return sql`1 = 1`;
  const person =
    memberId === undefined
      ? sql`0`
      : sql`EXISTS (SELECT 1 FROM kin_chat_members viewer
        WHERE viewer.org_id = ${orgId} AND viewer.member_id = ${memberId}
          AND viewer.principal_kind = 'person')`;
  return readableFrom(sql, orgId, from, person);
};

/** `readableBy` from the seq `from` (SQL) on; a query's own member row can give it. */
export const readableFrom = (
  sql: SqlClient.SqlClient,
  orgId: string | Statement.Fragment,
  from: Statement.Fragment,
  person = sql`1`,
) =>
  sql`(kin_messages.seq >= ${from} AND (${visibleToPeople(sql)} OR NOT ${person}) AND (kin_messages.widget_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM kin_widgets card JOIN kin_messages anchor ON anchor.org_id = card.org_id
      AND anchor.message_id = card.message_id
    WHERE card.org_id = ${orgId} AND card.widget_id = kin_messages.widget_id
      AND anchor.seq < ${from})) AND (kin_messages.reply_to IS NULL OR NOT EXISTS (
    SELECT 1 FROM kin_messages target
    WHERE target.org_id = ${orgId} AND target.message_id = kin_messages.reply_to
      AND target.seq < ${from})))`;

/** A row of `kin_messages` (unaliased) this person reads now: in its chat, from their join on. */
export const personReads = (sql: SqlClient.SqlClient, personId: string | Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM kin_chat_members reader WHERE reader.org_id = kin_messages.org_id
    AND reader.chat_id = kin_messages.chat_id AND reader.principal_kind = 'person'
    AND reader.person_id = ${personId} AND reader.left_at IS NULL
    AND ${readableFrom(sql, sql`kin_messages.org_id`, sql`COALESCE(reader.joined_seq, 0)`)})`;

/** Whether `memberId` may read `messageId`, by `readableBy`; `floorOf` as there. */
export const memberReads = Effect.fn("KinChatSharing.memberReads")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: string;
    readonly memberId: string;
    readonly messageId: string;
    readonly floorOf?: string | undefined;
  },
) {
  const rows = yield* sql`SELECT 1 FROM kin_messages WHERE kin_messages.org_id = ${input.orgId}
    AND kin_messages.message_id = ${input.messageId}
    AND ${readableBy(sql, input.orgId, input.memberId, input.floorOf)} LIMIT 1`;
  return rows.length > 0;
});
