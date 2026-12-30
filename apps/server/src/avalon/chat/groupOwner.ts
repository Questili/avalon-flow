import {
  AvalonAgentId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonWakeupId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { AvalonStop } from "../lead/AvalonStop.ts";
import { syncQueued, type AvalonPresence } from "../reply/AvalonPresence.ts";
import { AvalonChatHub } from "./AvalonChatHub.ts";
import * as Chat from "./AvalonChatRepository.ts";

const CHAT_EVENT_TAGS = ["chat.message", "widget.action", "chat.reaction"] as const;

/** What the caller's layer was built with; a closed group's turns stop and queues redraw through them. */
type Running = {
  readonly stop: Option.Option<AvalonStop["Service"]>;
  readonly presence: Option.Option<AvalonPresence["Service"]>;
};

/**
 * A group always keeps someone who can stop its agents: with its owner gone, the person in it
 * longest takes the role; with no person left, it closes as a deleted group does, its turns
 * stopped. A task's chat keeps its roles by the task.
 */
export const afterPersonLeft = Effect.fn("AvalonGroups.afterPersonLeft")(
  function* (orgId: AvalonOrgId, chatId: AvalonChatId, at: string, running: Running) {
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Chat.AvalonChatRepository;
    const hub = yield* AvalonChatHub;
    const [chat] = yield* sql<{ people: number; ownerHeld: number }>`
      SELECT
        (SELECT COUNT(*) FROM avalon_chat_members m WHERE m.org_id = c.org_id
          AND m.chat_id = c.chat_id AND m.principal_kind = 'person' AND m.left_at IS NULL) AS people,
        EXISTS (SELECT 1 FROM avalon_chat_members held WHERE held.org_id = c.org_id
          AND held.chat_id = c.chat_id AND held.role = 'owner' AND held.left_at IS NULL) AS "ownerHeld"
      FROM avalon_chats c
      WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind <> 'direct'
        AND c.task_record_id IS NULL AND c.archived_at IS NULL`;
    if (chat === undefined) return;
    if (chat.people === 0) return yield* closeEmpty(orgId, chatId, at, running);
    if (chat.ownerHeld === 1) return;
    const [next] = yield* sql<{ memberId: string; name: string }>`
      SELECT m.member_id AS "memberId", p.display_name AS "name"
      FROM avalon_chat_members m
      JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
      WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.principal_kind = 'person'
        AND m.left_at IS NULL AND p.removed_at IS NULL
        AND EXISTS (SELECT 1 FROM avalon_chat_members gone WHERE gone.org_id = m.org_id
          AND gone.chat_id = m.chat_id AND gone.role = 'owner' AND gone.left_at IS NOT NULL)
      -- An owner or co-owner in it first, oldest join first; a teammate only when none is.
      ORDER BY ${sql.literal(isOwnerLevelSql("p"))} DESC, m.joined_at, m.member_id LIMIT 1`;
    if (next === undefined) return;
    // The one who left becomes a member, so coming back never makes a second owner.
    yield* sql`UPDATE avalon_chat_members SET role = 'member' WHERE org_id = ${orgId}
      AND chat_id = ${chatId} AND role = 'owner' AND left_at IS NOT NULL`;
    yield* sql`UPDATE avalon_chat_members SET role = 'owner' WHERE org_id = ${orgId}
      AND member_id = ${next.memberId}`;
    const member = yield* repo.getMember({ orgId, memberId: AvalonMemberId.make(next.memberId) });
    const messageId = AvalonMessageId.make(
      `${STORED_ID.groupOwner}${chatId}:${next.memberId}:${at}`,
    );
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
    yield* sql`UPDATE avalon_messages SET group_manager_json = json_object('name', ${next.name})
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
    SqlError: (cause) => Effect.fail(toPersistenceSqlError("AvalonGroups.afterPersonLeft")(cause)),
  }),
);

/** The last person left: nobody is there to read, answer or stop what its agents do. */
const closeEmpty = Effect.fn("AvalonGroups.closeEmpty")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  at: string,
  { stop, presence }: Running,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Chat.AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const ms = yield* Clock.currentTimeMillis;
  const about = sql`tag IN ${sql.in(CHAT_EVENT_TAGS)} AND json_extract(json, '$.chatId') = ${chatId}`;
  const aborted = yield* sql<{ wakeupId: string }>`
    UPDATE avalon_wakeups SET aborted_at = ${ms}
    WHERE org_id = ${orgId} AND status = 'running' AND aborted_at IS NULL AND settled_at IS NULL
      AND wakeup_id IN (SELECT wakeup_id FROM avalon_events
        WHERE org_id = ${orgId} AND state = 'claimed' AND ${about})
    RETURNING wakeup_id AS "wakeupId"`;
  const dropped = yield* sql<{ agentId: string }>`
    UPDATE avalon_events SET state = 'expired'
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
          aborted.map((row) => AvalonWakeupId.make(row.wakeupId)),
        );
      if (Option.isSome(presence))
        for (const agentId of new Set(dropped.map((row) => row.agentId)))
          yield* syncQueued(presence.value, orgId, AvalonAgentId.make(agentId)).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
    }),
  );
});

/**
 * Someone let back on the team, whose groups closed only because they, or whoever stayed longer,
 * left the team: those open again with the agents they had. A group somebody deleted, or left by
 * hand as its last person, stays closed. Returns the groups opened.
 */
export const reopenEmptied = Effect.fn("AvalonGroups.reopenEmptied")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly removedAt: number;
}) {
  const { orgId, personId, removedAt } = input;
  const sql = yield* SqlClient.SqlClient;
  const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
  const closed = yield* sql<{ chatId: AvalonChatId; closedAt: string; lastOutAt: number | null }>`
    SELECT c.chat_id AS "chatId", c.archived_at AS "closedAt",
      CASE WHEN last.person_id = ${personId} THEN ${removedAt} ELSE p.removed_at END AS "lastOutAt"
    FROM avalon_chats c
    JOIN avalon_chat_members mine ON mine.org_id = c.org_id AND mine.chat_id = c.chat_id
      AND mine.principal_kind = 'person' AND mine.person_id = ${personId}
      AND mine.left_at = ${iso(removedAt)}
    JOIN avalon_chat_members last ON last.org_id = c.org_id AND last.chat_id = c.chat_id
      AND last.principal_kind = 'person' AND last.left_at = c.archived_at
    JOIN avalon_people p ON p.org_id = last.org_id AND p.person_id = last.person_id
    WHERE c.org_id = ${orgId} AND c.kind <> 'direct' AND c.task_record_id IS NULL
      -- Two people, or a record, have one open chat at a time: a newer one stands.
      AND NOT EXISTS (SELECT 1 FROM avalon_chats newer WHERE newer.org_id = c.org_id
        AND newer.team_id = c.team_id AND newer.archived_at IS NULL)
    ORDER BY c.chat_id`;
  const opened = new Map(
    closed.flatMap((row) =>
      row.lastOutAt !== null && iso(row.lastOutAt) === row.closedAt
        ? [[row.chatId, row.closedAt] as const]
        : [],
    ),
  );
  for (const [chatId, closedAt] of opened) {
    yield* sql`UPDATE avalon_chat_members SET left_at = NULL
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND principal_kind = 'agent'
        AND left_at = ${closedAt} AND agent_id IN (SELECT agent_id FROM avalon_agents
          WHERE org_id = ${orgId} AND retired_at IS NULL)`;
    yield* sql`UPDATE avalon_chats SET archived_at = NULL,
        lead_agent_id = (SELECT agent_id FROM avalon_chat_members WHERE org_id = ${orgId}
          AND chat_id = ${chatId} AND agent_id = lead_agent_id AND left_at IS NULL)
      WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
  }
  return [...opened.keys()];
});
