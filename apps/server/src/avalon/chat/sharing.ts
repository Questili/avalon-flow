import {
  AVALON_INVOICE_CHAT_TEAM_PREFIX,
  avalonIsPeopleChat,
  type AvalonChat,
  type AvalonMessage,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { isOwnerLevelSql, ownerLevelSql } from "../people/AvalonAccess.ts";

/**
 * Who runs a group, from the person's level now, never the stored `owner` role alone. Below the
 * owner level: its `owner` member in a teammate-made plain group or an invoice discussion,
 * and to `clear` its maker too. It grants nothing an agent owner has.
 */
export const canManageGroup = Effect.fn("AvalonChatSharing.canManageGroup")(function* (
  chat: Pick<AvalonChat, "orgId" | "chatId" | "kind" | "teamId">,
  personId: AvalonPersonId,
  action: "manage" | "clear" = "manage",
) {
  if (chat.kind === "direct" || avalonIsPeopleChat(chat)) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM avalon_people p
    JOIN avalon_chat_members mine ON mine.org_id = p.org_id AND mine.chat_id = ${chat.chatId}
      AND mine.principal_kind = 'person' AND mine.person_id = p.person_id
      AND mine.left_at IS NULL
    JOIN avalon_chats c ON c.org_id = p.org_id AND c.chat_id = mine.chat_id
    WHERE p.org_id = ${chat.orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL
      AND CASE WHEN ${sql.literal(isOwnerLevelSql("p"))}
        THEN mine.role = 'owner' OR EXISTS (SELECT 1 FROM avalon_chat_members m
          JOIN avalon_people mp ON mp.org_id = m.org_id AND mp.person_id = m.person_id
            AND mp.removed_at IS NULL
          WHERE m.org_id = p.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'person'
            AND m.role = 'owner' AND m.left_at IS NULL)
        ELSE mine.role = 'owner'
          AND ((c.team_id IS NULL AND c.made_by_teammate_id IS NOT NULL)
            OR c.team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"})
          AND c.task_record_id IS NULL
          AND (${action} = 'manage' OR c.made_by_teammate_id = p.person_id) END
    LIMIT 1`;
  return row !== undefined;
});

/**
 * Why a teammate who runs a group may not wipe it, or undefined: never while an owner or co-owner
 * is in it, and never a clear while a Confirm card in it still waits on someone's tap. The owner
 * level is never held back here.
 */
export const teammateWipeBlock = Effect.fn("AvalonChatSharing.teammateWipeBlock")(function* (
  chat: Pick<AvalonChat, "orgId" | "chatId">,
  personId: AvalonPersonId,
  action: "clear" | "delete",
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ caller: number; owners: number; open: number }>`SELECT
      EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = ${chat.orgId}
        AND p.person_id = ${personId} AND ${sql.literal(isOwnerLevelSql("p"))}) AS caller,
      EXISTS (SELECT 1 FROM avalon_chat_members m
        JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
          AND p.removed_at IS NULL
        WHERE m.org_id = ${chat.orgId} AND m.chat_id = ${chat.chatId}
          AND m.principal_kind = 'person' AND m.left_at IS NULL
          AND ${sql.literal(isOwnerLevelSql("p"))}) AS owners,
      -- A Confirm still waiting: a held mail or connection call, an open card's sealed plan (one
      -- answered, expired or closed waits for nothing, as in closeSubject), an open approval.
      (EXISTS (SELECT 1 FROM avalon_connection_asks a WHERE a.org_id = ${chat.orgId}
          AND a.chat_id = ${chat.chatId} AND a.state IN ('open', 'sending'))
        OR EXISTS (SELECT 1 FROM avalon_card_plans cp JOIN avalon_widgets w ON w.org_id = cp.org_id
            AND w.widget_id = cp.widget_id AND w.chat_id = cp.chat_id AND w.closed_at IS NULL
          WHERE cp.org_id = ${chat.orgId} AND cp.chat_id = ${chat.chatId}
            AND cp.ran_message_id IS NULL)
        OR EXISTS (SELECT 1 FROM avalon_widgets w WHERE w.org_id = ${chat.orgId}
          AND w.chat_id = ${chat.chatId} AND w.type = 'approval' AND w.closed_at IS NULL)) AS open`;
  if (row === undefined || row.caller === 1) return undefined;
  if (row.owners === 1) return `An owner is in this group, so only an owner can ${action} it.`;
  if (action === "clear" && row.open === 1)
    return "A Confirm card here still waits on someone's tap. Clear the group once it is answered, or ask an owner.";
  return undefined;
});

/**
 * SQL over trusted column names: `person` is not the chat's owner: its `owner` member who is
 * owner level now. Running a group alone never widens its history for someone below that.
 */
const notOwnerSql = (org: string, chat: string, person: string) =>
  `NOT EXISTS (SELECT 1 FROM avalon_chat_members owner WHERE owner.org_id = ${org}
    AND owner.chat_id = ${chat} AND owner.role = 'owner' AND owner.principal_kind = 'person'
    AND owner.person_id = ${person} AND ${ownerLevelSql(org, person)})`;

const nonOwnerMemberSql = (alias: string) =>
  `${alias}.principal_kind = 'person' AND ${alias}.left_at IS NULL
    AND NOT ${ownerLevelSql(`${alias}.org_id`, `${alias}.person_id`)}
    AND NOT (${alias}.role = 'owner' AND EXISTS (SELECT 1 FROM avalon_agents a
      WHERE a.org_id = ${alias}.org_id AND a.owner_person_id = ${alias}.person_id))`;

/**
 * Moves `shared_from_seq` to `last_seq + 1` whenever a non-task chat turns shared (no other active
 * non-owner-level reader besides `memberId`), or initializes it on first share. `shared_at` is unused.
 */
export const advanceSharedFloor = Effect.fn("AvalonChatSharing.advanceSharedFloor")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: string;
    readonly chatId: string;
    readonly memberId: string;
    readonly groupOnly?: true;
    readonly preserveOwnerFloor?: boolean;
  },
) {
  const otherActiveNonOwner = sql`EXISTS (SELECT 1 FROM avalon_chat_members other
    WHERE other.org_id = c.org_id AND other.chat_id = c.chat_id
      AND other.member_id <> ${input.memberId}
      AND ${sql.literal(nonOwnerMemberSql("other"))})`;
  const preserveOwner = input.preserveOwnerFloor === true;
  const groupGuard =
    input.groupOnly === true ? sql`AND c.kind <> 'direct' AND c.task_record_id IS NULL` : sql``;
  // A demoted co-owner may have created the group (role = 'owner'), so `nonOwnerMemberSql` alone
  // identifies them; a join also allows a co-owner to initialize `shared_from_seq` on a fresh chat.
  const memberGuard =
    input.groupOnly === true
      ? sql`${sql.literal(nonOwnerMemberSql("m"))}`
      : sql`m.left_at IS NULL AND m.principal_kind = 'person'
          AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}`;
  const rows = yield* sql`UPDATE avalon_chats AS c SET shared_from_seq = c.last_seq + 1
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId}
      ${groupGuard}
      AND (
        (c.shared_from_seq IS NULL AND c.task_record_id IS NULL
          AND (${input.groupOnly === true ? sql`NOT ${otherActiveNonOwner}` : sql`1 = 1`}))
        OR (c.kind <> 'direct' AND c.task_record_id IS NULL
          AND NOT ${otherActiveNonOwner}
          AND (${preserveOwner ? 0 : 1} = 1 OR EXISTS (SELECT 1 FROM avalon_chat_members nm
            WHERE nm.org_id = c.org_id AND nm.chat_id = c.chat_id
              AND nm.member_id = ${input.memberId} AND ${sql.literal(nonOwnerMemberSql("nm"))})))
      )
      AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id
        AND m.chat_id = c.chat_id AND m.member_id = ${input.memberId}
        AND ${memberGuard})
    RETURNING chat_id`;
  return rows.length > 0;
});

/**
 * In the transaction that makes a member active: a person besides the owner reads from the next
 * seq on (or from `MAX(shared_from_seq, chooser.joined_seq)` when `showEarlier` and the chat is
 * already shared right now). Delegates the shared-floor move to `advanceSharedFloor`.
 */
export const recordJoin = Effect.fn("AvalonChatSharing.recordJoin")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: string;
    readonly chatId: string;
    readonly memberId: string;
    readonly preserveHistory?: true;
    readonly showEarlier?: boolean | undefined;
    readonly showEarlierBy?: string | undefined;
  },
) {
  const showEarlier = input.showEarlier === true ? 1 : 0;
  const otherActiveNonOwner = sql`EXISTS (SELECT 1 FROM avalon_chat_members other
    WHERE other.org_id = c.org_id AND other.chat_id = c.chat_id
      AND other.member_id <> ${input.memberId}
      AND ${sql.literal(nonOwnerMemberSql("other"))})`;
  if (input.preserveHistory === true) {
    yield* sql`UPDATE avalon_chat_members AS m SET joined_seq = (
      SELECT CASE
        WHEN c.task_record_id IS NOT NULL
        THEN MAX(COALESCE(m.joined_seq, 0), COALESCE(c.shared_from_seq, 1))
        WHEN ${otherActiveNonOwner} AND c.shared_from_seq IS NOT NULL
        THEN MAX(COALESCE(m.joined_seq, 0), c.shared_from_seq)
        ELSE c.last_seq + 1 END
      FROM avalon_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id)
    WHERE m.org_id = ${input.orgId} AND m.member_id = ${input.memberId} AND m.left_at IS NULL
      AND ${sql.literal(nonOwnerMemberSql("m"))}
      AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}
      AND EXISTS (SELECT 1 FROM avalon_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id
        AND c.kind <> 'direct'
        AND (c.team_id IS NULL OR c.team_id NOT LIKE 'people:%'))`;
  } else {
    yield* sql`UPDATE avalon_chat_members AS m SET joined_seq = CASE
      WHEN m.principal_kind = 'person' AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}
      THEN (SELECT CASE
        WHEN ${showEarlier} = 1 AND (${otherActiveNonOwner} OR c.task_record_id IS NOT NULL)
        THEN CASE
          WHEN c.shared_from_seq IS NULL AND c.task_record_id IS NULL THEN c.last_seq + 1
          ELSE MAX(
            COALESCE(c.shared_from_seq, 1),
            COALESCE((SELECT chooser.joined_seq FROM avalon_chat_members chooser
              WHERE chooser.org_id = c.org_id AND chooser.chat_id = c.chat_id
                AND chooser.member_id = ${input.showEarlierBy ?? null}
                AND chooser.left_at IS NULL), 0)
          ) END
        ELSE c.last_seq + 1 END
        FROM avalon_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id)
      WHEN m.principal_kind = 'agent'
      THEN (SELECT CASE WHEN c.kind <> 'direct' AND c.last_seq > 0 THEN c.last_seq + 1 ELSE 0 END
        FROM avalon_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id)
      ELSE 0 END
    WHERE m.org_id = ${input.orgId} AND m.member_id = ${input.memberId} AND m.left_at IS NULL`;
  }
  return yield* advanceSharedFloor(sql, {
    orgId: input.orgId,
    chatId: input.chatId,
    memberId: input.memberId,
    preserveOwnerFloor: input.preserveHistory === true,
  });
});

/**
 * Whether someone this person adds now with `showEarlier` would read anything from before their
 * join, by the same floor `recordJoin` gives them.
 */
export const hasEarlierToShow = Effect.fn("AvalonChatSharing.hasEarlierToShow")(function* (
  chat: Pick<AvalonChat, "orgId" | "chatId">,
  chooser: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_chats c
    JOIN avalon_chat_members mine ON mine.org_id = c.org_id AND mine.chat_id = c.chat_id
      AND mine.principal_kind = 'person' AND mine.person_id = ${chooser} AND mine.left_at IS NULL
    WHERE c.org_id = ${chat.orgId} AND c.chat_id = ${chat.chatId}
      AND c.kind <> 'direct' AND c.task_record_id IS NULL
      AND MAX(c.shared_from_seq, COALESCE(mine.joined_seq, 0)) <= c.last_seq
      AND EXISTS (SELECT 1 FROM avalon_chat_members other WHERE other.org_id = c.org_id
        AND other.chat_id = c.chat_id AND ${sql.literal(nonOwnerMemberSql("other"))})
    LIMIT 1`;
  return rows.length > 0;
});

/** SQL predicate for whether `chatAlias` (`avalon_chats`) is shared right now. */
export const chatSharedSql = (chatAlias: string) =>
  `(${chatAlias}.task_record_id IS NOT NULL OR EXISTS (SELECT 1 FROM avalon_chat_members sm
    WHERE sm.org_id = ${chatAlias}.org_id AND sm.chat_id = ${chatAlias}.chat_id
      AND ${nonOwnerMemberSql("sm")}))`;

/**
 * Floor for a task chat viewer (who may not have a member row yet): 0 for owner-level people,
 * else the greater of any member row's `joined_seq` and the task chat's `shared_from_seq`.
 */
export const taskViewerFloor = (
  sql: SqlClient.SqlClient,
  orgId: string | Statement.Fragment,
  chatId: string | Statement.Fragment,
  personId: string | Statement.Fragment,
) =>
  sql`MAX(
    COALESCE((
      SELECT MAX(vm.joined_seq) FROM avalon_chat_members vm
      WHERE vm.org_id = ${orgId} AND vm.chat_id = ${chatId}
        AND vm.principal_kind = 'person' AND vm.person_id = ${personId}
    ), 0),
    CASE WHEN EXISTS (
      SELECT 1 FROM avalon_people vp
      WHERE vp.org_id = ${orgId} AND vp.person_id = ${personId}
        AND ${sql.literal(ownerLevelSql("vp.org_id", "vp.person_id"))}
    ) THEN 0 ELSE COALESCE((
      SELECT tc.shared_from_seq FROM avalon_chats tc
      WHERE tc.org_id = ${orgId} AND tc.chat_id = ${chatId} AND tc.task_record_id IS NOT NULL
    ), 0) END
  )`;

/**
 * Whether a chat is shared right now: task chats stay always shared; otherwise anyone below owner
 * level (`AvalonAccess`), other than the owner member of the chat's leads, is currently active
 * (`left_at IS NULL`; `avalon_chats.shared_at` is left unused). None found is shared.
 */
export const chatShared = Effect.fn("AvalonChatSharing.chatShared")(function* (
  sql: SqlClient.SqlClient,
  input: { readonly orgId: string; readonly chatId: string },
) {
  const rows = yield* sql`SELECT 1 FROM avalon_chats c
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId}
      AND NOT ${sql.literal(chatSharedSql("c"))}
    LIMIT 1`;
  return rows.length === 0;
});

/**
 * The chat's history floor: the first seq a shared turn may see of it. The latest join among the
 * people in it now besides its owner, never below `shared_from_seq` (1 on task chats); a re-join
 * or demotion raises it. NULL for a non-task chat never shared or not found.
 */
export const historyFloor = (
  sql: SqlClient.SqlClient,
  orgId: string | Statement.Fragment,
  chatId: string | Statement.Fragment,
) =>
  sql`(SELECT MAX(
      CASE WHEN c.task_record_id IS NOT NULL THEN COALESCE(c.shared_from_seq, 1) ELSE c.shared_from_seq END,
      COALESCE((SELECT MAX(m.joined_seq) FROM avalon_chat_members m
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'person'
          AND m.left_at IS NULL AND ${sql.literal(notOwnerSql("m.org_id", "m.chat_id", "m.person_id"))}), 0))
    FROM avalon_chats c WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId})`;

/** The first seq `memberId` may read: their join's, 0 for the owner; no member reads from 0. */
const joinedFrom = (sql: SqlClient.SqlClient, orgId: string, memberId: string) =>
  sql`COALESCE((SELECT joined.joined_seq FROM avalon_chat_members joined
    WHERE joined.org_id = ${orgId} AND joined.member_id = ${memberId}), 0)`;

const handoffPrefixes = [STORED_ID.handoff, STORED_ID.handoffBack] as const;

export const visibleToPeople = (sql: SqlClient.SqlClient, alias = "avalon_messages") =>
  sql`NOT (${sql.literal(`${alias}.discussion_id IS NULL AND (${alias}.relay_json IS NULL
    OR json_extract(${alias}.relay_json, '$.personId') IS NULL)`)}
    AND (${sql.or(
      handoffPrefixes.map(
        (prefix) =>
          sql`substr(${sql.literal(`${alias}.message_id`)}, 1, ${prefix.length}) = ${prefix}`,
      ),
    )}))`;

export const isAgentHandoff = (message: AvalonMessage) =>
  message.relay?.personId === undefined &&
  handoffPrefixes.some((prefix) => message.messageId.startsWith(prefix));

/**
 * Whether a row of `avalon_messages` (unaliased) is one `memberId` may read: from their join on,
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
      : sql`EXISTS (SELECT 1 FROM avalon_chat_members viewer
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
  sql`(avalon_messages.seq >= ${from} AND (${visibleToPeople(sql)} OR NOT ${person}) AND (avalon_messages.widget_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM avalon_widgets card JOIN avalon_messages anchor ON anchor.org_id = card.org_id
      AND anchor.message_id = card.message_id
    WHERE card.org_id = ${orgId} AND card.widget_id = avalon_messages.widget_id
      AND anchor.seq < ${from})))`;

/** A sent file is available to a shared turn only from the history everyone still reads. */
export const sentFileSource = (
  sql: SqlClient.SqlClient,
  orgId: string,
  chatId: string,
  shared: boolean,
) =>
  sql`FROM avalon_message_attachments a
    JOIN avalon_messages ON avalon_messages.org_id = a.org_id AND avalon_messages.message_id = a.message_id
    WHERE a.org_id = ${orgId} AND a.chat_id = ${chatId} AND avalon_messages.status <> 'deleted'
      ${shared ? sql`AND ${readableFrom(sql, orgId, sql`COALESCE(${historyFloor(sql, orgId, chatId)}, 0)`)}` : sql``}`;

/** A row of `avalon_messages` (unaliased) this person reads now: in its chat, from their join on. */
export const personReads = (sql: SqlClient.SqlClient, personId: string | Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM avalon_chat_members seat WHERE seat.org_id = avalon_messages.org_id
    AND seat.chat_id = avalon_messages.chat_id AND seat.principal_kind = 'person'
    AND seat.person_id = ${personId} AND seat.left_at IS NULL
    AND ${readableFrom(sql, sql`avalon_messages.org_id`, sql`COALESCE(seat.joined_seq, 0)`)})`;

/** Whether `memberId` may read `messageId`, by `readableBy`; `floorOf` as there. */
export const memberReads = Effect.fn("AvalonChatSharing.memberReads")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: string;
    readonly memberId: string;
    readonly messageId: string;
    readonly floorOf?: string | undefined;
  },
) {
  const rows =
    yield* sql`SELECT 1 FROM avalon_messages WHERE avalon_messages.org_id = ${input.orgId}
    AND avalon_messages.message_id = ${input.messageId}
    AND ${readableBy(sql, input.orgId, input.memberId, input.floorOf)} LIMIT 1`;
  return rows.length > 0;
});
