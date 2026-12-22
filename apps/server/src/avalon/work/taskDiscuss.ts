import {
  AVALON_CODING_AGENT_UNNAMED,
  AVALON_INVOICE_CHAT_TEAM_PREFIX,
  avalonInvoiceChatRecordId,
  AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX,
  AVALON_TASK_DISCUSSION_PREVIEW_MAX,
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonChat,
  AvalonMemberId,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonTaskDiscussion,
  type AvalonTaskDiscussionMember,
  type AvalonWakeupId,
  type AvalonWorkActor,
  type AvalonWorkDiscussInput,
  type AvalonWorkDiscussResult,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { afterPersonLeft } from "../chat/groupOwner.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import * as Reach from "../lead/Reach.ts";
import type { AvalonGroups } from "../chat/AvalonGroups.ts";
import type { AgentIdentity, PersonIdentity } from "../chat/AvalonIdentity.ts";
import { isKeySent } from "../chat/keySent.ts";
import {
  actingPeopleForAgent,
  RECORD_CHAT_PREFIX,
  sightOf,
  taskChatRoleFor,
  visibleRecordDiscussions,
} from "../chat/memberAccess.ts";
import { readableFrom, taskViewerFloor, visibleToPeople } from "../chat/sharing.ts";
import { AvalonStop } from "../lead/AvalonStop.ts";
import { AvalonPresence } from "../reply/AvalonPresence.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "../lead/orgLeads.ts";
import { isOwnerLevelSql, ownerLevel } from "../people/AvalonAccess.ts";
import { shortHash } from "../shortHash.ts";
import { alsoOnPeople } from "./assignNotices.ts";
import { AvalonRecords } from "./AvalonRecords.ts";
import { fieldList, parseFields } from "./lists.ts";
import { viewerOf, writerOf } from "./ownerWork.ts";
import { principalText } from "./projectSpine.ts";
import { canHearRecord, personSeesRecord } from "./recordSight.ts";
import { notFound, type RecordRow, unavailable, workFailure } from "./recordRows.ts";
import { migrateTaskCommentsForRecord } from "./taskCommentCarryOver.ts";

const isAvalonChatError = Schema.is(AvalonChatError);

const taskChatIdFor = (orgId: AvalonOrgId, recordId: string) =>
  AvalonChatId.make(`task-chat-${shortHash(`${orgId}:${recordId}`, 24)}`);

const taskMemberIdFor = (orgId: AvalonOrgId, chatId: AvalonChatId, personId: AvalonPersonId) =>
  AvalonMemberId.make(`tcm-${shortHash(`${orgId}:${chatId}:p:${personId}`, 24)}`);

/** Open Tasks views learn of the new chat on their next change or reload; the log says which. */
const rereadFailed = (orgId: AvalonOrgId, recordId: string) => (cause: Cause.Cause<unknown>) =>
  Effect.logWarning("Avalon couldn't tell Tasks a task's chat opened", { orgId, recordId, cause });
const chatTitleOf = (row: Pick<RecordRow, "title" | "key">) =>
  row.title.trim().slice(0, 120) || row.key;

/** Active people who belong to a task: holder, asker, alsoOn, plus any extra people requested. */
const taskPeopleIds = Effect.fn("AvalonTaskDiscuss.taskPeopleIds")(function* (
  orgId: AvalonOrgId,
  row: RecordRow,
  extra: ReadonlyArray<AvalonPersonId> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const [asked] = yield* sql<{ askedBy: string | null }>`SELECT COALESCE(r.asked_by_person_id,
      CASE WHEN r.created_by_kind = 'person' THEN r.created_by_id END,
      r.assigned_by_person_id) AS "askedBy"
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.record_id = ${row.recordId}`.pipe(
    workFailure,
  );
  const candidates = new Set<AvalonPersonId>();
  if (row.ownerKind === "person") candidates.add(AvalonPersonId.make(row.ownerId));
  if (asked?.askedBy != null) candidates.add(AvalonPersonId.make(asked.askedBy));
  for (const personId of alsoOnPeople(row)) candidates.add(personId);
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
      person.ownerLevel === 1 ||
      (yield* personSeesRecord(orgId, pid, row.recordId).pipe(workFailure));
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

const personAgentChat = Effect.fn("AvalonTaskDiscuss.personAgentChat")(function* (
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
 * Someone on the task reads its chat from the task chat's floor (`taskViewerFloor`), not from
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

/**
 * Ensures `personId` is an active member of `chat` reading from the task chat's floor
 * (`syncTaskChatHistoryFloor`). Returns the member row if newly added or rejoined, else undefined.
 */
const ensureTaskChatMember = Effect.fn("AvalonTaskDiscuss.ensureMember")(function* (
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
  // Whoever opened the chat doesn't matter: its one owner is the first owner-level person in it,
  // so a teammate is a member like the rest and leaves it as the task moves on.
  const role = yield* taskChatRoleFor(chat.orgId, members, personId);
  const member = yield* repo.addMember({
    orgId: chat.orgId,
    chatId: chat.chatId,
    memberId: existing?.memberId ?? taskMemberIdFor(chat.orgId, chat.chatId, personId),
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

const ensureTaskChatAgent = Effect.fn("AvalonTaskDiscuss.ensureTaskChatAgent")(function* (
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

const ensureTaskAgents = Effect.fn("AvalonTaskDiscuss.ensureTaskAgents")(function* (
  repo: AvalonChatRepository["Service"],
  hub: AvalonChatHub["Service"],
  chat: AvalonChat,
  row: RecordRow,
  nowIso: string,
  opening: boolean,
) {
  const candidates = fieldList(parseFields(row.fieldsJson), "alsoOn").flatMap((tag) =>
    tag.startsWith("agent:") ? [tag.slice(6)] : [],
  );
  if (row.ownerKind === "agent") candidates.push(row.ownerId);
  if (candidates.length === 0) return;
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
    const joined = yield* ensureTaskChatAgent(repo, hub, chat, agentId, nowIso);
    // Revisiting an open chat must not undo an explicit "Only when named" choice.
    if (row.ownerKind === "agent" && agentId === row.ownerId && (opening || joined))
      yield* repo.updateChat({ orgId, chatId, leadAgentId: agentId, defaultAnswerer: true });
  }
});

const privateTaskRefusal = Effect.fn("AvalonTaskDiscuss.privateTaskRefusal")(function* (
  orgId: AvalonOrgId,
  row: RecordRow,
  me: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const holderName =
    row.ownerKind === "person" && row.ownerId !== me
      ? (yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = ${row.ownerId} AND removed_at IS NULL
          LIMIT 1`.pipe(workFailure))[0]?.name
      : undefined;
  return new AvalonChatError({
    reason: "not_allowed",
    message:
      row.inheritedSensitive === 1
        ? "This task is a promise on a private deal, so they can't see it or its chat."
        : `This task is private. Ask ${holderName ?? "an owner"} to add them.`,
  });
});

/**
 * Explicitly adding someone to a task's group chat puts them on the task (`alsoOn`),
 * whether or not they could already see it. Discuss alone never grants access.
 * The change is an ordinary task change. Refused, with what to do, only where a private task stays
 * shut to them.
 */
export const putOnTask = Effect.fn("AvalonTaskDiscuss.putOnTask")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  row: RecordRow,
  personId: AvalonPersonId,
) {
  const records = yield* AvalonRecords;
  const viewer = yield* viewerOf(people, orgId);
  const currentAlsoOn = fieldList(parseFields(row.fieldsJson), "alsoOn");
  const tag = principalText({ _tag: "person", personId });
  if (yield* personSeesRecord(orgId, personId, row.recordId).pipe(workFailure)) {
    // Someone who already sees it still goes on it, so the task's card and Activity name them.
    const onIt =
      (row.ownerKind === "person" && row.ownerId === personId) || currentAlsoOn.includes(tag);
    if (onIt || row.ownerKind !== "person") return row;
    return yield* records
      .update(
        orgId,
        writerOf(viewer),
        row.key,
        { fields: { alsoOn: [...currentAlsoOn, tag] } },
        row.rev,
      )
      .pipe(
        Effect.catchIf(
          (err) => err._tag === "AvalonChatError" && err.reason === "not_allowed",
          () => Effect.succeed(row),
        ),
      );
  }
  const privateTask = row.sensitive === 1 || row.inheritedSensitive === 1;
  const shut = yield* privateTaskRefusal(orgId, row, viewer.person.personId);
  // A promise on a private deal stays hidden from them however the task's people change.
  if (row.inheritedSensitive === 1) return yield* shut;
  const updated =
    row.ownerKind === "person" && row.ownerId === personId
      ? row
      : yield* records
          .update(
            orgId,
            writerOf(viewer),
            row.key,
            { fields: { alsoOn: [...new Set([...currentAlsoOn, tag])] } },
            row.rev,
          )
          .pipe(
            Effect.catchIf(
              (err) =>
                privateTask && err._tag === "AvalonChatError" && err.reason === "not_allowed",
              () => Effect.fail(shut),
            ),
          );
  if (!(yield* personSeesRecord(orgId, personId, updated.recordId).pipe(workFailure)))
    return yield* privateTask
      ? shut
      : new AvalonChatError({
          reason: "not_allowed",
          message: "They still can't see this task, so they can't join its chat.",
        });
  return updated;
});

/**
 * Preserve existing discussions. New clients opt into direct chats for pairs; older clients and
 * task-scoped coding keys can only open task groups, never someone's private chat.
 */
export const discuss = Effect.fn("AvalonTaskDiscuss.discuss")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkDiscussInput,
  withPerson?: AvalonGroups["Service"]["withPerson"],
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { orgId } = input;
  if (input.registerId !== undefined) {
    const { AvalonGroups } = yield* Effect.promise(() => import("../chat/AvalonGroups.ts"));
    const groups = yield* Effect.serviceOption(AvalonGroups);
    if (Option.isNone(groups)) return yield* unavailable;
    const recordChat = yield* groups.value.discussRecord(people, input).pipe(workFailure);
    return {
      _tag: "chat" as const,
      chat: recordChat.chat,
      created: recordChat.created,
    } satisfies AvalonWorkDiscussResult;
  }
  const me = viewer.person.personId;
  const records = yield* AvalonRecords;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;

  const row = yield* records.get(orgId, input.key);
  if (row === undefined || row.registerId !== "work") return yield* notFound(input.key);
  if (viewer.teammate && !(yield* personSeesRecord(orgId, me, row.recordId).pipe(workFailure)))
    return yield* notFound(input.key);

  const withPersonId = input.direct?.personId ?? input.withPersonId;
  if (withPersonId !== undefined) {
    if (withPersonId === me)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "Pick a teammate other than yourself to discuss this task with.",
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
    if (!(yield* personSeesRecord(orgId, withPersonId, row.recordId).pipe(workFailure))) {
      if (row.sensitive === 1 || row.inheritedSensitive === 1)
        return yield* yield* privateTaskRefusal(orgId, row, me);
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "They can't see this task. Pick someone who can, or have them added first.",
      });
    }
  }

  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const extraPeople = withPersonId === undefined ? [me] : [me, withPersonId];

  const existing = yield* repo
    .getChatByTask({ orgId, taskRecordId: row.recordId })
    .pipe(Effect.mapError(() => unavailable));

  if (input.direct?.personId !== undefined && Option.isSome(existing))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "This task now has a discussion. Reopen the task to see it.",
    });

  if (Option.isSome(existing)) {
    const wasArchived = existing.value.archivedAt !== null;
    const reopenMembers = wasArchived ? yield* taskPeopleIds(orgId, row, extraPeople) : [];
    const joined: Array<Effect.Success<ReturnType<typeof ensureTaskChatMember>>> = [];
    const current = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const chat = existing.value;
          if (wasArchived) {
            yield* sql`UPDATE avalon_chats SET archived_at = NULL
              WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
            for (const person of reopenMembers) {
              const added = yield* ensureTaskChatMember(repo, chat, person.personId, nowIso);
              if (added !== undefined) joined.push(added);
            }
          } else {
            for (const pid of extraPeople) {
              const added = yield* ensureTaskChatMember(repo, chat, pid, nowIso);
              if (added !== undefined) joined.push(added);
            }
          }
          yield* ensureTaskAgents(repo, hub, chat, row, nowIso, wasArchived);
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
    return {
      _tag: "chat" as const,
      chat: current,
      created: false,
    } satisfies AvalonWorkDiscussResult;
  }

  const members = yield* taskPeopleIds(orgId, row, extraPeople);
  const other = members.find((member) => member.personId !== me);
  const pair = input.direct !== undefined && members.length === 2 && other !== undefined;
  if (input.direct?.personId !== undefined && (!pair || other?.personId !== input.direct.personId))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "The people on this task changed. Reopen the task to see them.",
    });
  if (members.length <= 1 || pair) {
    const task = yield* repo
      .taskRef({ orgId, recordId: row.recordId })
      .pipe(Effect.mapError(() => unavailable));
    if (Option.isNone(task)) return yield* notFound(row.key);
    if (pair) {
      if (withPerson === undefined) return yield* unavailable;
      const chat = yield* withPerson(people, { orgId, personId: other.personId }).pipe(workFailure);
      return {
        _tag: "direct" as const,
        chatId: chat.chatId,
        task: task.value,
      } satisfies AvalonWorkDiscussResult;
    }
    const holder = row.ownerKind === "agent" ? AvalonAgentId.make(row.ownerId) : undefined;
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
      task: task.value,
    } satisfies AvalonWorkDiscussResult;
  }

  const candidateChatId = taskChatIdFor(orgId, row.recordId);

  const result = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* repo.getChatByTask({ orgId, taskRecordId: row.recordId });
        const chat = Option.isSome(before)
          ? before.value
          : yield* repo.createChat({
              orgId,
              chatId: candidateChatId,
              kind: "team_group",
              title: chatTitleOf(row),
              teamId: null,
              directKey: null,
              lastMessageAt: null,
              createdAt: nowIso,
              archivedAt: null,
              leadAgentId: null,
              defaultAnswerer: false,
              taskRecordId: row.recordId,
            });
        const created = Option.isNone(before);
        const addedMembers: Array<
          NonNullable<Effect.Success<ReturnType<typeof ensureTaskChatMember>>>
        > = [];
        for (const person of members) {
          const added = yield* ensureTaskChatMember(repo, chat, person.personId, nowIso);
          if (added !== undefined) addedMembers.push(added);
        }
        yield* ensureTaskAgents(repo, hub, chat, row, nowIso, created);
        // Mark the task chat as shared from seq 1 so any later joins keep full earlier history.
        yield* sql`UPDATE avalon_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
            shared_from_seq = COALESCE(shared_from_seq, 1)
          WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
        if (created) {
          yield* migrateTaskCommentsForRecord(orgId, row.recordId, chat.chatId);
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
    yield* records
      .announce(orgId, [row.recordId])
      .pipe(Effect.catchCause(rereadFailed(orgId, row.recordId)));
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
  } satisfies AvalonWorkDiscussResult;
});

/**
 * Resolves or lazily creates a task's discussion chat for a coding-agent send,
 * including on a 1-person solo task so coding agents can post updates without
 * modifying `discuss()` solo routing.
 */
export const ensureTaskChatForKey = Effect.fn("AvalonTaskDiscuss.ensureForKey")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  key: AvalonWorkDiscussInput["key"],
) {
  const result = yield* discuss(people, { orgId, key });
  if (result._tag === "chat") return result.chat;

  const viewer = yield* viewerOf(people, orgId);
  const me = viewer.person.personId;
  const records = yield* AvalonRecords;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;

  const row = yield* records.get(orgId, key);
  if (row === undefined || row.registerId !== "work") return yield* notFound(key);
  if (viewer.teammate && !(yield* personSeesRecord(orgId, me, row.recordId).pipe(workFailure)))
    return yield* notFound(key);

  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const members = yield* taskPeopleIds(orgId, row, [me]);
  const candidateChatId = taskChatIdFor(orgId, row.recordId);

  const createdResult = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* repo.getChatByTask({ orgId, taskRecordId: row.recordId });
        const chat = Option.isSome(before)
          ? before.value
          : yield* repo.createChat({
              orgId,
              chatId: candidateChatId,
              kind: "team_group",
              title: chatTitleOf(row),
              teamId: null,
              directKey: null,
              lastMessageAt: null,
              createdAt: nowIso,
              archivedAt: null,
              leadAgentId: null,
              defaultAnswerer: false,
              taskRecordId: row.recordId,
            });
        const created = Option.isNone(before);
        if (!created && chat.archivedAt !== null) {
          yield* sql`UPDATE avalon_chats SET archived_at = NULL
            WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
        }
        const addedMembers: Array<
          NonNullable<Effect.Success<ReturnType<typeof ensureTaskChatMember>>>
        > = [];
        for (const person of members) {
          const added = yield* ensureTaskChatMember(repo, chat, person.personId, nowIso);
          if (added !== undefined) addedMembers.push(added);
        }
        yield* sql`UPDATE avalon_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
            shared_from_seq = COALESCE(shared_from_seq, 1)
          WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
        if (created) {
          yield* migrateTaskCommentsForRecord(orgId, row.recordId, chat.chatId);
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
    .pipe(Effect.mapError((err) => (err._tag === "AvalonChatError" ? err : unavailable)));

  if (createdResult.created || createdResult.reopened) {
    yield* hub.publish({ type: "chat.created", orgId, chat: createdResult.chat });
    if (createdResult.created) {
      yield* records
        .announce(orgId, [row.recordId])
        .pipe(Effect.catchCause(rereadFailed(orgId, row.recordId)));
    }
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
 * Resolves a task's discussion chat for a company agent (`avalon_chat_read` / `avalon_chat_post`).
 * Checks that every person the agent's turn acts for can see the task; missing, hidden, and solo
 * tasks all return the same `not_found` error. Posting returns `open`, which (re)opens the chat and
 * joins the agent: run it in the post's gate transaction, so a refusal rolls it back unannounced.
 */
export const planTaskChatForAgent = Effect.fn("AvalonTaskDiscuss.planForAgent")(function* (
  agent: AgentIdentity,
  key: AvalonWorkDiscussInput["key"],
  mode: "read" | "post",
  options?: { readonly actingFor?: ReadonlyArray<AvalonPersonId> },
) {
  const { orgId } = agent;
  const records = yield* AvalonRecords;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;

  const row = yield* records.get(orgId, key);
  if (row === undefined || row.registerId !== "work") return yield* notFound(key);

  const actingPeople = yield* actingPeopleForAgent(agent, options?.actingFor).pipe(
    Effect.mapError(() => unavailable),
  );
  if (actingPeople === null || actingPeople.length === 0) return yield* notFound(key);
  for (const pid of actingPeople) {
    if (!(yield* canHearRecord(orgId, pid, row.recordId).pipe(workFailure))) {
      return yield* notFound(key);
    }
  }

  const existing = yield* repo
    .getChatByTask({ orgId, taskRecordId: row.recordId })
    .pipe(Effect.mapError(() => unavailable));
  const active = Option.isSome(existing) && existing.value.archivedAt === null;

  if (mode === "read") {
    if (active) return { chatId: existing.value.chatId, open: Effect.void };
    // A one-person task has no chat to read; it answers as a missing or hidden one does.
    if ((yield* taskPeopleIds(orgId, row)).length <= 1) return yield* notFound(key);
    return null;
  }

  if (!active && (yield* taskPeopleIds(orgId, row)).length <= 1) return yield* notFound(key);
  const chatId = Option.isSome(existing)
    ? existing.value.chatId
    : taskChatIdFor(orgId, row.recordId);

  const open = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const before = yield* repo.getChatByTask({ orgId, taskRecordId: row.recordId });
    let chat: AvalonChat;
    if (Option.isSome(before) && before.value.archivedAt === null) {
      chat = before.value;
    } else if (Option.isSome(before)) {
      const reopenMembers = yield* taskPeopleIds(orgId, row);
      yield* sql`UPDATE avalon_chats SET archived_at = NULL
        WHERE org_id = ${orgId} AND chat_id = ${before.value.chatId}`;
      for (const person of reopenMembers) {
        yield* ensureTaskChatMember(repo, before.value, person.personId, nowIso);
      }
      yield* ensureTaskAgents(repo, hub, before.value, row, nowIso, true);
      chat = Option.getOrElse(
        yield* repo.getChat({ orgId, chatId: before.value.chatId }),
        () => before.value,
      );
      yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
    } else {
      const members = yield* taskPeopleIds(orgId, row);
      if (members.length <= 1) return yield* notFound(key);
      const target = yield* repo.createChat({
        orgId,
        chatId,
        kind: "team_group",
        title: chatTitleOf(row),
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: nowIso,
        archivedAt: null,
        leadAgentId: null,
        defaultAnswerer: false,
        taskRecordId: row.recordId,
      });
      for (const person of members) {
        yield* ensureTaskChatMember(repo, target, person.personId, nowIso);
      }
      yield* sql`UPDATE avalon_chats SET shared_at = COALESCE(shared_at, ${nowMs}),
          shared_from_seq = COALESCE(shared_from_seq, 1)
        WHERE org_id = ${orgId} AND chat_id = ${target.chatId}`;
      yield* ensureTaskAgents(repo, hub, target, row, nowIso, true);
      yield* migrateTaskCommentsForRecord(orgId, row.recordId, target.chatId);
      chat = Option.getOrElse(yield* repo.getChat({ orgId, chatId: target.chatId }), () => target);
      yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
      yield* sql.afterCommit(
        records
          .announce(orgId, [row.recordId])
          .pipe(Effect.catchCause(rereadFailed(orgId, row.recordId))),
      );
    }

    yield* ensureTaskChatAgent(repo, hub, chat, agent.agentId, nowIso);
  }).pipe(Effect.mapError((err) => (isAvalonChatError(err) ? err : unavailable)));
  return { chatId, open };
});

/** {@link planTaskChatForAgent}, opening the chat at once: for callers past their own checks. */
export const resolveTaskChatForAgent = Effect.fn("AvalonTaskDiscuss.resolveForAgent")(function* (
  agent: AgentIdentity,
  key: AvalonWorkDiscussInput["key"],
  mode: "read" | "post",
  options?: { readonly actingFor?: ReadonlyArray<AvalonPersonId> },
) {
  const plan = yield* planTaskChatForAgent(agent, key, mode, options);
  if (plan === null || mode === "read") return plan?.chatId ?? null;
  const sql = yield* SqlClient.SqlClient;
  yield* sql
    .withTransaction(plan.open)
    .pipe(Effect.mapError((err) => (isAvalonChatError(err) ? err : unavailable)));
  return plan.chatId;
});

/** Syncs a task's linked chat after a record mutation (title, new people, access pruning, live event). */
export const syncTaskChatAfterRecordChange = Effect.fn("AvalonTaskDiscuss.syncAfterRecordChange")(
  function* (orgId: AvalonOrgId, before: RecordRow | undefined, after: RecordRow | undefined) {
    if (after === undefined || after.registerId !== "work") return;
    const repoOpt = yield* Effect.serviceOption(AvalonChatRepository);
    const hubOpt = yield* Effect.serviceOption(AvalonChatHub);
    if (Option.isNone(repoOpt) || Option.isNone(hubOpt)) return;
    const repo = repoOpt.value;
    const hub = hubOpt.value;
    const sql = yield* SqlClient.SqlClient;

    const found = yield* repo.getChatByTask({ orgId, taskRecordId: after.recordId });
    if (Option.isNone(found)) return;

    const chat = found.value;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    const addedMembers: Array<
      NonNullable<Effect.Success<ReturnType<typeof ensureTaskChatMember>>>
    > = [];
    const removedMembers: Array<Effect.Success<ReturnType<typeof repo.getMember>>> = [];
    const resolvedWaiting: Array<Effect.Success<ReturnType<typeof repo.leaveChat>>[number]> = [];

    const updatedChat = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (before?.title !== after.title) {
          yield* repo.updateChat({ orgId, chatId: chat.chatId, title: chatTitleOf(after) });
        }

        // Join new holder and any new alsoOn people automatically, with full earlier history.
        const joinCandidates = new Set<AvalonPersonId>();
        if (after.ownerKind === "person") joinCandidates.add(AvalonPersonId.make(after.ownerId));
        for (const pid of alsoOnPeople(after)) joinCandidates.add(pid);

        if (joinCandidates.size > 0) {
          const active = yield* sql<{ personId: string; ownerLevel: number }>`SELECT
              person_id AS "personId",
              CASE WHEN ${sql.literal(isOwnerLevelSql("avalon_people"))} THEN 1 ELSE 0 END AS "ownerLevel"
            FROM avalon_people
            WHERE org_id = ${orgId} AND removed_at IS NULL
              AND person_id IN ${sql.in([...joinCandidates])}`;
          for (const person of active) {
            const pid = AvalonPersonId.make(person.personId);
            const sees =
              person.ownerLevel === 1 || (yield* personSeesRecord(orgId, pid, after.recordId));
            if (!sees) continue;
            const added = yield* ensureTaskChatMember(repo, chat, pid, nowIso);
            if (added !== undefined) addedMembers.push(added);
          }
        }

        // Ensure new holding or alsoOn agents join, and move automatic routing when holder changes
        // while preserving any explicit "Only when named" or manual answerer override.
        yield* ensureTaskAgents(repo, hub, chat, after, nowIso, false);
        const holderChanged =
          before !== undefined &&
          (before.ownerKind !== after.ownerKind || before.ownerId !== after.ownerId);
        if (holderChanged && chat.defaultAnswerer) {
          const followingPreviousHolder =
            chat.leadAgentId === null ||
            (before.ownerKind === "agent" && chat.leadAgentId === before.ownerId);
          if (followingPreviousHolder) {
            if (after.ownerKind === "agent") {
              const nextAgentId = AvalonAgentId.make(after.ownerId);
              const joined = (yield* repo.listMembers(chat)).some(
                (m) =>
                  m.leftAt === null &&
                  m.principal._tag === "agent" &&
                  m.principal.agentId === nextAgentId,
              );
              if (joined) {
                yield* repo.updateChat({
                  orgId,
                  chatId: chat.chatId,
                  leadAgentId: nextAgentId,
                  defaultAnswerer: true,
                });
              }
            } else if (before.ownerKind === "agent" && chat.leadAgentId === before.ownerId) {
              yield* repo.updateChat({
                orgId,
                chatId: chat.chatId,
                leadAgentId: null,
              });
            }
          }
        }

        // Re-check every current active member (people and member-owned agents) on every edit:
        // losing sight of the task removes them from the task chat immediately.
        const activeMembers = (yield* repo.listMembers(chat)).filter((m) => m.leftAt === null);
        for (const member of activeMembers) {
          let lostSight = false;
          if (member.principal._tag === "person") {
            const pid = member.principal.personId;
            if (!(yield* ownerLevel(orgId, pid))) {
              lostSight = !(yield* personSeesRecord(orgId, pid, after.recordId));
            }
          } else {
            const [agentRow] = yield* sql<{ owner: string }>`SELECT owner_person_id AS owner
              FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${member.principal.agentId} LIMIT 1`;
            if (agentRow === undefined) {
              lostSight = true;
            } else {
              const ownerId = AvalonPersonId.make(agentRow.owner);
              if (!(yield* ownerLevel(orgId, ownerId))) {
                lostSight = !(yield* canHearRecord(orgId, ownerId, after.recordId));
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
    Effect.logWarning("Avalon couldn't sync task chat after task change", cause),
  ),
);

/** Run after the policy write, in its transaction. Never commit a partial revocation. */
export const pruneRecordDiscussAccess = Effect.fn("AvalonTaskDiscuss.pruneRecordAccess")(function* (
  orgId: AvalonOrgId,
  scope: {
    readonly registerId?: string;
    readonly recordId?: string;
    readonly personIds?: readonly string[];
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  if (scope.personIds?.length === 0) return;
  const members = yield* sql<{
    chatId: AvalonChatId;
    memberId: AvalonMemberId;
    personId: AvalonPersonId | null;
    agentId: AvalonAgentId | null;
    wakeupId: AvalonWakeupId | null;
    recordId: string;
  }>`
    SELECT m.chat_id AS "chatId", m.member_id AS "memberId",
      COALESCE(m.person_id, a.owner_person_id) AS "personId",
      m.agent_id AS "agentId", w.wakeup_id AS "wakeupId",
      substr(c.team_id, ${RECORD_CHAT_PREFIX.length + 1}) AS "recordId"
    FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
    LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id AND a.retired_at IS NULL
    LEFT JOIN avalon_wakeups w ON w.org_id = a.org_id AND w.agent_id = a.agent_id
      AND w.status = 'running' AND w.settled_at IS NULL AND EXISTS (
        SELECT 1 FROM avalon_events e WHERE e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
          AND (json_extract(e.json, '$.chatId') = c.chat_id OR json_extract(e.json, '$.origin.chatId') = c.chat_id))
    WHERE c.org_id = ${orgId} AND c.team_id GLOB ${RECORD_CHAT_PREFIX + "*"}
      ${scope.recordId === undefined ? sql`` : sql`AND c.team_id = ${RECORD_CHAT_PREFIX + scope.recordId}`}
      ${
        scope.registerId === undefined
          ? sql``
          : sql`AND EXISTS (SELECT 1 FROM avalon_records r
        WHERE r.org_id = c.org_id AND r.register_id = ${scope.registerId}
          AND r.record_id = substr(c.team_id, ${RECORD_CHAT_PREFIX.length + 1}))`
      }
      ${scope.personIds === undefined ? sql`` : sql`AND (w.wakeup_id IS NOT NULL OR COALESCE(m.person_id, a.owner_person_id) IN ${sql.in(scope.personIds)})`}`;
  if (!members.length) return;
  const repo = yield* Effect.serviceOption(AvalonChatRepository);
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  if (Option.isNone(repo) || Option.isNone(hub)) return yield* unavailable;
  const leftAt = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
  // Resolve shared turns before changing membership: the audience includes current readers.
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
  const changed = new Set<AvalonChatId>();
  const pruned = new Set<AvalonMemberId>();
  for (const [personId, rows] of Map.groupBy(readers, (row) => row.personId)) {
    const allowed =
      personId === null
        ? new Set<string>()
        : yield* visibleRecordDiscussions(
            orgId,
            personId,
            rows.map((row) => row.recordId),
          );
    for (const { chatId, memberId, recordId, agentId } of rows) {
      if (allowed.has(recordId) || pruned.has(memberId)) continue;
      pruned.add(memberId);
      changed.add(chatId);
      if (agentId !== null) {
        const { dropQueued } = yield* Effect.promise(() => import("../chat/AvalonGroups.ts"));
        yield* dropQueued(
          sql,
          yield* Effect.serviceOption(AvalonPresence),
          { orgId, chatId },
          agentId,
        );
        yield* sql`UPDATE avalon_chats SET lead_agent_id = NULL, default_answerer = 0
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
      stop: yield* Effect.serviceOption(AvalonStop),
      presence: yield* Effect.serviceOption(AvalonPresence),
    }).pipe(
      Effect.provideService(AvalonChatRepository, repo.value),
      Effect.provideService(AvalonChatHub, hub.value),
    );
  }
}, workFailure);

/**
 * Removes people from task or invoice chats whose records they can no longer see (when someone is
 * removed from a project, removed from the company, or a project/client becomes private).
 */
export const pruneTaskChatsForLostAccess = Effect.fn("AvalonTaskDiscuss.pruneLostAccess")(
  function* (
    orgId: AvalonOrgId,
    personIds?: ReadonlyArray<AvalonPersonId>,
    invoicesOnly?: "all" | { readonly recordId: string },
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
          invoicesOnly === undefined
            ? sql`(c.task_record_id IS NOT NULL OR c.team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"})`
            : invoicesOnly === "all"
              ? sql`c.team_id GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"}`
              : sql`c.team_id = ${AVALON_INVOICE_CHAT_TEAM_PREFIX + invoicesOnly.recordId}`
        }
        ${
          personIds === undefined
            ? sql``
            : sql`AND COALESCE(m.person_id, a.owner_person_id) IN ${sql.in(personIds)}`
        }`;

    if (memberships.length === 0) return;
    const invoiceGroups = new Set<AvalonChatId>();
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    for (const row of memberships) {
      const pid = AvalonPersonId.make(row.personId);
      const lostAccess =
        row.removedAt !== null ||
        (row.ownerLevel !== 1 &&
          !(yield* sightOf(
            { _tag: "person", orgId, personId: pid },
            row.teamId,
            row.taskRecordId,
          )));
      if (!lostAccess) continue;
      const chatId = AvalonChatId.make(row.chatId);
      const memberId = AvalonMemberId.make(row.memberId);
      const items = yield* repo.leaveChat({ orgId, chatId, memberId, leftAt: nowIso });
      for (const item of items) {
        yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId, item }));
      }
      const removed = yield* repo.getMember({ orgId, memberId });
      if (avalonInvoiceChatRecordId(row.teamId) !== null) invoiceGroups.add(chatId);
      if (Option.isSome(removed)) {
        yield* sql.afterCommit(
          hub.publish({ type: "member.removed", orgId, member: removed.value }),
        );
      }
    }
    // Finish the whole access change before choosing a successor: several people can lose the same invoice.
    for (const chatId of invoiceGroups) {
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

/**
 * Tasks taken away for good (an import undone) take their chats with them, the way a group is
 * deleted: archived, everyone out. Inside the caller's transaction, before the records go.
 */
export const closeTaskChatsOf = Effect.fn("AvalonTaskDiscuss.closeForRemoved")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
) {
  const repoOpt = yield* Effect.serviceOption(AvalonChatRepository);
  const hubOpt = yield* Effect.serviceOption(AvalonChatHub);
  if (Option.isNone(repoOpt) || Option.isNone(hubOpt) || recordIds.length === 0) return;
  const repo = repoOpt.value;
  const hub = hubOpt.value;
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_chats
    WHERE org_id = ${orgId} AND (task_record_id IN ${sql.in(recordIds)}
      OR team_id IN ${sql.in(recordIds.flatMap((id) => [AVALON_INVOICE_CHAT_TEAM_PREFIX + id, RECORD_CHAT_PREFIX + id]))}) AND archived_at IS NULL`;
  if (chats.length === 0) return;
  const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
  for (const row of chats) {
    const chatId = AvalonChatId.make(row.chatId);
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

/** SQL predicate matching AvalonChatRepository's unread count (excluding closed status cards/notices). */
const notStatusLineSql = (sql: SqlClient.SqlClient) =>
  sql`NOT (avalon_messages.body = '' AND EXISTS (SELECT 1 FROM avalon_widgets w
    WHERE w.org_id = avalon_messages.org_id AND w.chat_id = avalon_messages.chat_id
      AND w.message_id = avalon_messages.message_id AND w.closed_at IS NOT NULL))
    AND NOT (avalon_messages.author_kind = 'system' AND EXISTS (SELECT 1 FROM avalon_waiting n
      WHERE n.org_id = avalon_messages.org_id AND n.message_id = avalon_messages.message_id
        AND n.widget_id IS NULL AND n.resolved_at IS NOT NULL))`;

/**
 * Returns the set of task `recordId`s whose linked task chat has at least one unread message from
 * someone else for `personId` (using the exact same read state as Chats).
 */
export const unreadTaskChats = Effect.fn("AvalonTaskDiscuss.unreadTaskChats")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  // CROSS JOIN keeps this order: with many tasks SQLite otherwise reads every company message first.
  const rows = yield* sql<{ recordId: string }>`SELECT DISTINCT c.task_record_id AS "recordId"
    FROM avalon_chats c
    CROSS JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
    CROSS JOIN avalon_messages ON avalon_messages.org_id = c.org_id AND avalon_messages.chat_id = c.chat_id
      AND avalon_messages.status = 'posted' AND avalon_messages.silent = 0
      AND ${notStatusLineSql(sql)}
      AND (avalon_messages.author_member_id IS NULL OR avalon_messages.author_member_id != m.member_id)
      AND ${readableFrom(sql, orgId, sql`COALESCE(m.joined_seq, 0)`)}
      AND avalon_messages.seq > COALESCE((
        SELECT r.last_read_seq FROM avalon_read_state r
        WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = m.member_id
      ), 0)
    WHERE c.org_id = ${orgId} AND c.task_record_id IN ${sql.in(recordIds)}
      AND c.archived_at IS NULL`;
  return new Set(rows.map((r) => r.recordId));
});

/** Latest non-deleted message body sent by each task's holder in the task's linked chat. */
export const lastHolderMessageByTask = Effect.fn("AvalonTaskDiscuss.lastHolderMessageByTask")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId, recordIds: ReadonlyArray<string>) {
    const saidBy = new Map<string, string>();
    if (recordIds.length === 0) return saidBy;
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ recordId: string; body: string }>`SELECT
        c.task_record_id AS "recordId", m.body
      FROM avalon_chats c
      CROSS JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.task_record_id
      CROSS JOIN avalon_messages m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      WHERE c.org_id = ${orgId} AND c.task_record_id IN ${sql.in(recordIds)}
        AND c.archived_at IS NULL
        AND m.status = 'posted' AND m.kind = 'text' AND m.body <> ''
        AND ${visibleToPeople(sql, "m")}
        AND m.seq >= ${taskViewerFloor(sql, sql`m.org_id`, sql`m.chat_id`, personId)}
        AND (
          (r.owner_kind = 'person' AND m.author_kind = 'human' AND m.author_person_id = r.owner_id)
          OR (r.owner_kind = 'agent' AND m.author_kind = 'agent' AND m.author_agent_id = r.owner_id)
        )
      ORDER BY m.seq DESC`;
    for (const row of rows) if (!saidBy.has(row.recordId)) saidBy.set(row.recordId, row.body);
    return saidBy;
  },
);

const previewLine = (body: string, maxLen: number): string => {
  const flat = body.replaceAll(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
};

/**
 * Batch-builds `AvalonTaskDiscussion` summaries (`includeEmpty: false` omits `members` and caps
 * `lastMessage.body` to 140 chars for list rows; `true` includes `members` for task detail).
 */
export const taskDiscussionSummaries = Effect.fn("AvalonTaskDiscuss.summaries")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  rows: ReadonlyArray<RecordRow>,
  options: { readonly includeEmpty: boolean },
) {
  const result = new Map<string, AvalonTaskDiscussion>();
  const taskRows = rows.filter((r) => r.registerId === "work");
  if (taskRows.length === 0) return result;
  const sql = yield* SqlClient.SqlClient;
  const recordIds = taskRows.map((r) => r.recordId);

  const chats = yield* sql<{
    chatId: string;
    recordId: string;
  }>`SELECT chat_id AS "chatId", task_record_id AS "recordId"
    FROM avalon_chats
    WHERE org_id = ${orgId} AND task_record_id IN ${sql.in(recordIds)}
      AND archived_at IS NULL`;

  const chatByRecord = new Map(chats.map((c) => [c.recordId, AvalonChatId.make(c.chatId)]));
  const chatIds = chats.map((c) => c.chatId);

  const unreadByChat = new Map<string, number>();
  const lastByChat = new Map<string, NonNullable<AvalonTaskDiscussion["lastMessage"]>>();
  const membersByChat = new Map<string, Array<AvalonTaskDiscussionMember>>();
  const maxPreviewLen = options.includeEmpty
    ? AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX
    : AVALON_TASK_DISCUSSION_PREVIEW_MAX;

  if (chatIds.length > 0) {
    // 1. Viewer's unread count per task chat.
    const unreads = yield* sql<{ chatId: string; count: number }>`SELECT m.chat_id AS "chatId",
        COUNT(avalon_messages.message_id) AS count
      FROM avalon_chat_members m
      LEFT JOIN avalon_messages ON avalon_messages.org_id = m.org_id AND avalon_messages.chat_id = m.chat_id
        AND avalon_messages.status = 'posted' AND avalon_messages.silent = 0
        AND ${notStatusLineSql(sql)}
        AND (avalon_messages.author_member_id IS NULL OR avalon_messages.author_member_id != m.member_id)
        AND ${readableFrom(sql, orgId, sql`COALESCE(m.joined_seq, 0)`)}
        AND avalon_messages.seq > COALESCE((
          SELECT r.last_read_seq FROM avalon_read_state r
          WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = m.member_id
        ), 0)
      WHERE m.org_id = ${orgId} AND m.person_id = ${personId} AND m.principal_kind = 'person'
        AND m.left_at IS NULL AND m.chat_id IN ${sql.in(chatIds)}
      GROUP BY m.chat_id`;
    for (const u of unreads) unreadByChat.set(u.chatId, u.count);

    // 2. Active members per task chat (only loaded for the task detail screen, never list rows).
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
        FROM avalon_chat_members m
        LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        WHERE m.org_id = ${orgId} AND m.chat_id IN ${sql.in(chatIds)} AND m.left_at IS NULL
        ORDER BY m.joined_at ASC, m.member_id ASC`;
      for (const m of memberRows) {
        const principal: AvalonWorkPrincipal | null =
          m.principalKind === "person" && m.personId !== null
            ? { _tag: "person", personId: AvalonPersonId.make(m.personId) }
            : m.principalKind === "agent" && m.agentId !== null
              ? { _tag: "agent", agentId: AvalonAgentId.make(m.agentId) }
              : null;
        if (principal === null) continue;
        const list = membersByChat.get(m.chatId) ?? [];
        list.push({
          principal,
          name: (m.name?.trim() ||
            (m.principalKind === "agent"
              ? "Agent"
              : "Teammate")) as AvalonTaskDiscussionMember["name"],
        });
        membersByChat.set(m.chatId, list);
      }
    }

    // 3. Latest posted message per task chat.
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
        (SELECT k.label FROM avalon_tasks_keys k
          WHERE k.org_id = m.org_id
            AND m.client_message_id LIKE 'send:key:' || k.session_id || ':%'
          LIMIT 1) AS "keyLabel"
      FROM avalon_messages m
      LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
      LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.author_agent_id
      WHERE m.org_id = ${orgId} AND m.chat_id IN ${sql.in(chatIds)}
        AND m.status = 'posted' AND m.kind = 'text'
        AND ${visibleToPeople(sql, "m")}
        AND m.seq = (
          SELECT MAX(m2.seq) FROM avalon_messages m2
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
      const author: AvalonWorkActor =
        msg.authorKind === "human" && msg.authorPersonId !== null
          ? { _tag: "person", personId: AvalonPersonId.make(msg.authorPersonId) }
          : msg.authorKind === "agent" && msg.authorAgentId !== null
            ? { _tag: "agent", agentId: AvalonAgentId.make(msg.authorAgentId) }
            : { _tag: "system" };
      const codingAgent = isKeySent(msg.clientMessageId)
        ? msg.authorPersonId === personId
          ? msg.keyLabel?.trim() || "Coding agent"
          : AVALON_CODING_AGENT_UNNAMED
        : undefined;
      lastByChat.set(msg.chatId, {
        body: previewLine(msg.body, maxPreviewLen),
        author,
        authorName: (msg.authorName?.trim() || "Avalon Flow") as NonNullable<
          AvalonTaskDiscussion["lastMessage"]
        >["authorName"],
        at: msg.createdAt as NonNullable<AvalonTaskDiscussion["lastMessage"]>["at"],
        attachmentCount,
        ...(attachmentName === undefined
          ? {}
          : {
              attachmentName: attachmentName as NonNullable<
                NonNullable<AvalonTaskDiscussion["lastMessage"]>["attachmentName"]
              >,
            }),
        ...(codingAgent === undefined ? {} : { codingAgent }),
      });
    }
  }

  for (const row of taskRows) {
    const chatId = chatByRecord.get(row.recordId) ?? null;
    if (chatId === null) {
      if (!options.includeEmpty) continue;
      const people = yield* taskPeopleIds(orgId, row);
      result.set(row.recordId, {
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: people.map((p) => ({
          principal: { _tag: "person" as const, personId: p.personId },
          name: p.displayName as AvalonTaskDiscussionMember["name"],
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
