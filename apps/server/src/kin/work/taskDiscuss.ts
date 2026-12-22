import {
  KIN_CODING_AGENT_UNNAMED,
  KIN_INVOICE_CHAT_TEAM_PREFIX,
  kinInvoiceChatRecordId,
  KIN_TASK_DISCUSSION_DETAIL_PREVIEW_MAX,
  KIN_TASK_DISCUSSION_PREVIEW_MAX,
  KinAgentId,
  KinChatError,
  KinChatId,
  type KinChat,
  type KinChatTaskRef,
  KinMemberId,
  type KinOrgId,
  KinPersonId,
  type KinTaskDiscussion,
  type KinTaskDiscussionMember,
  type KinWakeupId,
  type KinWorkActor,
  type KinWorkDiscussInput,
  type KinWorkDiscussResult,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { afterPersonLeft } from "../chat/groupOwner.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import type { KinGroups } from "../chat/KinGroups.ts";
import type { AgentIdentity, PersonIdentity } from "../chat/KinIdentity.ts";
import { isKeySent } from "../chat/keySent.ts";
import {
  actingPeopleForAgent,
  discussionRecordId,
  RECORD_CHAT_PREFIX,
  taskChatRoleFor,
} from "../chat/memberAccess.ts";
import { readableFrom, taskViewerFloor, visibleToPeople } from "../chat/sharing.ts";
import { KinStop } from "../lead/KinStop.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "../lead/orgLeads.ts";
import * as Reach from "../lead/Reach.ts";
import { isOwnerLevelSql, ownerLevel } from "../people/KinAccess.ts";
import { KinPresence } from "../reply/KinPresence.ts";
import { shortHash } from "../shortHash.ts";
import {
  activePersonIn,
  canPersonSeeRecord,
  isRowDone,
  primaryHolder,
  recordParticipantIds,
  recordTitle,
  resolveRecordForViewer,
  systemWho,
  whoFor,
  type SpaceRecordRef,
  type ViewedRecord,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { timeIn } from "./money.ts";
import { ownerZone } from "./recordRows.ts";
import { migrateTaskCommentsForRecord } from "./taskCommentCarryOver.ts";

const isKinChatError = Schema.is(KinChatError);
const notFound = (key: string) =>
  new KinChatError({ reason: "not_found", message: `No such record: ${key}.` });
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});
const workFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((err) => (isKinChatError(err) ? err : unavailable)));
const viewerOf = Effect.fn("KinRecordDiscuss.viewerOf")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const person = yield* activePersonIn(people, orgId).pipe(workFailure);
  return { person };
});

const recordChatIdFor = (orgId: KinOrgId, recordId: string) =>
  KinChatId.make(`task-chat-${shortHash(`${orgId}:${recordId}`, 24)}`);

const recordMemberIdFor = (orgId: KinOrgId, chatId: KinChatId, personId: KinPersonId) =>
  KinMemberId.make(`tcm-${shortHash(`${orgId}:${chatId}:p:${personId}`, 24)}`);

const chatTitleOf = (rec: ViewedRecord) => recordTitle(rec.cKind, rec.row).slice(0, 120) || rec.id;

/** Builds the chat banner ref from any live Space record without knowing any kind name. */
const chatRefOf = Effect.fn("KinRecordDiscuss.chatRef")(function* (
  orgId: KinOrgId,
  rec: ViewedRecord,
  nowMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const done = isRowDone(rec.cKind, rec.row);
  const stage = rec.row.stage;
  const state: KinChatTaskRef["state"] = done
    ? "done"
    : stage === "doing" || stage === "waiting" || stage === "dropped"
      ? stage
      : "open";
  const waitBy = rec.cKind.waits[0]?.by;
  const byValue = waitBy === undefined ? undefined : rec.row.cells[waitBy];
  const dueText = typeof byValue === "string" && byValue.trim() !== "" ? byValue.trim() : null;
  const dueAllDay = dueText !== null && dueText.length <= 10;
  const zone = yield* ownerZone(orgId);
  const dueIso =
    dueText === null
      ? null
      : dueAllDay
        ? `${dueText}T00:00:00.000Z`
        : Option.match(DateTime.makeZoned(dueText, { timeZone: zone, adjustForTimeZone: true }), {
            onNone: () => null,
            onSome: DateTime.formatIso,
          });
  // Its own clock's words compare as text: due today is not late, nor is due later this hour.
  const late = !done && dueText !== null && dueText < timeIn(nowMs, zone).slice(0, dueText.length);
  const holderId = primaryHolder(rec.cKind, rec.row);
  let holder: KinChatTaskRef["holder"];
  let holderName: string | undefined;
  if (holderId !== null) {
    const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
      WHERE org_id = ${orgId} AND person_id = ${holderId} LIMIT 1`.pipe(workFailure);
    if (person !== undefined) {
      holder = { _tag: "person", personId: KinPersonId.make(holderId) };
      holderName = person.name;
    } else {
      const [agent] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_agents
        WHERE org_id = ${orgId} AND agent_id = ${holderId} LIMIT 1`.pipe(workFailure);
      if (agent !== undefined) {
        holder = { _tag: "agent", agentId: KinAgentId.make(holderId) };
        holderName = agent.name;
      }
    }
  }
  return {
    key: rec.id as KinChatTaskRef["key"],
    title: recordTitle(rec.cKind, rec.row),
    state,
    dueAt: dueIso,
    dueAllDay,
    late,
    closedAt: null,
    ...(holder === undefined ? {} : { holder }),
    ...(holderName === undefined ? {} : { holderName }),
  } satisfies KinChatTaskRef;
});

/** Active people who belong to a Space record (named in any person/people field or creator) and can open it. */
const recordPeopleIds = Effect.fn("KinRecordDiscuss.peopleIds")(function* (
  orgId: KinOrgId,
  rec: ViewedRecord,
  extra: ReadonlyArray<KinPersonId> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const candidates = new Set<string>(recordParticipantIds(rec.cKind, rec.row));
  const [maker] = yield* sql<{ madeBy: string }>`SELECT made_by AS "madeBy" FROM kin_engine_ids
    WHERE org_id = ${orgId} AND id = ${rec.id} LIMIT 1`.pipe(workFailure);
  if (maker !== undefined) candidates.add(maker.madeBy);
  for (const personId of extra) candidates.add(personId);
  if (candidates.size === 0)
    return [] as ReadonlyArray<{
      readonly personId: KinPersonId;
      readonly displayName: string;
      readonly ownerLevel: boolean;
    }>;
  const active = yield* sql<{
    personId: string;
    displayName: string;
    ownerLevel: number;
  }>`SELECT person_id AS "personId", display_name AS "displayName",
      CASE WHEN ${sql.literal(isOwnerLevelSql("kin_people"))} THEN 1 ELSE 0 END AS "ownerLevel"
    FROM kin_people
    WHERE org_id = ${orgId} AND removed_at IS NULL
      AND person_id IN ${sql.in([...candidates])}
    ORDER BY display_name, person_id`.pipe(workFailure);
  const visible: Array<{
    readonly personId: KinPersonId;
    readonly displayName: string;
    readonly ownerLevel: boolean;
  }> = [];
  for (const person of active) {
    const pid = KinPersonId.make(person.personId);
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

const personAgentChat = Effect.fn("KinRecordDiscuss.personAgentChat")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  holder?: KinAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    chatId: string;
    agentId: string;
    domain: string | null;
  }>`SELECT c.chat_id AS "chatId", am.agent_id AS "agentId", l.domain
    FROM kin_chats c
    JOIN kin_chat_members pm ON pm.org_id = c.org_id AND pm.chat_id = c.chat_id
      AND pm.principal_kind = 'person' AND pm.person_id = ${personId} AND pm.left_at IS NULL
    JOIN kin_chat_members am ON am.org_id = c.org_id AND am.chat_id = c.chat_id
      AND am.principal_kind = 'agent' AND am.left_at IS NULL
    JOIN kin_agents a ON a.org_id = am.org_id AND a.agent_id = am.agent_id
      AND a.retired_at IS NULL
    LEFT JOIN kin_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
      ${holder === undefined ? sql`` : sql`AND am.agent_id = ${holder}`}
    ORDER BY CASE WHEN l.domain = ${CHIEF_OF_STAFF_DOMAIN} THEN 0 ELSE 1 END,
      c.last_message_at DESC, c.created_at ASC
    LIMIT 1`.pipe(workFailure);
  const first = rows[0];
  return {
    agentChatId: first === undefined ? null : KinChatId.make(first.chatId),
    agentId: first === undefined ? (holder ?? null) : KinAgentId.make(first.agentId),
  };
});

/**
 * Someone on the record reads its chat from the record chat's floor (`taskViewerFloor`), not from
 * when they were added: owner level from 0, anyone else from `shared_from_seq`.
 */
export const syncTaskChatHistoryFloor = Effect.fn("KinTaskDiscuss.syncHistoryFloor")(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: KinOrgId;
    readonly chatId: KinChatId;
    readonly memberId: KinMemberId;
    readonly personId: KinPersonId;
  },
) {
  const isOwner = yield* ownerLevel(input.orgId, input.personId).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  yield* sql`UPDATE kin_chat_members SET joined_seq = ${
    isOwner
      ? sql`0`
      : sql`COALESCE((SELECT shared_from_seq FROM kin_chats
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}), 1)`
  } WHERE org_id = ${input.orgId} AND member_id = ${input.memberId}`;
});

const ensureRecordChatMember = Effect.fn("KinRecordDiscuss.ensureMember")(function* (
  repo: KinChatRepository["Service"],
  chat: KinChat,
  personId: KinPersonId,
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

const ensureRecordChatAgent = Effect.fn("KinRecordDiscuss.ensureAgent")(function* (
  repo: KinChatRepository["Service"],
  hub: KinChatHub["Service"],
  chat: KinChat,
  agentId: KinAgentId,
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
      KinMemberId.make(`tcm-${shortHash(`${orgId}:${chat.chatId}:a:${agentId}`, 24)}`),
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

const ensureRecordAgents = Effect.fn("KinRecordDiscuss.ensureAgents")(function* (
  repo: KinChatRepository["Service"],
  hub: KinChatHub["Service"],
  chat: KinChat,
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
    agentId: KinAgentId;
  }>`SELECT a.agent_id AS "agentId" FROM kin_agents a
    WHERE a.org_id = ${orgId} AND a.retired_at IS NULL AND a.role = 'lead'
      AND a.agent_id IN ${sql.in(candidates)}
      AND NOT EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = a.org_id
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
export const putOnTask = Effect.fn("KinTaskDiscuss.putOnTask")(function* <
  T extends SpaceRecordRef | string | { readonly recordId: string },
>(people: ReadonlyArray<PersonIdentity>, orgId: KinOrgId, target: T, personId: KinPersonId) {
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
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "They can't open this record, so they can't join its chat.",
    });
  }
  return target;
});

/** Opens or resumes the chat about any Space record (`{ space, kind, id }` or record id). */
export const discussSpaceRecord = Effect.fn("KinRecordDiscuss.discuss")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: {
    readonly orgId: KinOrgId;
    readonly record: SpaceRecordRef | string;
    readonly withPersonId?: KinPersonId | undefined;
    readonly direct?: { readonly personId?: KinPersonId | undefined } | undefined;
  },
  withPerson?: KinGroups["Service"]["withPerson"],
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { orgId } = input;
  const me = viewer.person.personId;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const sql = yield* SqlClient.SqlClient;
  const who = yield* whoFor(orgId, me).pipe(workFailure);
  const keyLabel = typeof input.record === "string" ? input.record : input.record.id;

  const rec = yield* resolveRecordForViewer(orgId, who, input.record).pipe(workFailure);
  if (rec === undefined) return yield* notFound(keyLabel);

  const withPersonId = input.direct?.personId ?? input.withPersonId;
  if (withPersonId !== undefined) {
    if (withPersonId === me)
      return yield* new KinChatError({
        reason: "invalid_state",
        message: "Pick a teammate other than yourself to discuss this record with.",
      });
    const [target] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
      FROM kin_people
      WHERE org_id = ${orgId} AND person_id = ${withPersonId} AND removed_at IS NULL
      LIMIT 1`.pipe(workFailure);
    if (target === undefined)
      return yield* new KinChatError({
        reason: "not_found",
        message: "That teammate isn't on the team any more.",
      });
    if (!(yield* canPersonSeeRecord(orgId, withPersonId, rec.id).pipe(workFailure))) {
      return yield* new KinChatError({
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
    return yield* new KinChatError({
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
            yield* sql`UPDATE kin_chats SET archived_at = NULL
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
      .pipe(Effect.mapError((err) => (err._tag === "KinChatError" ? err : unavailable)));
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
    return { _tag: "chat" as const, chat: current, created: false } satisfies KinWorkDiscussResult;
  }

  const members = yield* recordPeopleIds(orgId, rec, extraPeople);
  const other = members.find((member) => member.personId !== me);
  const pair = input.direct !== undefined && members.length === 2 && other !== undefined;
  if (input.direct?.personId !== undefined && (!pair || other?.personId !== input.direct.personId))
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "The people on this record changed. Reopen it to see them.",
    });
  if (members.length <= 1 || pair) {
    const taskRef = yield* chatRefOf(orgId, rec, nowMs);
    if (pair) {
      if (withPerson === undefined) return yield* unavailable;
      const chat = yield* withPerson(people, { orgId, personId: other.personId }).pipe(workFailure);
      return {
        _tag: "direct" as const,
        chatId: chat.chatId,
        task: taskRef,
      } satisfies KinWorkDiscussResult;
    }
    const holderId = primaryHolder(rec.cKind, rec.row);
    const holderAgent =
      holderId === null
        ? undefined
        : (yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM kin_agents
            WHERE org_id = ${orgId} AND agent_id = ${holderId} AND retired_at IS NULL LIMIT 1`.pipe(
            workFailure,
          ))[0]?.agentId;
    const holder = holderAgent === undefined ? undefined : KinAgentId.make(holderAgent);
    const agent = yield* personAgentChat(orgId, me, holder);
    if (
      holder !== undefined &&
      agent.agentChatId === null &&
      (yield* Reach.reaches(orgId, Reach.person(me), Reach.agent(holder)).pipe(workFailure))
    ) {
      const chats = yield* KinChatService;
      const direct = yield* chats
        .createDirect(viewer.person, { orgId, agentId: holder })
        .pipe(workFailure);
      agent.agentChatId = direct.chatId;
    }
    return {
      _tag: "solo" as const,
      agentChatId: agent.agentChatId,
      agentId: agent.agentId,
      task: taskRef,
    } satisfies KinWorkDiscussResult;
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
              title: chatTitleOf(rec),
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
        yield* sql`UPDATE kin_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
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
    .pipe(Effect.mapError((err) => (err._tag === "KinChatError" ? err : unavailable)));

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
  return {
    _tag: "chat" as const,
    chat: result.chat,
    created: result.created,
  } satisfies KinWorkDiscussResult;
});

export const discuss = Effect.fn("KinTaskDiscuss.discuss")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinWorkDiscussInput,
  withPerson?: KinGroups["Service"]["withPerson"],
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
 * Aligned with `kin.engine.notes.talk` (`KinEngineNoteTalkResult`): opens a direct chat with an
 * agent about any Space record (`{ space, kind, id }`) the caller can open.
 */
export const talkAboutSpaceRecord = Effect.fn("KinRecordDiscuss.talk")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: {
    readonly orgId: KinOrgId;
    readonly record: SpaceRecordRef | string;
    readonly agentId: KinAgentId;
  },
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const who = yield* whoFor(input.orgId, viewer.person.personId).pipe(workFailure);
  const rec = yield* resolveRecordForViewer(input.orgId, who, input.record).pipe(workFailure);
  if (rec === undefined) {
    return yield* notFound(typeof input.record === "string" ? input.record : input.record.id);
  }
  const existing = yield* personAgentChat(input.orgId, viewer.person.personId, input.agentId);
  let chatId = existing.agentChatId;
  if (chatId === null) {
    const chats = yield* KinChatService;
    const direct = yield* chats
      .createDirect(viewer.person, { orgId: input.orgId, agentId: input.agentId })
      .pipe(workFailure);
    chatId = direct.chatId;
  }
  return {
    chatId,
    space: rec.space,
    kind: rec.kind,
    recordId: rec.id,
    title: recordTitle(rec.cKind, rec.row),
    sent: false,
  };
});

/** Resolves or creates a Space record's discussion chat for a personal coding-agent send. */
export const ensureTaskChatForKey = Effect.fn("KinTaskDiscuss.ensureForKey")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  key: KinWorkDiscussInput["key"] | SpaceRecordRef,
) {
  const result = yield* discussSpaceRecord(people, { orgId, record: key });
  if (result._tag === "chat") return result.chat;

  const viewer = yield* viewerOf(people, orgId);
  const me = viewer.person.personId;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const sql = yield* SqlClient.SqlClient;
  const who = yield* whoFor(orgId, me).pipe(workFailure);
  const rec = yield* resolveRecordForViewer(orgId, who, key).pipe(workFailure);
  if (rec === undefined) return yield* notFound(typeof key === "string" ? key : key.id);

  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const members = yield* recordPeopleIds(orgId, rec, [me]);
  const candidateChatId = recordChatIdFor(orgId, rec.id);

  const createdResult = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* repo.getChatByTask({ orgId, taskRecordId: rec.id });
        const chat = Option.isSome(before)
          ? before.value
          : yield* repo.createChat({
              orgId,
              chatId: candidateChatId,
              kind: "team_group",
              title: chatTitleOf(rec),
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
        if (!created && chat.archivedAt !== null) {
          yield* sql`UPDATE kin_chats SET archived_at = NULL
            WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
        }
        const addedMembers: Array<
          NonNullable<Effect.Success<ReturnType<typeof ensureRecordChatMember>>>
        > = [];
        for (const person of members) {
          const added = yield* ensureRecordChatMember(repo, chat, person.personId, nowIso);
          if (added !== undefined) addedMembers.push(added);
        }
        yield* sql`UPDATE kin_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
            shared_from_seq = COALESCE(shared_from_seq, 1)
          WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
        if (created) {
          yield* migrateTaskCommentsForRecord(orgId, rec.id, chat.chatId);
        }
        const hydrated = Option.getOrElse(
          yield* repo.getChat({ orgId, chatId: chat.chatId }),
          () => chat,
        );
        return {
          chat: hydrated,
          created,
          reopened: !created && chat.archivedAt !== null,
          addedMembers,
        };
      }),
    )
    .pipe(Effect.mapError((err) => (err._tag === "KinChatError" ? err : unavailable)));

  if (createdResult.created || createdResult.reopened) {
    yield* hub.publish({ type: "chat.created", orgId, chat: createdResult.chat });
  } else {
    for (const member of createdResult.addedMembers) {
      yield* hub.publish({
        type: "member.updated",
        orgId,
        chatId: createdResult.chat.chatId,
        member,
      });
    }
  }
  return createdResult.chat;
});

/**
 * Resolves a Space record's discussion chat for a company agent (`kin_chat_read` / `kin_chat_post`).
 * Checks that every person the agent's turn acts for can open the record.
 */
export const planTaskChatForAgent = Effect.fn("KinTaskDiscuss.planForAgent")(function* (
  agent: AgentIdentity,
  key: KinWorkDiscussInput["key"] | SpaceRecordRef,
  mode: "read" | "post",
  options?: { readonly actingFor?: ReadonlyArray<KinPersonId> },
) {
  const { orgId } = agent;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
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
    let chat: KinChat;
    if (Option.isSome(before) && before.value.archivedAt === null) {
      chat = before.value;
    } else if (Option.isSome(before)) {
      const reopenMembers = yield* recordPeopleIds(orgId, rec);
      yield* sql`UPDATE kin_chats SET archived_at = NULL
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
        title: chatTitleOf(rec),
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
      yield* sql`UPDATE kin_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
          shared_from_seq = COALESCE(shared_from_seq, 1)
        WHERE org_id = ${orgId} AND chat_id = ${target.chatId}`;
      yield* ensureRecordAgents(repo, hub, target, rec, nowIso, true);
      yield* migrateTaskCommentsForRecord(orgId, rec.id, target.chatId);
      chat = Option.getOrElse(yield* repo.getChat({ orgId, chatId: target.chatId }), () => target);
      yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
    }
    yield* ensureRecordChatAgent(repo, hub, chat, agent.agentId, nowIso);
  }).pipe(Effect.mapError((err) => (isKinChatError(err) ? err : unavailable)));
  return { chatId, open };
});

export const resolveTaskChatForAgent = Effect.fn("KinTaskDiscuss.resolveForAgent")(function* (
  agent: AgentIdentity,
  key: KinWorkDiscussInput["key"] | SpaceRecordRef,
  mode: "read" | "post",
  options?: { readonly actingFor?: ReadonlyArray<KinPersonId> },
) {
  const plan = yield* planTaskChatForAgent(agent, key, mode, options);
  if (plan === null || mode === "read") return plan?.chatId ?? null;
  const sql = yield* SqlClient.SqlClient;
  yield* sql
    .withTransaction(plan.open)
    .pipe(Effect.mapError((err) => (isKinChatError(err) ? err : unavailable)));
  return plan.chatId;
});

/** Syncs a Space record's linked chat after a change (title, participants, access pruning). */
export const syncRecordChatAfterChange = Effect.fn("KinRecordDiscuss.syncAfterChange")(
  function* (orgId: KinOrgId, recordId: string, previousHolderId?: string | null) {
    const repoOpt = yield* Effect.serviceOption(KinChatRepository);
    const hubOpt = yield* Effect.serviceOption(KinChatHub);
    if (Option.isNone(repoOpt) || Option.isNone(hubOpt)) return;
    const repo = repoOpt.value;
    const hub = hubOpt.value;
    const sql = yield* SqlClient.SqlClient;

    const found = yield* repo.getChatByTask({ orgId, taskRecordId: recordId });
    if (Option.isNone(found)) return;

    const rec = yield* resolveRecordForViewer(orgId, systemWho(), recordId);
    if (rec === undefined) return;

    const chat = found.value;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    const addedMembers: Array<
      NonNullable<Effect.Success<ReturnType<typeof ensureRecordChatMember>>>
    > = [];
    const removedMembers: Array<Effect.Success<ReturnType<typeof repo.getMember>>> = [];
    const resolvedWaiting: Array<Effect.Success<ReturnType<typeof repo.leaveChat>>[number]> = [];

    const updatedChat = yield* sql.withTransaction(
      Effect.gen(function* () {
        const nextTitle = chatTitleOf(rec);
        if (chat.title !== nextTitle) {
          yield* repo.updateChat({ orgId, chatId: chat.chatId, title: nextTitle });
        }

        const joinCandidates = recordParticipantIds(rec.cKind, rec.row);
        if (joinCandidates.length > 0) {
          const active = yield* sql<{ personId: string; ownerLevel: number }>`SELECT
              person_id AS "personId",
              CASE WHEN ${sql.literal(isOwnerLevelSql("kin_people"))} THEN 1 ELSE 0 END AS "ownerLevel"
            FROM kin_people
            WHERE org_id = ${orgId} AND removed_at IS NULL
              AND person_id IN ${sql.in(joinCandidates)}`;
          for (const person of active) {
            const pid = KinPersonId.make(person.personId);
            const sees = person.ownerLevel === 1 || (yield* canPersonSeeRecord(orgId, pid, rec.id));
            if (!sees) continue;
            const added = yield* ensureRecordChatMember(repo, chat, pid, nowIso);
            if (added !== undefined) addedMembers.push(added);
          }
        }

        yield* ensureRecordAgents(repo, hub, chat, rec, nowIso, false);
        const nextHolder = primaryHolder(rec.cKind, rec.row);
        if (
          previousHolderId !== undefined &&
          previousHolderId !== nextHolder &&
          chat.defaultAnswerer
        ) {
          const followingPrevious =
            chat.leadAgentId === null || chat.leadAgentId === previousHolderId;
          if (followingPrevious) {
            const joined =
              nextHolder !== null &&
              (yield* repo.listMembers(chat)).some(
                (m) =>
                  m.leftAt === null &&
                  m.principal._tag === "agent" &&
                  m.principal.agentId === nextHolder,
              );
            if (joined && nextHolder !== null) {
              yield* repo.updateChat({
                orgId,
                chatId: chat.chatId,
                leadAgentId: KinAgentId.make(nextHolder),
                defaultAnswerer: true,
              });
            } else if (previousHolderId !== null && chat.leadAgentId === previousHolderId) {
              yield* repo.updateChat({ orgId, chatId: chat.chatId, leadAgentId: null });
            }
          }
        }

        // Losing sight of the Space record removes the member (person or member-owned agent) immediately.
        const activeMembers = (yield* repo.listMembers(chat)).filter((m) => m.leftAt === null);
        for (const member of activeMembers) {
          let lostSight = false;
          if (member.principal._tag === "person") {
            const pid = member.principal.personId;
            if (!(yield* ownerLevel(orgId, pid))) {
              lostSight = !(yield* canPersonSeeRecord(orgId, pid, rec.id));
            }
          } else {
            const [agentRow] = yield* sql<{ owner: string }>`SELECT owner_person_id AS owner
              FROM kin_agents WHERE org_id = ${orgId} AND agent_id = ${member.principal.agentId} LIMIT 1`;
            if (agentRow === undefined) {
              lostSight = true;
            } else {
              const ownerId = KinPersonId.make(agentRow.owner);
              if (!(yield* ownerLevel(orgId, ownerId))) {
                lostSight = !(yield* canPersonSeeRecord(orgId, ownerId, rec.id));
              }
            }
          }
          if (lostSight) {
            const items = yield* repo.leaveChat({
              orgId,
              chatId: chat.chatId,
              memberId: member.memberId,
              leftAt: nowIso,
            });
            resolvedWaiting.push(...items);
            removedMembers.push(yield* repo.getMember(member));
          }
        }

        return Option.getOrElse(yield* repo.getChat({ orgId, chatId: chat.chatId }), () => chat);
      }),
    );

    for (const member of addedMembers) {
      yield* sql.afterCommit(
        hub.publish({ type: "member.updated", orgId, chatId: chat.chatId, member }),
      );
    }
    for (const item of resolvedWaiting) {
      yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId, item }));
    }
    for (const removed of removedMembers) {
      if (Option.isSome(removed)) {
        yield* sql.afterCommit(
          hub.publish({ type: "member.removed", orgId, member: removed.value }),
        );
      }
    }
    yield* sql.afterCommit(
      hub.publish({
        type: "chat.updated",
        orgId,
        chatId: updatedChat.chatId,
        ...(updatedChat.task === undefined ? {} : { task: updatedChat.task }),
      }),
    );
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin couldn't sync record chat after record change", cause),
  ),
);

export const syncTaskChatAfterRecordChange = Effect.fn("KinTaskDiscuss.syncAfterRecordChange")(
  function* (
    orgId: KinOrgId,
    before: { readonly recordId: string; readonly ownerId?: string } | undefined,
    after: { readonly recordId: string } | undefined,
  ) {
    if (after === undefined) return;
    yield* syncRecordChatAfterChange(orgId, after.recordId, before?.ownerId);
  },
);

/** Run after a role or access write, in its transaction. Never commit a partial revocation. */
export const pruneRecordDiscussAccess = Effect.fn("KinTaskDiscuss.pruneRecordAccess")(function* (
  orgId: KinOrgId,
  scope: {
    readonly registerId?: string;
    readonly recordId?: string;
    readonly personIds?: readonly string[];
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  if (scope.personIds?.length === 0) return;
  const members = yield* sql<{
    chatId: KinChatId;
    memberId: KinMemberId;
    personId: KinPersonId | null;
    agentId: KinAgentId | null;
    wakeupId: KinWakeupId | null;
    recordId: string;
  }>`
    SELECT m.chat_id AS "chatId", m.member_id AS "memberId",
      COALESCE(m.person_id, a.owner_person_id) AS "personId",
      m.agent_id AS "agentId", w.wakeup_id AS "wakeupId",
      substr(c.team_id, ${RECORD_CHAT_PREFIX.length + 1}) AS "recordId"
    FROM kin_chats c
    JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
    LEFT JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id AND a.retired_at IS NULL
    LEFT JOIN kin_wakeups w ON w.org_id = a.org_id AND w.agent_id = a.agent_id
      AND w.status = 'running' AND w.settled_at IS NULL AND EXISTS (
        SELECT 1 FROM kin_events e WHERE e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
          AND (json_extract(e.json, '$.chatId') = c.chat_id OR json_extract(e.json, '$.origin.chatId') = c.chat_id))
    WHERE c.org_id = ${orgId} AND c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"}
      ${scope.recordId === undefined ? sql`` : sql`AND c.team_id = ${RECORD_CHAT_PREFIX + scope.recordId}`}
      ${
        scope.registerId === undefined
          ? sql``
          : sql`AND substr(c.team_id, ${RECORD_CHAT_PREFIX.length + 1}) GLOB ${scope.registerId + ":*"}`
      }
      ${scope.personIds === undefined ? sql`` : sql`AND (w.wakeup_id IS NOT NULL OR COALESCE(m.person_id, a.owner_person_id) IN ${sql.in(scope.personIds)})`}`;
  if (!members.length) return;
  const repo = yield* Effect.serviceOption(KinChatRepository);
  const hub = yield* Effect.serviceOption(KinChatHub);
  if (Option.isNone(repo) || Option.isNone(hub)) return yield* unavailable;
  const leftAt = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const readers = [...members];
  for (const row of members) {
    if (!row.agentId || !row.wakeupId || !row.personId) continue;
    const acting = yield* actingPeopleForAgent({
      orgId,
      agentId: row.agentId,
      ownerPersonId: row.personId,
      wakeupId: row.wakeupId,
    });
    for (const personId of acting ?? [null]) readers.push({ ...row, personId });
  }
  const changed = new Set<KinChatId>();
  const pruned = new Set<KinMemberId>();
  for (const [personId, rows] of Map.groupBy(readers, (row) => row.personId)) {
    const allowed = new Set<string>();
    if (personId !== null) {
      for (const recordId of new Set(rows.map((row) => row.recordId))) {
        if (yield* canPersonSeeRecord(orgId, personId, recordId)) allowed.add(recordId);
      }
    }
    for (const { chatId, memberId, recordId, agentId } of rows) {
      if (allowed.has(recordId) || pruned.has(memberId)) continue;
      pruned.add(memberId);
      changed.add(chatId);
      if (agentId !== null) {
        const { dropQueued } = yield* Effect.promise(() => import("../chat/KinGroups.ts"));
        yield* dropQueued(
          sql,
          yield* Effect.serviceOption(KinPresence),
          { orgId, chatId },
          agentId,
        );
        yield* sql`UPDATE kin_chats SET lead_agent_id = NULL, default_answerer = 0
          WHERE org_id = ${orgId} AND chat_id = ${chatId} AND lead_agent_id = ${agentId}`;
      }
      for (const item of yield* repo.value.leaveChat({ orgId, chatId, memberId, leftAt }))
        yield* sql.afterCommit(hub.value.publish({ type: "waiting.updated", orgId, item }));
      const removed = yield* repo.value.getMember({ orgId, memberId });
      if (Option.isSome(removed))
        yield* sql.afterCommit(
          hub.value.publish({ type: "member.removed", orgId, member: removed.value }),
        );
    }
  }
  for (const chatId of changed) {
    yield* afterPersonLeft(orgId, chatId, leftAt, {
      stop: yield* Effect.serviceOption(KinStop),
      presence: yield* Effect.serviceOption(KinPresence),
    }).pipe(
      Effect.provideService(KinChatRepository, repo.value),
      Effect.provideService(KinChatHub, hub.value),
    );
  }
}, workFailure);

/**
 * Removes people from any record-linked chat whose Space record they can no longer open.
 */
export const pruneTaskChatsForLostAccess = Effect.fn("KinTaskDiscuss.pruneLostAccess")(
  function* (
    orgId: KinOrgId,
    personIds?: ReadonlyArray<KinPersonId>,
    scoped?: "all" | { readonly recordId: string },
  ) {
    const repoOpt = yield* Effect.serviceOption(KinChatRepository);
    const hubOpt = yield* Effect.serviceOption(KinChatHub);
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
      FROM kin_chat_members m
      JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
      LEFT JOIN kin_agents a ON m.principal_kind = 'agent'
        AND a.org_id = m.org_id AND a.agent_id = m.agent_id
      JOIN kin_people p ON p.org_id = m.org_id
        AND p.person_id = COALESCE(m.person_id, a.owner_person_id)
      WHERE m.org_id = ${orgId} AND m.left_at IS NULL
        AND ${
          scoped === undefined
            ? sql`(c.task_record_id IS NOT NULL OR c.team_id GLOB ${KIN_INVOICE_CHAT_TEAM_PREFIX + "*"} OR c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"})`
            : scoped === "all"
              ? sql`(c.team_id GLOB ${KIN_INVOICE_CHAT_TEAM_PREFIX + "*"} OR c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"})`
              : sql`(c.task_record_id = ${scoped.recordId} OR c.team_id = ${KIN_INVOICE_CHAT_TEAM_PREFIX + scoped.recordId} OR c.team_id = ${RECORD_CHAT_PREFIX + scoped.recordId})`
        }
        ${
          personIds === undefined
            ? sql``
            : sql`AND COALESCE(m.person_id, a.owner_person_id) IN ${sql.in(personIds)}`
        }`;

    if (memberships.length === 0) return;
    const groupChats = new Set<KinChatId>();
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    for (const row of memberships) {
      const pid = KinPersonId.make(row.personId);
      const recordId =
        row.taskRecordId ?? discussionRecordId(row.teamId) ?? kinInvoiceChatRecordId(row.teamId);
      const lostAccess =
        row.removedAt !== null ||
        (recordId !== null &&
          row.ownerLevel !== 1 &&
          !(yield* canPersonSeeRecord(orgId, pid, recordId)));
      if (!lostAccess) continue;
      const chatId = KinChatId.make(row.chatId);
      const memberId = KinMemberId.make(row.memberId);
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
        stop: yield* Effect.serviceOption(KinStop),
        presence: yield* Effect.serviceOption(KinPresence),
      }).pipe(
        Effect.provideService(KinChatRepository, repo),
        Effect.provideService(KinChatHub, hub),
      );
    }
  },
  (effect) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect)),
  workFailure,
);

/** Archives record-linked chats whose records were removed or reversed. */
export const closeTaskChatsOf = Effect.fn("KinTaskDiscuss.closeForRemoved")(function* (
  orgId: KinOrgId,
  recordIds: ReadonlyArray<string>,
) {
  const repoOpt = yield* Effect.serviceOption(KinChatRepository);
  const hubOpt = yield* Effect.serviceOption(KinChatHub);
  if (Option.isNone(repoOpt) || Option.isNone(hubOpt) || recordIds.length === 0) return;
  const repo = repoOpt.value;
  const hub = hubOpt.value;
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM kin_chats
    WHERE org_id = ${orgId} AND (task_record_id IN ${sql.in(recordIds)}
      OR team_id IN ${sql.in(recordIds.flatMap((id) => [KIN_INVOICE_CHAT_TEAM_PREFIX + id, RECORD_CHAT_PREFIX + id]))}) AND archived_at IS NULL`;
  if (chats.length === 0) return;
  const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
  for (const row of chats) {
    const chatId = KinChatId.make(row.chatId);
    yield* repo.updateChat({ orgId, chatId, archivedAt: at });
    for (const member of yield* repo.listMembers({ orgId, chatId })) {
      if (member.leftAt !== null) continue;
      for (const item of yield* repo.leaveChat({ ...member, leftAt: at }))
        yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId, item }));
      yield* sql.afterCommit(
        hub.publish({ type: "member.removed", orgId, member: { ...member, leftAt: at } }),
      );
    }
  }
});

const notStatusLineSql = (sql: SqlClient.SqlClient) =>
  sql`NOT (kin_messages.body = '' AND EXISTS (SELECT 1 FROM kin_widgets w
    WHERE w.org_id = kin_messages.org_id AND w.chat_id = kin_messages.chat_id
      AND w.message_id = kin_messages.message_id AND w.closed_at IS NOT NULL))
    AND NOT (kin_messages.author_kind = 'system' AND EXISTS (SELECT 1 FROM kin_waiting n
      WHERE n.org_id = kin_messages.org_id AND n.message_id = kin_messages.message_id
        AND n.widget_id IS NULL AND n.resolved_at IS NOT NULL))`;

/** Record ids whose linked chat has at least one unread message for `personId`. */
export const unreadTaskChats = Effect.fn("KinTaskDiscuss.unreadTaskChats")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT DISTINCT c.task_record_id AS "recordId"
    FROM kin_chats c
    CROSS JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
    CROSS JOIN kin_messages ON kin_messages.org_id = c.org_id AND kin_messages.chat_id = c.chat_id
      AND kin_messages.status = 'posted' AND kin_messages.silent = 0
      AND ${notStatusLineSql(sql)}
      AND (kin_messages.author_member_id IS NULL OR kin_messages.author_member_id != m.member_id)
      AND ${readableFrom(sql, orgId, sql`COALESCE(m.joined_seq, 0)`)}
      AND kin_messages.seq > COALESCE((
        SELECT r.last_read_seq FROM kin_read_state r
        WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = m.member_id
      ), 0)
    WHERE c.org_id = ${orgId} AND c.task_record_id IN ${sql.in(recordIds)}
      AND c.archived_at IS NULL`;
  return new Set(rows.map((r) => r.recordId));
});

/** Latest non-deleted message body sent by each Space record's primary holder in its linked chat. */
export const lastHolderMessageByTask = Effect.fn("KinTaskDiscuss.lastHolderMessageByTask")(
  function* (orgId: KinOrgId, personId: KinPersonId, recordIds: ReadonlyArray<string>) {
    const saidBy = new Map<string, string>();
    if (recordIds.length === 0) return saidBy;
    const sql = yield* SqlClient.SqlClient;
    const store = yield* spaceStore();
    const company = yield* store.company(orgId);
    const holderByRecord = new Map<string, string>();
    const who = yield* whoFor(orgId, personId);
    for (const id of recordIds) {
      const rec = yield* resolveRecordForViewer(orgId, who, id, company);
      if (rec === undefined) continue;
      const holder = primaryHolder(rec.cKind, rec.row);
      if (holder !== null) holderByRecord.set(id, holder);
    }
    if (holderByRecord.size === 0) return saidBy;
    const rows = yield* sql<{
      recordId: string;
      authorKind: string;
      authorPersonId: string | null;
      authorAgentId: string | null;
      body: string;
    }>`SELECT c.task_record_id AS "recordId", m.author_kind AS "authorKind",
        m.author_person_id AS "authorPersonId", m.author_agent_id AS "authorAgentId", m.body
      FROM kin_chats c
      CROSS JOIN kin_messages m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      WHERE c.org_id = ${orgId} AND c.task_record_id IN ${sql.in([...holderByRecord.keys()])}
        AND c.archived_at IS NULL
        AND m.status = 'posted' AND m.kind = 'text' AND m.body <> ''
        AND ${visibleToPeople(sql, "m")}
        AND m.seq >= ${taskViewerFloor(sql, sql`m.org_id`, sql`m.chat_id`, personId)}
      ORDER BY m.seq DESC`;
    for (const row of rows) {
      if (saidBy.has(row.recordId)) continue;
      const holder = holderByRecord.get(row.recordId);
      const authorId =
        row.authorKind === "human"
          ? row.authorPersonId
          : row.authorKind === "agent"
            ? row.authorAgentId
            : null;
      if (holder !== undefined && authorId === holder) {
        saidBy.set(row.recordId, row.body);
      }
    }
    return saidBy;
  },
);

const previewLine = (body: string, maxLen: number): string => {
  const flat = body.replaceAll(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
};

/** Batch-builds discussion summaries for any list of Space records. */
export const taskDiscussionSummaries = Effect.fn("KinTaskDiscuss.summaries")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  rows: ReadonlyArray<{ readonly recordId: string }>,
  options: { readonly includeEmpty: boolean },
) {
  const result = new Map<string, KinTaskDiscussion>();
  if (rows.length === 0) return result;
  const sql = yield* SqlClient.SqlClient;
  const recordIds = rows.map((r) => r.recordId);

  const chats = yield* sql<{
    chatId: string;
    recordId: string;
  }>`SELECT chat_id AS "chatId", task_record_id AS "recordId"
    FROM kin_chats
    WHERE org_id = ${orgId} AND task_record_id IN ${sql.in(recordIds)}
      AND archived_at IS NULL`;

  const chatByRecord = new Map(chats.map((c) => [c.recordId, KinChatId.make(c.chatId)]));
  const chatIds = chats.map((c) => c.chatId);

  const unreadByChat = new Map<string, number>();
  const lastByChat = new Map<string, NonNullable<KinTaskDiscussion["lastMessage"]>>();
  const membersByChat = new Map<string, Array<KinTaskDiscussionMember>>();
  const maxPreviewLen = options.includeEmpty
    ? KIN_TASK_DISCUSSION_DETAIL_PREVIEW_MAX
    : KIN_TASK_DISCUSSION_PREVIEW_MAX;

  if (chatIds.length > 0) {
    const unreads = yield* sql<{ chatId: string; count: number }>`SELECT m.chat_id AS "chatId",
        COUNT(kin_messages.message_id) AS count
      FROM kin_chat_members m
      LEFT JOIN kin_messages ON kin_messages.org_id = m.org_id AND kin_messages.chat_id = m.chat_id
        AND kin_messages.status = 'posted' AND kin_messages.silent = 0
        AND ${notStatusLineSql(sql)}
        AND (kin_messages.author_member_id IS NULL OR kin_messages.author_member_id != m.member_id)
        AND ${readableFrom(sql, orgId, sql`COALESCE(m.joined_seq, 0)`)}
        AND kin_messages.seq > COALESCE((
          SELECT r.last_read_seq FROM kin_read_state r
          WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = m.member_id
        ), 0)
      WHERE m.org_id = ${orgId} AND m.person_id = ${personId} AND m.principal_kind = 'person'
        AND m.left_at IS NULL AND m.chat_id IN ${sql.in(chatIds)}
      GROUP BY m.chat_id`;
    for (const u of unreads) unreadByChat.set(u.chatId, u.count);

    if (options.includeEmpty) {
      const memberRows = yield* sql<{
        chatId: string;
        principalKind: "person" | "agent";
        personId: string | null;
        agentId: string | null;
        name: string | null;
      }>`SELECT m.chat_id AS "chatId", m.principal_kind AS "principalKind",
          m.person_id AS "personId", m.agent_id AS "agentId",
          COALESCE(p.display_name, a.display_name) AS name
        FROM kin_chat_members m
        LEFT JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        LEFT JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        WHERE m.org_id = ${orgId} AND m.chat_id IN ${sql.in(chatIds)} AND m.left_at IS NULL
        ORDER BY m.joined_at ASC, m.member_id ASC`;
      for (const m of memberRows) {
        const principal: KinWorkPrincipal | null =
          m.principalKind === "person" && m.personId !== null
            ? { _tag: "person", personId: KinPersonId.make(m.personId) }
            : m.principalKind === "agent" && m.agentId !== null
              ? { _tag: "agent", agentId: KinAgentId.make(m.agentId) }
              : null;
        if (principal === null) continue;
        const list = membersByChat.get(m.chatId) ?? [];
        list.push({
          principal,
          name: (m.name?.trim() ||
            (m.principalKind === "agent"
              ? "Agent"
              : "Teammate")) as KinTaskDiscussionMember["name"],
        });
        membersByChat.set(m.chatId, list);
      }
    }

    const latestRows = yield* sql<{
      chatId: string;
      body: string;
      authorKind: "human" | "agent" | "system";
      authorPersonId: string | null;
      authorAgentId: string | null;
      authorName: string | null;
      createdAt: string;
      attachmentsJson: string | null;
      clientMessageId: string | null;
      keyLabel: string | null;
    }>`SELECT m.chat_id AS "chatId", m.body, m.author_kind AS "authorKind",
        m.author_person_id AS "authorPersonId", m.author_agent_id AS "authorAgentId",
        COALESCE(p.display_name, a.display_name, 'Avalon Flow') AS "authorName",
        m.created_at AS "createdAt", m.attachments_json AS "attachmentsJson",
        m.client_message_id AS "clientMessageId",
        (SELECT k.label FROM kin_tasks_keys k
          WHERE k.org_id = m.org_id
            AND m.client_message_id LIKE 'send:key:' || k.session_id || ':%'
          LIMIT 1) AS "keyLabel"
      FROM kin_messages m
      LEFT JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
      LEFT JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.author_agent_id
      WHERE m.org_id = ${orgId} AND m.chat_id IN ${sql.in(chatIds)}
        AND m.status = 'posted' AND m.kind = 'text'
        AND ${visibleToPeople(sql, "m")}
        AND m.seq = (
          SELECT MAX(m2.seq) FROM kin_messages m2
          WHERE m2.org_id = m.org_id AND m2.chat_id = m.chat_id
            AND m2.status = 'posted' AND m2.kind = 'text'
            AND ${visibleToPeople(sql, "m2")}
            AND m2.seq >= ${taskViewerFloor(sql, sql`m2.org_id`, sql`m2.chat_id`, personId)}
        )`;
    const decodeAttachmentNames = Schema.decodeUnknownOption(
      Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) }))),
    );
    for (const msg of latestRows) {
      let attachmentCount = 0;
      let attachmentName: string | undefined;
      if (msg.attachmentsJson !== null) {
        const parsed = decodeAttachmentNames(msg.attachmentsJson);
        if (Option.isSome(parsed)) {
          attachmentCount = parsed.value.length;
          const firstName = parsed.value[0]?.name?.trim();
          if (firstName !== undefined && firstName.length > 0) {
            attachmentName = firstName;
          }
        }
      }
      const author: KinWorkActor =
        msg.authorKind === "human" && msg.authorPersonId !== null
          ? { _tag: "person", personId: KinPersonId.make(msg.authorPersonId) }
          : msg.authorKind === "agent" && msg.authorAgentId !== null
            ? { _tag: "agent", agentId: KinAgentId.make(msg.authorAgentId) }
            : { _tag: "system" };
      const codingAgent = isKeySent(msg.clientMessageId)
        ? msg.authorPersonId === personId
          ? msg.keyLabel?.trim() || "Coding agent"
          : KIN_CODING_AGENT_UNNAMED
        : undefined;
      lastByChat.set(msg.chatId, {
        body: previewLine(msg.body, maxPreviewLen),
        author,
        authorName: (msg.authorName?.trim() || "Avalon Flow") as NonNullable<
          KinTaskDiscussion["lastMessage"]
        >["authorName"],
        at: msg.createdAt as NonNullable<KinTaskDiscussion["lastMessage"]>["at"],
        attachmentCount,
        ...(attachmentName === undefined
          ? {}
          : {
              attachmentName: attachmentName as NonNullable<
                NonNullable<KinTaskDiscussion["lastMessage"]>["attachmentName"]
              >,
            }),
        ...(codingAgent === undefined ? {} : { codingAgent }),
      });
    }
  }

  const who = options.includeEmpty ? yield* whoFor(orgId, personId) : undefined;
  for (const row of rows) {
    const chatId = chatByRecord.get(row.recordId) ?? null;
    if (chatId === null) {
      if (!options.includeEmpty || who === undefined) continue;
      const rec = yield* resolveRecordForViewer(orgId, who, row.recordId);
      const people = rec === undefined ? [] : yield* recordPeopleIds(orgId, rec);
      result.set(row.recordId, {
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: people.map((p) => ({
          principal: { _tag: "person" as const, personId: p.personId },
          name: p.displayName as KinTaskDiscussionMember["name"],
        })),
      });
      continue;
    }
    result.set(row.recordId, {
      chatId,
      unread: unreadByChat.get(chatId) ?? 0,
      lastMessage: lastByChat.get(chatId) ?? null,
      ...(options.includeEmpty ? { members: membersByChat.get(chatId) ?? [] } : {}),
    });
  }
  return result;
});
