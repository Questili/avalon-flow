import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Reach from "../lead/Reach.ts";
import {
  AVALON_INVOICE_CHAT_TEAM_PREFIX,
  avalonInvoiceChatRecordId,
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonChat,
  AvalonMemberId,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonWorkDiscussInput,
  AvalonWorkDiscussResult,
} from "@t3tools/contracts/avalonWork";
import { afterPersonLeft } from "../chat/groupOwner.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { AvalonGroups } from "../chat/AvalonGroups.ts";
import type { AgentIdentity, PersonIdentity } from "../chat/AvalonIdentity.ts";
import {
  actingPeopleForAgent,
  discussionRecordId,
  RECORD_CHAT_PREFIX,
  taskChatRoleFor,
} from "../chat/memberAccess.ts";
import {
  chatRefsFor,
  chatsShownTo,
  RECORD_CHAT_NAME,
  type StoredChat,
} from "../chat/recordChat.ts";
import { AvalonStop } from "../lead/AvalonStop.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "../lead/orgLeads.ts";
import { isOwnerLevelSql, ownerLevel } from "../people/AvalonAccess.ts";
import { AvalonPresence } from "../reply/AvalonPresence.ts";
import { shortHash } from "../shortHash.ts";
import {
  activePersonIn,
  canPersonSeeRecord,
  primaryHolder,
  recordParticipantIds,
  resolveRecordForViewer,
  systemWho,
  whoFor,
  type SpaceRecordRef,
  type ViewedRecord,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { migrateTaskCommentsForRecord } from "./taskCommentCarryOver.ts";

const isAvalonChatError = Schema.is(AvalonChatError);

const notFound = (key: string) =>
  new AvalonChatError({ reason: "not_found", message: `No such record: ${key}.` });

const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});

const workFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((err) => (isAvalonChatError(err) ? err : unavailable)));

const viewerOf = Effect.fn("AvalonRecordDiscuss.viewerOf")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const person = yield* activePersonIn(people, orgId).pipe(workFailure);
  return { person };
});

const recordChatIdFor = (orgId: AvalonOrgId, recordId: string) =>
  AvalonChatId.make(`task-chat-${shortHash(`${orgId}:${recordId}`, 24)}`);

const recordMemberIdFor = (orgId: AvalonOrgId, chatId: AvalonChatId, personId: AvalonPersonId) =>
  AvalonMemberId.make(`tcm-${shortHash(`${orgId}:${chatId}:p:${personId}`, 24)}`);

/** Active people who belong to a Space record (named in any person/people field or creator) and can open it. */
const recordPeopleIds = Effect.fn("AvalonRecordDiscuss.peopleIds")(function* (
  orgId: AvalonOrgId,
  rec: ViewedRecord,
  extra: ReadonlyArray<AvalonPersonId> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const candidates = new Set<string>(recordParticipantIds(rec.cKind, rec.row));
  const [maker] = yield* sql<{ madeBy: string }>`SELECT made_by AS "madeBy" FROM avalon_engine_ids
    WHERE org_id = ${orgId} AND id = ${rec.id} LIMIT 1`.pipe(workFailure);
  if (maker !== undefined) candidates.add(maker.madeBy);
  for (const personId of extra) candidates.add(personId);
  if (candidates.size === 0)
    return [] as ReadonlyArray<{
      readonly personId: AvalonPersonId;
      readonly displayName: string;
      readonly ownerLevel: boolean;
    }>;
  const active = yield* sql<{
    personId: string;
    displayName: string;
    ownerLevel: number;
  }>`SELECT person_id AS "personId", display_name AS "displayName",
      CASE WHEN ${sql.literal(isOwnerLevelSql("avalon_people"))} THEN 1 ELSE 0 END AS "ownerLevel"
    FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL
      AND person_id IN ${sql.in([...candidates])}
    ORDER BY display_name, person_id`.pipe(workFailure);
  const visible: Array<{
    readonly personId: AvalonPersonId;
    readonly displayName: string;
    readonly ownerLevel: boolean;
  }> = [];
  for (const person of active) {
    const pid = AvalonPersonId.make(person.personId);
    const sees =
      person.ownerLevel === 1 || (yield* canPersonSeeRecord(orgId, pid, rec.id).pipe(workFailure));
    if (sees) {
      visible.push({
        personId: pid,
        displayName: person.displayName,
        ownerLevel: person.ownerLevel === 1,
      });
    }
  }
  return visible;
});

const personAgentChat = Effect.fn("AvalonRecordDiscuss.personAgentChat")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  holder?: AvalonAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    chatId: string;
    agentId: string;
    domain: string | null;
  }>`SELECT c.chat_id AS "chatId", am.agent_id AS "agentId", l.domain
    FROM avalon_chats c
    JOIN avalon_chat_members pm ON pm.org_id = c.org_id AND pm.chat_id = c.chat_id
      AND pm.principal_kind = 'person' AND pm.person_id = ${personId} AND pm.left_at IS NULL
    JOIN avalon_chat_members am ON am.org_id = c.org_id AND am.chat_id = c.chat_id
      AND am.principal_kind = 'agent' AND am.left_at IS NULL
    JOIN avalon_agents a ON a.org_id = am.org_id AND a.agent_id = am.agent_id
      AND a.retired_at IS NULL
    LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
      ${holder === undefined ? sql`` : sql`AND am.agent_id = ${holder}`}
    ORDER BY CASE WHEN l.domain = ${CHIEF_OF_STAFF_DOMAIN} THEN 0 ELSE 1 END,
      c.last_message_at DESC, c.created_at ASC
    LIMIT 1`.pipe(workFailure);
  const first = rows[0];
  return {
    agentChatId: first === undefined ? null : AvalonChatId.make(first.chatId),
    agentId: first === undefined ? (holder ?? null) : AvalonAgentId.make(first.agentId),
  };
});

/**
 * Someone on the record reads its chat from the record chat's floor (`taskViewerFloor`), not from
 * when they were added: owner level from 0, anyone else from `shared_from_seq`.
 */
export const syncTaskChatHistoryFloor = Effect.fn("AvalonTaskDiscuss.syncHistoryFloor")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly memberId: AvalonMemberId;
    readonly personId: AvalonPersonId;
  },
) {
  const isOwner = yield* ownerLevel(input.orgId, input.personId).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  yield* sql`UPDATE avalon_chat_members SET joined_seq = ${
    isOwner
      ? sql`0`
      : sql`COALESCE((SELECT shared_from_seq FROM avalon_chats
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}), 1)`
  } WHERE org_id = ${input.orgId} AND member_id = ${input.memberId}`;
});

const ensureRecordChatMember = Effect.fn("AvalonRecordDiscuss.ensureMember")(function* (
  repo: AvalonChatRepository["Service"],
  chat: AvalonChat,
  personId: AvalonPersonId,
  joinedAt: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const members = yield* repo.listMembers(chat);
  const existing = members.find(
    (m) => m.principal._tag === "person" && m.principal.personId === personId,
  );
  if (existing !== undefined && existing.leftAt === null) {
    yield* syncTaskChatHistoryFloor(sql, {
      orgId: chat.orgId,
      chatId: chat.chatId,
      memberId: existing.memberId,
      personId,
    });
    return undefined;
  }
  const role = yield* taskChatRoleFor(chat.orgId, members, personId);
  const member = yield* repo.addMember({
    orgId: chat.orgId,
    chatId: chat.chatId,
    memberId: existing?.memberId ?? recordMemberIdFor(chat.orgId, chat.chatId, personId),
    principal: { _tag: "person", personId },
    role,
    joinedAt,
    leftAt: null,
    mutedUntil: existing?.mutedUntil ?? null,
    preserveHistory: true,
  });
  yield* syncTaskChatHistoryFloor(sql, {
    orgId: chat.orgId,
    chatId: chat.chatId,
    memberId: member.memberId,
    personId,
  });
  return member;
});

const ensureRecordChatAgent = Effect.fn("AvalonRecordDiscuss.ensureAgent")(function* (
  repo: AvalonChatRepository["Service"],
  hub: AvalonChatHub["Service"],
  chat: AvalonChat,
  agentId: AvalonAgentId,
  nowIso: string,
) {
  const { orgId } = chat;
  const sql = yield* SqlClient.SqlClient;
  const currentMembers = yield* repo.listMembers(chat);
  const earlier = currentMembers.find(
    (m) => m.principal._tag === "agent" && m.principal.agentId === agentId,
  );
  if (earlier?.leftAt === null) return false;
  const member = yield* repo.addMember({
    orgId,
    chatId: chat.chatId,
    memberId:
      earlier?.memberId ??
      AvalonMemberId.make(`tcm-${shortHash(`${orgId}:${chat.chatId}:a:${agentId}`, 24)}`),
    principal: { _tag: "agent", agentId },
    role: "member",
    joinedAt: nowIso,
    leftAt: null,
    mutedUntil: null,
    preserveHistory: true,
  });
  yield* sql.afterCommit(
    hub.publish({ type: "member.updated", orgId, chatId: chat.chatId, member }),
  );
  return true;
});

const ensureRecordAgents = Effect.fn("AvalonRecordDiscuss.ensureAgents")(function* (
  repo: AvalonChatRepository["Service"],
  hub: AvalonChatHub["Service"],
  chat: AvalonChat,
  rec: ViewedRecord,
  nowIso: string,
  opening: boolean,
) {
  const candidates = recordParticipantIds(rec.cKind, rec.row);
  if (candidates.length === 0) return;
  const holder = primaryHolder(rec.cKind, rec.row);
  const sql = yield* SqlClient.SqlClient;
  const { orgId, chatId } = chat;
  const agents = yield* sql<{
    agentId: AvalonAgentId;
  }>`SELECT a.agent_id AS "agentId" FROM avalon_agents a
    WHERE a.org_id = ${orgId} AND a.retired_at IS NULL AND a.role = 'lead'
      AND a.agent_id IN ${sql.in(candidates)}
      AND NOT EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = a.org_id
        AND m.chat_id = ${chatId} AND m.left_at IS NULL AND m.principal_kind = 'person'
        AND ${sql.literal(Reach.restrictedSql("a.org_id", "a.agent_id", "m.person_id"))})
    ORDER BY a.agent_id`;
  for (const { agentId } of agents) {
    const joined = yield* ensureRecordChatAgent(repo, hub, chat, agentId, nowIso);
    if (holder === agentId && (opening || joined)) {
      yield* repo.updateChat({ orgId, chatId, leadAgentId: agentId, defaultAnswerer: true });
    }
  }
});

/**
 * Adds someone to a Space record's editable `people` field (if any) when they are added to its
 * discussion chat. Refuses if the record remains hidden from them after the edit.
 */
export const putOnTask = Effect.fn("AvalonTaskDiscuss.putOnTask")(function* <
  T extends SpaceRecordRef | string | { readonly recordId: string },
>(people: ReadonlyArray<PersonIdentity>, orgId: AvalonOrgId, target: T, personId: AvalonPersonId) {
  const viewer = yield* viewerOf(people, orgId);
  const store = yield* spaceStore().pipe(workFailure);
  const who = yield* whoFor(orgId, viewer.person.personId).pipe(workFailure);
  const targetRef: SpaceRecordRef | string | { readonly recordId: string } = target;
  const refInput: SpaceRecordRef | string =
    typeof targetRef === "string"
      ? targetRef
      : "recordId" in targetRef
        ? targetRef.recordId
        : targetRef;
  const rec = yield* resolveRecordForViewer(orgId, who, refInput).pipe(workFailure);
  if (rec === undefined) {
    return yield* notFound(typeof refInput === "string" ? refInput : refInput.id);
  }
  const peopleField = Object.values(rec.cKind.fields).find(
    (field) => !field.d.auto && field.ty.t === "people",
  );
  const current =
    peopleField === undefined
      ? []
      : Array.isArray(rec.row.cells[peopleField.name])
        ? (rec.row.cells[peopleField.name] as ReadonlyArray<string>)
        : [];
  const alreadyOn = primaryHolder(rec.cKind, rec.row) === personId || current.includes(personId);
  if (peopleField !== undefined && !alreadyOn) {
    yield* store
      .act(orgId, who, {
        requestId: `put-on:${rec.id}:${personId}:${rec.row.rev}`,
        via: "chat",
        commands: [
          {
            do: "edit",
            id: rec.id,
            rev: rec.row.rev,
            with: { [peopleField.name]: [...new Set([...current, personId])] },
          },
        ],
      })
      .pipe(workFailure);
  }
  const canSee = yield* canPersonSeeRecord(orgId, personId, rec.id).pipe(workFailure);
  if (!canSee) {
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "They can't open this record, so they can't join its chat.",
    });
  }
  return target;
});

/** Opens or resumes the chat about any Space record (`{ space, kind, id }` or record id). */
export const discussSpaceRecord = Effect.fn("AvalonRecordDiscuss.discuss")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: {
    readonly orgId: AvalonOrgId;
    readonly record: SpaceRecordRef | string;
    readonly withPersonId?: AvalonPersonId | undefined;
    readonly direct?: { readonly personId?: AvalonPersonId | undefined } | undefined;
  },
  withPerson?: AvalonGroups["Service"]["withPerson"],
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { orgId } = input;
  const me = viewer.person.personId;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  const who = yield* whoFor(orgId, me).pipe(workFailure);
  const keyLabel = typeof input.record === "string" ? input.record : input.record.id;

  const rec = yield* resolveRecordForViewer(orgId, who, input.record).pipe(workFailure);
  if (rec === undefined) return yield* notFound(keyLabel);

  const withPersonId = input.direct?.personId ?? input.withPersonId;
  if (withPersonId !== undefined) {
    if (withPersonId === me)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "Pick a teammate other than yourself to discuss this record with.",
      });
    const [target] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
      FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${withPersonId} AND removed_at IS NULL
      LIMIT 1`.pipe(workFailure);
    if (target === undefined)
      return yield* new AvalonChatError({
        reason: "not_found",
        message: "That teammate isn't on the team any more.",
      });
    if (!(yield* canPersonSeeRecord(orgId, withPersonId, rec.id).pipe(workFailure))) {
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "They can't open this record. Pick someone who can.",
      });
    }
  }

  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const extraPeople = withPersonId === undefined ? [me] : [me, withPersonId];

  const existing = yield* repo
    .getChatByTask({ orgId, taskRecordId: rec.id })
    .pipe(Effect.mapError(() => unavailable));

  if (input.direct?.personId !== undefined && Option.isSome(existing))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "This record now has a discussion. Reopen it to see the chat.",
    });

  if (Option.isSome(existing)) {
    const wasArchived = existing.value.archivedAt !== null;
    const reopenMembers = wasArchived ? yield* recordPeopleIds(orgId, rec, extraPeople) : [];
    const joined: Array<Effect.Success<ReturnType<typeof ensureRecordChatMember>>> = [];
    const current = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const chat = existing.value;
          if (wasArchived) {
            yield* sql`UPDATE avalon_chats SET archived_at = NULL
              WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
            for (const person of reopenMembers) {
              const added = yield* ensureRecordChatMember(repo, chat, person.personId, nowIso);
              if (added !== undefined) joined.push(added);
            }
          } else {
            for (const pid of extraPeople) {
              const added = yield* ensureRecordChatMember(repo, chat, pid, nowIso);
              if (added !== undefined) joined.push(added);
            }
          }
          yield* ensureRecordAgents(repo, hub, chat, rec, nowIso, wasArchived);
          const latest = yield* repo.getChat({ orgId, chatId: chat.chatId });
          return Option.getOrElse(latest, () => chat);
        }),
      )
      .pipe(Effect.mapError((err) => (err._tag === "AvalonChatError" ? err : unavailable)));
    if (wasArchived) {
      yield* hub.publish({ type: "chat.created", orgId, chat: current });
    }
    for (const member of joined) {
      if (member !== undefined) {
        yield* hub.publish({
          type: "member.updated",
          orgId,
          chatId: current.chatId,
          member,
        });
      }
    }
    const [chat] = yield* chatsShownTo(orgId, me, [current]).pipe(workFailure);
    return { _tag: "chat" as const, chat: chat!, created: false } satisfies AvalonWorkDiscussResult;
  }

  const members = yield* recordPeopleIds(orgId, rec, extraPeople);
  const other = members.find((member) => member.personId !== me);
  const pair = input.direct !== undefined && members.length === 2 && other !== undefined;
  if (input.direct?.personId !== undefined && (!pair || other?.personId !== input.direct.personId))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "The people on this record changed. Reopen it to see them.",
    });
  if (members.length <= 1 || pair) {
    const task = (yield* chatRefsFor(orgId, me, [rec.id]).pipe(workFailure)).get(rec.id);
    if (task === undefined) return yield* notFound(keyLabel);
    if (pair) {
      if (withPerson === undefined) return yield* unavailable;
      const chat = yield* withPerson(people, { orgId, personId: other.personId }).pipe(workFailure);
      return {
        _tag: "direct" as const,
        chatId: chat.chatId,
        task,
      } satisfies AvalonWorkDiscussResult;
    }
    const holderId = primaryHolder(rec.cKind, rec.row);
    const holderAgent =
      holderId === null
        ? undefined
        : (yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_agents
            WHERE org_id = ${orgId} AND agent_id = ${holderId} AND retired_at IS NULL LIMIT 1`.pipe(
            workFailure,
          ))[0]?.agentId;
    const holder = holderAgent === undefined ? undefined : AvalonAgentId.make(holderAgent);
    const agent = yield* personAgentChat(orgId, me, holder);
    if (
      holder !== undefined &&
      agent.agentChatId === null &&
      (yield* Reach.reaches(orgId, Reach.person(me), Reach.agent(holder)).pipe(workFailure))
    ) {
      const chats = yield* AvalonChatService;
      const direct = yield* chats
        .createDirect(viewer.person, { orgId, agentId: holder })
        .pipe(workFailure);
      agent.agentChatId = direct.chatId;
    }
    return {
      _tag: "solo" as const,
      agentChatId: agent.agentChatId,
      agentId: agent.agentId,
      task,
    } satisfies AvalonWorkDiscussResult;
  }

  const candidateChatId = recordChatIdFor(orgId, rec.id);
  const result = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* repo.getChatByTask({ orgId, taskRecordId: rec.id });
        const chat = Option.isSome(before)
          ? before.value
          : yield* repo.createChat({
              orgId,
              chatId: candidateChatId,
              kind: "team_group",
              title: RECORD_CHAT_NAME,
              teamId: null,
              directKey: null,
              lastMessageAt: null,
              createdAt: nowIso,
              archivedAt: null,
              leadAgentId: null,
              defaultAnswerer: false,
              taskRecordId: rec.id,
            });
        const created = Option.isNone(before);
        const addedMembers: Array<
          NonNullable<Effect.Success<ReturnType<typeof ensureRecordChatMember>>>
        > = [];
        for (const person of members) {
          const added = yield* ensureRecordChatMember(repo, chat, person.personId, nowIso);
          if (added !== undefined) addedMembers.push(added);
        }
        yield* ensureRecordAgents(repo, hub, chat, rec, nowIso, created);
        yield* sql`UPDATE avalon_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
            shared_from_seq = COALESCE(shared_from_seq, 1)
          WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
        if (created) {
          yield* migrateTaskCommentsForRecord(orgId, rec.id, chat.chatId);
        }
        const hydrated = Option.getOrElse(
          yield* repo.getChat({ orgId, chatId: chat.chatId }),
          () => chat,
        );
        return { chat: hydrated, created, addedMembers };
      }),
    )
    .pipe(Effect.mapError((err) => (err._tag === "AvalonChatError" ? err : unavailable)));

  if (result.created) {
    yield* hub.publish({ type: "chat.created", orgId, chat: result.chat });
  } else {
    for (const member of result.addedMembers) {
      yield* hub.publish({
        type: "member.updated",
        orgId,
        chatId: result.chat.chatId,
        member,
      });
    }
  }
  const [shown] = yield* chatsShownTo(orgId, me, [result.chat]).pipe(workFailure);
  return {
    _tag: "chat" as const,
    chat: shown!,
    created: result.created,
  } satisfies AvalonWorkDiscussResult;
});

export const discuss = Effect.fn("AvalonTaskDiscuss.discuss")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkDiscussInput,
  withPerson?: AvalonGroups["Service"]["withPerson"],
) {
  return yield* discussSpaceRecord(
    people,
    {
      orgId: input.orgId,
      record: input.key,
      ...(input.withPersonId === undefined ? {} : { withPersonId: input.withPersonId }),
      ...(input.direct === undefined ? {} : { direct: input.direct }),
    },
    withPerson,
  );
});

/**
 * Resolves a Space record's discussion chat for a company agent (`avalon_chat_read` / `avalon_chat_post`).
 * Checks that every person the agent's turn acts for can open the record.
 */
export const planTaskChatForAgent = Effect.fn("AvalonTaskDiscuss.planForAgent")(function* (
  agent: AgentIdentity,
  key: string | SpaceRecordRef,
  mode: "read" | "post",
  options?: { readonly actingFor?: ReadonlyArray<AvalonPersonId> },
) {
  const { orgId } = agent;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  const keyLabel = typeof key === "string" ? key : key.id;

  const rec = yield* resolveRecordForViewer(orgId, systemWho(), key).pipe(workFailure);
  if (rec === undefined) return yield* notFound(keyLabel);

  const actingPeople = yield* actingPeopleForAgent(agent, options?.actingFor).pipe(
    Effect.mapError(() => unavailable),
  );
  if (actingPeople === null || actingPeople.length === 0) return yield* notFound(keyLabel);
  for (const pid of actingPeople) {
    if (!(yield* canPersonSeeRecord(orgId, pid, rec.id).pipe(workFailure))) {
      return yield* notFound(keyLabel);
    }
  }

  const existing = yield* repo
    .getChatByTask({ orgId, taskRecordId: rec.id })
    .pipe(Effect.mapError(() => unavailable));
  const active = Option.isSome(existing) && existing.value.archivedAt === null;

  if (mode === "read") {
    if (active) return { chatId: existing.value.chatId, open: Effect.void };
    if ((yield* recordPeopleIds(orgId, rec)).length <= 1) return yield* notFound(keyLabel);
    return null;
  }

  if (!active && (yield* recordPeopleIds(orgId, rec)).length <= 1) return yield* notFound(keyLabel);
  const chatId = Option.isSome(existing) ? existing.value.chatId : recordChatIdFor(orgId, rec.id);

  const open = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const before = yield* repo.getChatByTask({ orgId, taskRecordId: rec.id });
    let chat: StoredChat;
    if (Option.isSome(before) && before.value.archivedAt === null) {
      chat = before.value;
    } else if (Option.isSome(before)) {
      const reopenMembers = yield* recordPeopleIds(orgId, rec);
      yield* sql`UPDATE avalon_chats SET archived_at = NULL
        WHERE org_id = ${orgId} AND chat_id = ${before.value.chatId}`;
      for (const person of reopenMembers) {
        yield* ensureRecordChatMember(repo, before.value, person.personId, nowIso);
      }
      yield* ensureRecordAgents(repo, hub, before.value, rec, nowIso, true);
      chat = Option.getOrElse(
        yield* repo.getChat({ orgId, chatId: before.value.chatId }),
        () => before.value,
      );
      yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
    } else {
      const members = yield* recordPeopleIds(orgId, rec);
      if (members.length <= 1) return yield* notFound(keyLabel);
      const target = yield* repo.createChat({
        orgId,
        chatId,
        kind: "team_group",
        title: RECORD_CHAT_NAME,
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: nowIso,
        archivedAt: null,
        leadAgentId: null,
        defaultAnswerer: false,
        taskRecordId: rec.id,
      });
      for (const person of members) {
        yield* ensureRecordChatMember(repo, target, person.personId, nowIso);
      }
      yield* sql`UPDATE avalon_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
          shared_from_seq = COALESCE(shared_from_seq, 1)
        WHERE org_id = ${orgId} AND chat_id = ${target.chatId}`;
      yield* ensureRecordAgents(repo, hub, target, rec, nowIso, true);
      yield* migrateTaskCommentsForRecord(orgId, rec.id, target.chatId);
      chat = Option.getOrElse(yield* repo.getChat({ orgId, chatId: target.chatId }), () => target);
      yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
    }
    yield* ensureRecordChatAgent(repo, hub, chat, agent.agentId, nowIso);
  }).pipe(Effect.mapError((err) => (isAvalonChatError(err) ? err : unavailable)));
  return { chatId, open };
});

/**
 * Removes people from any record-linked chat whose Space record they can no longer open.
 */
export const pruneTaskChatsForLostAccess = Effect.fn("AvalonTaskDiscuss.pruneLostAccess")(
  function* (
    orgId: AvalonOrgId,
    personIds?: ReadonlyArray<AvalonPersonId>,
    scoped?: "all" | { readonly recordId: string },
  ) {
    const repoOpt = yield* Effect.serviceOption(AvalonChatRepository);
    const hubOpt = yield* Effect.serviceOption(AvalonChatHub);
    if (Option.isNone(repoOpt) || Option.isNone(hubOpt)) return;
    if (personIds !== undefined && personIds.length === 0) return;
    const repo = repoOpt.value;
    const hub = hubOpt.value;
    const sql = yield* SqlClient.SqlClient;

    const memberships = yield* sql<{
      chatId: string;
      memberId: string;
      personId: string;
      taskRecordId: string | null;
      teamId: string | null;
      removedAt: unknown;
      ownerLevel: number;
    }>`SELECT m.chat_id AS "chatId", m.member_id AS "memberId",
        COALESCE(m.person_id, a.owner_person_id) AS "personId",
        c.team_id AS "teamId", c.task_record_id AS "taskRecordId", p.removed_at AS "removedAt",
        CASE WHEN ${sql.literal(isOwnerLevelSql("p"))} THEN 1 ELSE 0 END AS "ownerLevel"
      FROM avalon_chat_members m
      JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
      LEFT JOIN avalon_agents a ON m.principal_kind = 'agent'
        AND a.org_id = m.org_id AND a.agent_id = m.agent_id
      JOIN avalon_people p ON p.org_id = m.org_id
        AND p.person_id = COALESCE(m.person_id, a.owner_person_id)
      WHERE m.org_id = ${orgId} AND m.left_at IS NULL
        AND ${
          scoped === undefined
            ? sql`(c.task_record_id IS NOT NULL OR c.team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"} OR c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"})`
            : scoped === "all"
              ? sql`(c.team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"} OR c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"})`
              : sql`(c.task_record_id = ${scoped.recordId} OR c.team_id = ${AVALON_INVOICE_CHAT_TEAM_PREFIX + scoped.recordId} OR c.team_id = ${RECORD_CHAT_PREFIX + scoped.recordId})`
        }
        ${
          personIds === undefined
            ? sql``
            : sql`AND COALESCE(m.person_id, a.owner_person_id) IN ${sql.in(personIds)}`
        }`;

    if (memberships.length === 0) return;
    const groupChats = new Set<AvalonChatId>();
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    for (const row of memberships) {
      const pid = AvalonPersonId.make(row.personId);
      const recordId =
        row.taskRecordId ?? discussionRecordId(row.teamId) ?? avalonInvoiceChatRecordId(row.teamId);
      const lostAccess =
        row.removedAt !== null ||
        (recordId !== null &&
          row.ownerLevel !== 1 &&
          !(yield* canPersonSeeRecord(orgId, pid, recordId)));
      if (!lostAccess) continue;
      const chatId = AvalonChatId.make(row.chatId);
      const memberId = AvalonMemberId.make(row.memberId);
      const items = yield* repo.leaveChat({ orgId, chatId, memberId, leftAt: nowIso });
      for (const item of items) {
        yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId, item }));
      }
      const removed = yield* repo.getMember({ orgId, memberId });
      if (row.teamId !== null) groupChats.add(chatId);
      if (Option.isSome(removed)) {
        yield* sql.afterCommit(
          hub.publish({ type: "member.removed", orgId, member: removed.value }),
        );
      }
    }
    for (const chatId of groupChats) {
      yield* afterPersonLeft(orgId, chatId, nowIso, {
        stop: yield* Effect.serviceOption(AvalonStop),
        presence: yield* Effect.serviceOption(AvalonPresence),
      }).pipe(
        Effect.provideService(AvalonChatRepository, repo),
        Effect.provideService(AvalonChatHub, hub),
      );
    }
  },
  (effect) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect)),
  workFailure,
);
