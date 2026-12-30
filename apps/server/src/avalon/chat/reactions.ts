import {
  AVALON_NO_REACTIONS,
  AVALON_YES_REACTIONS,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonReactionEmoji,
  type AvalonWakeupId,
  type AvalonChoiceCardState,
  type AvalonReaction,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { readableBy } from "./sharing.ts";
import { iso } from "../dayText.ts";

/** The backlog carries a chat's newest live reactions, at most this many. */
const BACKLOG_REACTIONS = 1_000;

const Row = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  memberId: AvalonMemberId,
  emoji: AvalonReactionEmoji,
  createdAt: Schema.Number,
  removedAt: Schema.NullOr(Schema.Number),
});
const toReaction = (row: typeof Row.Type): AvalonReaction => ({
  ...row,
  createdAt: iso(row.createdAt),
  removedAt: row.removedAt === null ? null : iso(row.removedAt),
});
const columns = `org_id AS "orgId", chat_id AS "chatId", message_id AS "messageId",
  member_id AS "memberId", emoji, created_at AS "createdAt", removed_at AS "removedAt"`;

type Key = {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly messageId: AvalonMessageId;
  readonly memberId: AvalonMemberId;
  readonly emoji: AvalonReactionEmoji;
};

/** 👍 ✅ read as yes, 👎 ❌ as no; every other reaction is a feeling and answers nothing. */
const reactionAnswer = (emoji: AvalonReactionEmoji): "yes" | "no" | null =>
  (AVALON_YES_REACTIONS as ReadonlyArray<string>).includes(emoji)
    ? "yes"
    : (AVALON_NO_REACTIONS as ReadonlyArray<string>).includes(emoji)
      ? "no"
      : null;

/** The option a yes/no reaction picks: only a card with exactly one yes and one no option. */
export const reactionOption = (card: AvalonChoiceCardState, emoji: AvalonReactionEmoji) => {
  const answer = reactionAnswer(emoji);
  if (answer === null) return undefined;
  const yes = card.options.filter((option) => option.kind === "yes");
  const no = card.options.filter((option) => option.kind === "no");
  if (yes.length !== 1 || no.length !== 1) return undefined;
  return answer === "yes" ? yes[0] : no[0];
};

/**
 * Turns the member's reaction on or off. Turning one on withdraws the member's other reactions
 * on the message, returned as `replaced`: one reaction per person per message. `changed` is
 * false when it already was; a re-added reaction gets a fresh `created_at`, so it reads as new.
 */
export const setReaction = Effect.fn("AvalonReactions.set")(
  function* (
    input: Key & {
      readonly on: boolean;
      readonly now: number;
      readonly wakeupId: AvalonWakeupId | null;
    },
  ) {
    const sql = yield* SqlClient.SqlClient;
    const replaced = input.on
      ? yield* SqlSchema.findAll({
          Request: Schema.Unknown,
          Result: Row,
          execute: () => sql`UPDATE avalon_reactions SET removed_at = ${input.now}
            WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
              AND message_id = ${input.messageId} AND member_id = ${input.memberId}
              AND emoji != ${input.emoji} AND removed_at IS NULL
            RETURNING ${sql.literal(columns)}`,
        })(input)
      : [];
    const rows = input.on
      ? yield* sql`INSERT INTO avalon_reactions
          (org_id, chat_id, message_id, member_id, emoji, created_at, removed_at, source_wakeup_id)
        VALUES (${input.orgId}, ${input.chatId}, ${input.messageId}, ${input.memberId}, ${input.emoji},
          ${input.now}, NULL, ${input.wakeupId})
        ON CONFLICT (org_id, chat_id, message_id, member_id, emoji) DO UPDATE SET
          created_at = excluded.created_at, removed_at = NULL, source_wakeup_id = excluded.source_wakeup_id
        WHERE avalon_reactions.removed_at IS NOT NULL
        RETURNING 1 AS changed`
      : yield* sql`UPDATE avalon_reactions SET removed_at = ${input.now}
        WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId}
          AND member_id = ${input.memberId} AND emoji = ${input.emoji} AND removed_at IS NULL
        RETURNING 1 AS changed`;
    const [stored] = yield* SqlSchema.findAll({
      Request: Schema.Unknown,
      Result: Row,
      execute: () => sql`SELECT ${sql.literal(columns)} FROM avalon_reactions
        WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND message_id = ${input.messageId}
          AND member_id = ${input.memberId} AND emoji = ${input.emoji}
        ORDER BY created_at`,
    })(input);
    return {
      reaction: stored === undefined ? null : toReaction(stored),
      changed: rows.length > 0,
      replaced: replaced.map(toReaction),
    };
  },
  Effect.mapError(toPersistenceSqlError("AvalonReactions.set")),
);

/** Live reactions in a chat, newest first; with `messageIds`, only on those messages. */
export const liveReactions = Effect.fn("AvalonReactions.live")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly messageIds?: ReadonlyArray<AvalonMessageId>;
    /** Only reactions on messages this member may read (`readableBy`). */
    readonly viewerMemberId?: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    if (input.messageIds !== undefined && input.messageIds.length === 0) return [];
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Unknown,
      Result: Row,
      execute: () => sql`SELECT ${sql.literal(columns)} FROM avalon_reactions
        WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND removed_at IS NULL
          ${input.messageIds === undefined ? sql`` : sql`AND message_id IN ${sql.in(input.messageIds)}`}
          ${input.viewerMemberId === undefined ? sql`` : sql`AND message_id IN (SELECT avalon_messages.message_id FROM avalon_messages WHERE avalon_messages.org_id = ${input.orgId} AND avalon_messages.chat_id = ${input.chatId} AND ${readableBy(sql, input.orgId, input.viewerMemberId)})`}
        ORDER BY created_at DESC, message_id, member_id, emoji LIMIT ${BACKLOG_REACTIONS}`,
    })(input);
    return rows.map(toReaction);
  },
  Effect.mapError(toPersistenceSqlError("AvalonReactions.live")),
);
