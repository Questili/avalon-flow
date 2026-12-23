import {
  AVALON_INVOICE_CHAT_TEAM_PREFIX,
  avalonInvoiceChatRecordId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMember,
  type AvalonMessage,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { effectiveAudience, peopleBehind } from "../lead/Audience.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { TEAM_LIST_RESERVED } from "../work/lists.ts";
import { canHearRecord, personSeesRecord } from "../work/recordSight.ts";
import {
  invoiceReaders,
  AVALON_OWNER_LEVEL,
  placesOf,
  teamListOf,
  personSees,
  teamVisible,
  viewerOfPeople,
} from "../work/teamView.ts";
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

/** Quoted fields cannot be redacted. Require the whole record, not just a projected row. */
export const visibleRecordDiscussions = Effect.fn("AvalonChatMembers.visibleRecordDiscussions")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId, ids: ReadonlyArray<string>) {
    const seen = new Set<string>();
    if (!ids.length) return seen;
    const sql = yield* SqlClient.SqlClient;
    const owner = yield* ownerLevel(orgId, personId);
    const rows = yield* sql<{ recordId: string; registerId: string; createdAt: number }>`SELECT
      r.record_id AS "recordId", r.register_id AS "registerId", r.created_at AS "createdAt"
    FROM avalon_records r JOIN avalon_people reader ON reader.org_id = r.org_id
      AND reader.person_id = ${personId} AND reader.removed_at IS NULL
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in([...new Set(ids)])}
      ${owner ? sql`` : sql`AND r.sensitive = 0 AND ${teamListOf(sql, "open")} AND ${personSees(sql, personId)}`}`;
    if (!rows.length) return seen;
    const [{ registerOpen, registerPolicy }, { contactField, listDef, sensitiveKeys }] =
      yield* Effect.promise(() =>
        Promise.all([import("../spaces/registerPolicy.ts"), import("../work/registers.ts")]),
      );
    const viewer = owner ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]);
    const places = owner ? undefined : yield* placesOf(orgId, personId);
    for (const [id, entries] of Map.groupBy(rows, (row) => row.registerId)) {
      if (TEAM_LIST_RESERVED.includes(id)) continue;
      const def = yield* listDef(orgId, id);
      if (
        !def?.discussion ||
        def.archivedAt !== null ||
        !(yield* registerOpen(orgId, viewer, registerPolicy(id, def)))
      )
        continue;
      if (
        places &&
        ((!places.money && sensitiveKeys(def).length > 0) ||
          (!places.clients && def.fields.some((field) => contactField(def, field))) ||
          (def.visibility && def.fields.some((field) => field.sensitive)))
      )
        continue;
      for (const row of entries) {
        if (owner || (def.teamSince != null && row.createdAt >= def.teamSince))
          seen.add(row.recordId);
      }
    }
    return seen;
  },
  Effect.mapError(toPersistenceSqlError("AvalonChatMembers.recordSight")),
);

/** Sight of a chat from its stored team and task; `actorCanSeeChat` reads them from its row. */
export const sightOf = Effect.fn("AvalonChatMembers.sightOf")(function* (
  identity: PersonIdentity | AgentIdentity,
  teamId: string | null,
  taskRecordId: string | null,
) {
  const invoiceId = avalonInvoiceChatRecordId(teamId);
  const recordId = discussionRecordId(teamId);
  if (teamId === "team-room" || invoiceId !== null || recordId !== null) {
    const people =
      identity._tag === "person" ? [identity.personId] : yield* actingPeopleForAgent(identity);
    if (people === null || people.length === 0) return false;
    for (const person of people) {
      if (recordId !== null) {
        if (!(yield* visibleRecordDiscussions(identity.orgId, person, [recordId])).has(recordId))
          return false;
        continue;
      }
      if (invoiceId === null) {
        if (!(yield* ownerLevel(identity.orgId, person))) return false;
        continue;
      }
      const readers = yield* invoiceReaders(identity.orgId, [invoiceId], person).pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatMembers.invoiceSight")),
      );
      if (readers.length === 0) return false;
    }
    return true;
  }
  if (taskRecordId === null) return true;

  if (identity._tag === "person") {
    if (yield* ownerLevel(identity.orgId, identity.personId)) return true;
    return yield* personSeesRecord(identity.orgId, identity.personId, taskRecordId).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.actorCanSeeChat")),
    );
  }

  const actingPeople = yield* actingPeopleForAgent(identity);
  if (actingPeople === null || actingPeople.length === 0) return false;
  for (const pid of actingPeople) {
    const sees = yield* canHearRecord(identity.orgId, pid, taskRecordId).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.actorCanSeeChat")),
    );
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

export const visibleInvoiceIds = Effect.fn("AvalonChatMembers.visibleInvoiceIds")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  chats: ReadonlyArray<{ readonly teamId: string | null }>,
) {
  const ids = new Set<string>();
  for (const chat of chats) {
    const id = avalonInvoiceChatRecordId(chat.teamId);
    if (id !== null) ids.add(id);
  }
  const readers = yield* invoiceReaders(orgId, [...ids], personId).pipe(
    Effect.mapError(toPersistenceSqlError("AvalonChatMembers.visibleInvoiceIds")),
  );
  return new Set(readers.map((entry) => entry.recordId));
});

/** Batched task-record visibility for one person: returns the subset of `recordIds` they see. */
export const personVisibleTaskRecords = Effect.fn("AvalonChatMembers.personVisibleTaskRecords")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId, recordIds: ReadonlyArray<string>) {
    if (recordIds.length === 0) return new Set<string>();
    if (yield* ownerLevel(orgId, personId)) return new Set(recordIds);
    return yield* teamVisible(orgId, personId, recordIds).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonChatMembers.personVisibleTaskRecords")),
    );
  },
);

/**
 * Batched sight for one person: drops task chats whose task they don't see and invoice chats
 * they can't read, and keeps the retired Team Room owner-only.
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
    const invoices = yield* visibleInvoiceIds(identity.orgId, identity.personId, linked);
    const records = yield* visibleRecordDiscussions(
      identity.orgId,
      identity.personId,
      linked.flatMap((row) => discussionRecordId(row.teamId) ?? []),
    );
    for (const row of linked) {
      const recordId = discussionRecordId(row.teamId);
      if (recordId !== null && (!row.member || !records.has(recordId))) allowed.delete(row.chatId);
      const invoiceId = avalonInvoiceChatRecordId(row.teamId);
      if (invoiceId !== null && (!row.member || !invoices.has(invoiceId)))
        allowed.delete(row.chatId);
    }
    if (yield* ownerLevel(identity.orgId, identity.personId)) return allowed;
    const tasks = linked.flatMap((row) => (row.taskRecordId === null ? [] : [row.taskRecordId]));
    const seen = yield* personVisibleTaskRecords(identity.orgId, identity.personId, tasks);
    for (const row of linked) {
      if (row.teamId === "team-room" || (row.taskRecordId !== null && !seen.has(row.taskRecordId)))
        allowed.delete(row.chatId);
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
