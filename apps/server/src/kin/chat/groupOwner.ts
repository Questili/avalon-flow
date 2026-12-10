import {
  KinAgentId,
  KinMemberId,
  KinMessageId,
  KinWakeupId,
  type KinChatId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { isOwnerLevelSql } from "../people/KinAccess.ts";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { KinStop } from "../lead/KinStop.ts";
import { syncQueued, type KinPresence } from "../reply/KinPresence.ts";
import { KinChatHub } from "./KinChatHub.ts";
import * as Chat from "./KinChatRepository.ts";

const CHAT_EVENT_TAGS = ["chat.message", "widget.action", "chat.reaction"] as const;

/** What the caller's layer was built with; a closed group's turns stop and queues redraw through them. */
type Running = {
  readonly stop: Option.Option<KinStop["Service"]>;
  readonly presence: Option.Option<KinPresence["Service"]>;
};

/**
 * A group always keeps someone who can stop its agents: with its owner gone, the person in it
 * longest takes the role; with no person left, it closes as a deleted group does, its turns
 * stopped. A task's chat keeps its roles by the task.
 */
export const afterPersonLeft = Effect.fn("KinGroups.afterPersonLeft")(
  function* (orgId: KinOrgId, chatId: KinChatId, at: string, running: Running) {
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Chat.KinChatRepository;
    const hub = yield* KinChatHub;
    const [chat] = yield* sql<{ people: number; ownerHeld: number }>`
      SELECT
        (SELECT COUNT(*) FROM kin_chat_members m WHERE m.org_id = c.org_id
          AND m.chat_id = c.chat_id AND m.principal_kind = 'person' AND m.left_at IS NULL) AS people,
        EXISTS (SELECT 1 FROM kin_chat_members held WHERE held.org_id = c.org_id
          AND held.chat_id = c.chat_id AND held.role = 'owner' AND held.left_at IS NULL) AS "ownerHeld"
      FROM kin_chats c
      WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind <> 'direct'
        AND c.task_record_id IS NULL AND c.archived_at IS NULL`;
    if (chat === undefined) return;
    if (chat.people === 0) return yield* closeEmpty(orgId, chatId, at, running);
    if (chat.ownerHeld === 1) return;
    const [next] = yield* sql<{ memberId: string; name: string }>`
      SELECT m.member_id AS "memberId", p.display_name AS "name"
      FROM kin_chat_members m
      JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
      WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.principal_kind = 'person'
        AND m.left_at IS NULL AND p.removed_at IS NULL
        AND EXISTS (SELECT 1 FROM kin_chat_members gone WHERE gone.org_id = m.org_id
          AND gone.chat_id = m.chat_id AND gone.role = 'owner' AND gone.left_at IS NOT NULL)
      -- An owner or co-owner in it first, oldest join first; a teammate only when none is.
      ORDER BY ${sql.literal(isOwnerLevelSql("p"))} DESC, m.joined_at, m.member_id LIMIT 1`;
    if (next === undefined) return;
    // The one who left becomes a member, so coming back never makes a second owner.
    yield* sql`UPDATE kin_chat_members SET role = 'member' WHERE org_id = ${orgId}
      AND chat_id = ${chatId} AND role = 'owner' AND left_at IS NOT NULL`;
    yield* sql`UPDATE kin_chat_members SET role = 'owner' WHERE org_id = ${orgId}
      AND member_id = ${next.memberId}`;
    const member = yield* repo.getMember({ orgId, memberId: KinMemberId.make(next.memberId) });
    const messageId = KinMessageId.make(`kin-group-owner:${chatId}:${next.memberId}:${at}`);
    yield* repo.insertMessage({
      orgId,
      chatId,
      audience: "chat",
      messageId,
      author: { _tag: "system" },
      kind: "text",
      // Older clients read this; newer ones say it in the reader's language from `groupManager`.
      body: `${next.name} now manages this group.`,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: at,
      editedAt: null,
    });
    yield* sql`UPDATE kin_messages SET group_manager_json = json_object('name', ${next.name})
      WHERE org_id = ${orgId} AND message_id = ${messageId}`;
    const line = yield* repo.getMessage({ orgId, messageId });
    yield* sql.afterCommit(
      Effect.gen(function* () {
        if (Option.isSome(member))
          yield* hub.publish({ type: "member.updated", orgId, chatId, member: member.value });
        if (Option.isSome(line))
          yield* hub.publish({ type: "message.posted", orgId, message: line.value });
      }),
    );
  },
  Effect.catchTags({
    SqlError: (cause) => Effect.fail(toPersistenceSqlError("KinGroups.afterPersonLeft")(cause)),
  }),
);

/** The last person left: nobody is there to read, answer or stop what its agents do. */
const closeEmpty = Effect.fn("KinGroups.closeEmpty")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
  at: string,
  { stop, presence }: Running,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Chat.KinChatRepository;
  const hub = yield* KinChatHub;
  const ms = yield* Clock.currentTimeMillis;
  const about = sql`tag IN ${sql.in(CHAT_EVENT_TAGS)} AND json_extract(json, '$.chatId') = ${chatId}`;
  const aborted = yield* sql<{ wakeupId: string }>`
    UPDATE kin_wakeups SET aborted_at = ${ms}
    WHERE org_id = ${orgId} AND status = 'running' AND aborted_at IS NULL AND settled_at IS NULL
      AND wakeup_id IN (SELECT wakeup_id FROM kin_events
        WHERE org_id = ${orgId} AND state = 'claimed' AND ${about})
    RETURNING wakeup_id AS "wakeupId"`;
  const dropped = yield* sql<{ agentId: string }>`
    UPDATE kin_events SET state = 'expired'
    WHERE org_id = ${orgId} AND state IN ('queued', 'claimed') AND ${about}
    RETURNING agent_id AS "agentId"`;
  yield* repo.updateChat({ orgId, chatId, archivedAt: at });
  const removed = (yield* repo.listMembers({ orgId, chatId }))
    .filter((member) => member.leftAt === null)
    .map((member) => ({ ...member, leftAt: at }));
  const waiting = (yield* Effect.forEach(removed, (member) => repo.leaveChat(member))).flat();
  yield* sql.afterCommit(
    Effect.gen(function* () {
      for (const item of waiting) yield* hub.publish({ type: "waiting.updated", orgId, item });
      for (const member of removed) yield* hub.publish({ type: "member.removed", orgId, member });
      if (Option.isSome(stop) && aborted.length > 0)
        yield* stop.value.abortTurns(
          orgId,
          aborted.map((row) => KinWakeupId.make(row.wakeupId)),
        );
      if (Option.isSome(presence))
        for (const agentId of new Set(dropped.map((row) => row.agentId)))
          yield* syncQueued(presence.value, orgId, KinAgentId.make(agentId)).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
    }),
  );
});
