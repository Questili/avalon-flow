import {
  AVALON_INVOICE_CHAT_TEAM_PREFIX,
  avalonInvoiceChatRecordId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMember,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { effectiveAudience, peopleBehind } from "../lead/Audience.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { openAmong } from "../spaceEngine/service/chatRefs.ts";
import type { AgentIdentity, PersonIdentity } from "./AvalonIdentity.ts";
import { historyFloor, readableBy, readableFrom, taskViewerFloor } from "./sharing.ts";

/**
 * Who an agent acts for: its turn's people, from the server's own record of the turn; a turn of
 * owner-level people only acts for the owner. No turn acts for no one, except a post the server
 * makes itself. A member's agent also always acts for its own owner.
 */
export const actingPeopleForAgent = Effect.fn("AvalonChatMembers.actingPeopleForAgent")(function* (
  agent: Omit<AgentIdentity, "threadId" | "_tag">,
  extraPeople?: ReadonlyArray<AvalonPersonId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const people = new Set<AvalonPersonId>(extraPeople ?? []);
  const wakeupId = agent.wakeupId ?? agent.turnWakeupId;
  if (wakeupId !== undefined) {
    const turn = { orgId: agent.orgId, agentId: agent.agentId, wakeupId };
    const audience = yield* effectiveAudience(turn).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.actingPeopleForAgent")),
    );
    if (audience === "shared") {
      const behind = yield* peopleBehind(turn).pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatMembers.actingPeopleForAgent")),
      );
      if (behind === undefined) return null;
      const everyone = new Set([...behind.readers, ...behind.askers]);
      if (everyone.size === 0) return null;
      for (const pid of everyone) if (!behind.level.has(pid)) people.add(pid);
    }
  } else if (people.size === 0 && agent.hostPosted !== true) return null;
  const [ownerRow] = yield* sql<{ owner: string }>`SELECT owner_person_id AS owner
    FROM avalon_agents WHERE org_id = ${agent.orgId} AND agent_id = ${agent.agentId} LIMIT 1`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonChatMembers.actingPeopleForAgent")),
  );
  const agentOwner =
    ownerRow === undefined ? agent.ownerPersonId : AvalonPersonId.make(ownerRow.owner);
  if (people.size === 0 || !(yield* ownerLevel(agent.orgId, agentOwner))) {
    people.add(agentOwner);
  }
  return [...people];
});

/**
 * Role a person holds (or receives upon opening Discuss) in a task chat: keeps any existing
 * member row's role, otherwise the first owner-level person becomes the chat's owner and everyone
 * else is a member.
 */
export const taskChatRoleFor = Effect.fn("AvalonChatMembers.taskChatRoleFor")(function* (
  orgId: AvalonOrgId,
  members: ReadonlyArray<Pick<AvalonChatMember, "principal" | "role">>,
  personId: AvalonPersonId,
) {
  const existing = members.find(
    (m) => m.principal._tag === "person" && m.principal.personId === personId,
  );
  if (existing !== undefined) return existing.role;
  return !members.some((m) => m.role === "owner") && (yield* ownerLevel(orgId, personId))
    ? ("owner" as const)
    : ("member" as const);
});

// Record groups deliberately leave task_record_id null: no task pins, settlement or viewer floor.
export const RECORD_CHAT_PREFIX = "record:";
export const discussionRecordId = (teamId: string | null) =>
  teamId?.startsWith(RECORD_CHAT_PREFIX) ? teamId.slice(RECORD_CHAT_PREFIX.length) : null;

/** The record a chat is about, whichever way its row says so. */
export const chatRecordId = (teamId: string | null, taskRecordId: string | null) =>
  avalonInvoiceChatRecordId(teamId) ?? discussionRecordId(teamId) ?? taskRecordId;

/** Sight of a chat from its stored team and task; `actorCanSeeChat` reads them from its row. */
export const sightOf = Effect.fn("AvalonChatMembers.sightOf")(function* (
  identity: PersonIdentity | AgentIdentity,
  teamId: string | null,
  taskRecordId: string | null,
) {
  const recordId = chatRecordId(teamId, taskRecordId);
  if (teamId !== "team-room" && recordId === null) return true;
  const people =
    identity._tag === "person" ? [identity.personId] : yield* actingPeopleForAgent(identity);
  if (people === null || people.length === 0) return false;
  for (const person of people) {
    const sees =
      teamId === "team-room"
        ? yield* ownerLevel(identity.orgId, person)
        : (yield* openAmong(identity.orgId, person, [recordId!]).pipe(
            Effect.mapError(toPersistenceSqlError("AvalonChatMembers.recordSight")),
          )).has(recordId!);
    if (!sees) return false;
  }
  return true;
});

/**
 * Canonical sight check for any actor (person or agent) on a chat, always from the chat's stored
 * row so no caller can skip its rules. A membership row grants no sight of its own: people must
 * see a task chat's task now, and agents must act only for people who all see the task on this
 * turn.
 */
export const actorCanSeeChat = Effect.fn("AvalonChatMembers.actorCanSeeChat")(function* (
  identity: PersonIdentity | AgentIdentity,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [linked] = yield* sql<{
    teamId: string | null;
    taskRecordId: string | null;
  }>`SELECT team_id AS "teamId", task_record_id AS "taskRecordId"
    FROM avalon_chats WHERE org_id = ${identity.orgId} AND chat_id = ${chatId} LIMIT 1`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonChatMembers.actorCanSeeChat")),
  );
  return yield* sightOf(identity, linked?.teamId ?? null, linked?.taskRecordId ?? null);
});

/**
 * Returns the person's active membership row iff they can read this chat right now: unarchived
 * chat, person still on the team (`removed_at IS NULL`), active row (`left_at IS NULL`), and
 * the canonical sight check on the row's stored `team_id` and `task_record_id`.
 */
export const readableMemberForPerson = Effect.fn("AvalonChatMembers.readableMemberForPerson")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId, chatId: AvalonChatId) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{
      memberId: string;
      role: AvalonChatMember["role"];
      joinedAt: string;
      mutedUntil: string | null;
      teamId: string | null;
      taskRecordId: string | null;
    }>`SELECT m.member_id AS "memberId", m.role, m.joined_at AS "joinedAt",
        m.muted_until AS "mutedUntil", c.team_id AS "teamId", c.task_record_id AS "taskRecordId"
      FROM avalon_chats c
      JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
      JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        AND p.removed_at IS NULL
      WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.archived_at IS NULL
      ORDER BY m.member_id LIMIT 1`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.readableMemberForPerson")),
    );
    if (row === undefined) return Option.none<AvalonChatMember>();
    const canSee = yield* sightOf(
      { _tag: "person", orgId, personId },
      row.teamId,
      row.taskRecordId,
    );
    if (!canSee) return Option.none<AvalonChatMember>();
    return Option.some<AvalonChatMember>({
      orgId: AvalonOrgId.make(orgId),
      chatId: AvalonChatId.make(chatId),
      memberId: AvalonMemberId.make(row.memberId),
      principal: { _tag: "person", personId },
      role: row.role,
      joinedAt: row.joinedAt as AvalonChatMember["joinedAt"],
      leftAt: null,
      mutedUntil: row.mutedUntil as AvalonChatMember["mutedUntil"],
    });
  },
);

/** The single canonical rule for whether a person can read a chat right now. */
export const personCanReadChat = Effect.fn("AvalonChatMembers.personCanReadChat")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  chatId: AvalonChatId,
) {
  return Option.isSome(yield* readableMemberForPerson(orgId, personId, chatId));
});

/**
 * Batched sight for one person: drops chats about a record they can't open, and keeps the retired
 * Team Room owner-only.
 */
export const visibleChatsForPerson = Effect.fn("AvalonChatMembers.visibleChatsForPerson")(
  function* (identity: PersonIdentity, chatIds: ReadonlyArray<AvalonChatId>) {
    if (chatIds.length === 0) return new Set<AvalonChatId>();
    const sql = yield* SqlClient.SqlClient;
    const linked = yield* sql<{
      chatId: AvalonChatId;
      teamId: string | null;
      taskRecordId: string | null;
      member: number;
    }>`SELECT c.chat_id AS "chatId", c.team_id AS "teamId", c.task_record_id AS "taskRecordId",
      CASE WHEN c.team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"}
        OR c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"} THEN EXISTS (
        SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.person_id = ${identity.personId} AND m.left_at IS NULL
      ) ELSE 1 END AS member
    FROM avalon_chats c
    WHERE c.org_id = ${identity.orgId} AND c.chat_id IN ${sql.in([...new Set(chatIds)])}
      AND (task_record_id IS NOT NULL OR team_id = 'team-room' OR team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"}
        OR team_id GLOB ${RECORD_CHAT_PREFIX + "*"})`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.visibleChatsForPerson")),
    );
    const allowed = new Set(chatIds);
    if (linked.length === 0) return allowed;
    const records = yield* openAmong(
      identity.orgId,
      identity.personId,
      linked.flatMap((row) => chatRecordId(row.teamId, row.taskRecordId) ?? []),
    ).pipe(Effect.mapError(toPersistenceSqlError("AvalonChatMembers.recordSight")));
    const owner = yield* ownerLevel(identity.orgId, identity.personId);
    for (const row of linked) {
      const recordId = chatRecordId(row.teamId, row.taskRecordId);
      const open = recordId === null ? owner : records.has(recordId);
      if (!open || !row.member) allowed.delete(row.chatId);
    }
    return allowed;
  },
);

export const teammatesIn = Effect.fn("AvalonChatMembers.teammatesIn")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id`;
  const out: Array<AvalonPersonId> = [];
  for (const row of rows) {
    const person = AvalonPersonId.make(row.personId);
    if (!(yield* ownerLevel(orgId, person))) out.push(person);
  }
  return out;
});

/**
 * Drops `replyTo` references whose quoted target sits outside the viewer's canonical chat sight
 * or below their floor, while keeping the reply itself visible.
 */
export const repliesForViewer = Effect.fn("AvalonChatMembers.repliesForViewer")(function* (
  orgId: AvalonOrgId,
  viewer: { readonly personId: AvalonPersonId } | { readonly sharedTurn: boolean },
  messages: ReadonlyArray<AvalonMessage>,
) {
  if ("sharedTurn" in viewer && !viewer.sharedTurn) return messages;
  const targetIds = [
    ...new Set(messages.flatMap((message) => (message.replyTo === null ? [] : [message.replyTo]))),
  ];
  if (targetIds.length === 0) return messages;
  const sql = yield* SqlClient.SqlClient;
  const allowed = new Set<string>();
  if ("personId" in viewer) {
    const targets = yield* sql<{
      messageId: string;
      chatId: AvalonChatId;
      taskRecordId: string | null;
    }>`SELECT m.message_id AS "messageId", m.chat_id AS "chatId",
        c.task_record_id AS "taskRecordId"
      FROM avalon_messages m
      JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
      WHERE m.org_id = ${orgId} AND m.message_id IN ${sql.in(targetIds)}`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.repliesForViewer")),
    );
    const byChat = new Map<
      AvalonChatId,
      { taskRecordId: string | null; messageIds: Array<string> }
    >();
    for (const target of targets) {
      const entry = byChat.get(target.chatId) ?? {
        taskRecordId: target.taskRecordId,
        messageIds: [],
      };
      entry.messageIds.push(target.messageId);
      byChat.set(target.chatId, entry);
    }
    for (const [chatId, { taskRecordId, messageIds }] of byChat) {
      const member = yield* readableMemberForPerson(orgId, viewer.personId, chatId);
      let predicate;
      if (Option.isSome(member)) {
        predicate = readableBy(sql, orgId, member.value.memberId);
      } else if (
        taskRecordId !== null &&
        (yield* actorCanSeeChat({ _tag: "person", orgId, personId: viewer.personId }, chatId))
      ) {
        predicate = readableFrom(sql, orgId, taskViewerFloor(sql, orgId, chatId, viewer.personId));
      } else {
        continue;
      }
      const readable = yield* sql<{
        messageId: string;
      }>`SELECT avalon_messages.message_id AS "messageId"
        FROM avalon_messages
        WHERE avalon_messages.org_id = ${orgId} AND avalon_messages.chat_id = ${chatId}
          AND avalon_messages.message_id IN ${sql.in(messageIds)}
          AND ${predicate}`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatMembers.repliesForViewer")),
      );
      for (const row of readable) allowed.add(row.messageId);
    }
  } else {
    const readable = yield* sql<{
      messageId: string;
    }>`SELECT avalon_messages.message_id AS "messageId"
      FROM avalon_messages
      WHERE avalon_messages.org_id = ${orgId}
        AND avalon_messages.message_id IN ${sql.in(targetIds)}
        AND ${readableFrom(
          sql,
          sql`avalon_messages.org_id`,
          historyFloor(sql, sql`avalon_messages.org_id`, sql`avalon_messages.chat_id`),
          sql`0`,
        )}`.pipe(Effect.mapError(toPersistenceSqlError("AvalonChatMembers.repliesForViewer")));
    for (const row of readable) allowed.add(row.messageId);
  }
  return messages.map((message) =>
    message.replyTo !== null && !allowed.has(message.replyTo)
      ? { ...message, replyTo: null }
      : message,
  );
});
