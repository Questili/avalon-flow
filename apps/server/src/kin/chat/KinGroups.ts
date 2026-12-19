import { canManageGroup, teammateWipeBlock } from "./sharing.ts";
import { kinStopRule } from "../lead/groupStop.ts";
import {
  discussionRecordId,
  personCanReadChat,
  RECORD_CHAT_PREFIX,
  sightOf,
  taskChatRoleFor,
} from "./memberAccess.ts";
import { afterPersonLeft } from "./groupOwner.ts";
import {
  KIN_COMPANY_CHAT_TEAM_ID,
  KIN_INVOICE_CHAT_TEAM_PREFIX,
  kinInvoiceChatRecordId,
  KinAgentId,
  KinChatError,
  KinChatId,
  KinChatsCreateGroupInput,
  KinGroupRenameInput,
  kinIsPeopleChat,
  kinPeopleChatTeamId,
  KinMemberId,
  KinWakeupId,
  type KinChat,
  type KinChatMember,
  type KinChatMembersInput,
  type KinChatMembersResult,
  type KinChatWorkingResult,
  type KinChatsWithPersonInput,
  type KinGroupAddMemberInput,
  type KinGroupDeleteInput,
  type KinGroupRemoveMemberInput,
  type KinGroupSetCompanyInput,
  type KinGroupSetCompanyResult,
  type KinGroupSetLeadInput,
  type KinOrgId,
  type KinPersonId,
  type KinPrincipal,
  type KinWorkDiscussInput,
  type KinWorkDiscussResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { shortHash } from "../shortHash.ts";
import { cutText, oneLine } from "../text.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import {
  finishPersonJoin,
  freezeMovedCard,
  onPersonJoined,
  settleCards,
} from "../lead/ChatSharing.ts";
import { KinStop } from "../lead/KinStop.ts";
import { liveLead } from "../lead/orgLeads.ts";
import { invoiceReaders } from "../work/teamView.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { putOnTask, syncTaskChatHistoryFloor } from "../work/taskDiscuss.ts";
import * as Reach from "../lead/Reach.ts";
import { holds } from "../people/handoverRows.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { KinPresence, syncQueued } from "../reply/KinPresence.ts";
import * as Hub from "./KinChatHub.ts";
import * as Repository from "./KinChatRepository.ts";
import { KinIdentity, type PersonIdentity } from "./KinIdentity.ts";

type Viewers = ReadonlyArray<PersonIdentity>;
type GroupError = Repository.RepositoryError;

/**
 * Groups: a chat of people with any mix of agents. Anyone makes one and runs it; who may change
 * who is in it, who answers and what it is called is `canManageGroup`'s; everyone in it may read
 * who is there. The RPC handlers, and any later caller, go through these methods.
 */
export class KinGroups extends Context.Service<
  KinGroups,
  {
    readonly discussRecord: (
      caller: Viewers,
      input: KinWorkDiscussInput,
    ) => Effect.Effect<Extract<KinWorkDiscussResult, { _tag: "chat" }>, GroupError>;
    readonly discussInvoice: (
      caller: Viewers,
      input: KinWorkDiscussInput,
    ) => Effect.Effect<Extract<KinWorkDiscussResult, { _tag: "chat" }>, GroupError>;
    readonly create: (
      caller: Viewers,
      input: KinChatsCreateGroupInput,
    ) => Effect.Effect<KinChat, GroupError>;
    /**
     * The caller's chat with one teammate, made the first time: anyone may start one with anyone
     * still on the team. Only the two of them are in it, and nobody else reads it.
     */
    readonly withPerson: (
      caller: Viewers,
      input: KinChatsWithPersonInput,
    ) => Effect.Effect<KinChat, GroupError>;
    /** The chat and everyone who is or was in it, by name. Any current member may ask. */
    readonly members: (
      caller: Viewers,
      input: KinChatMembersInput,
    ) => Effect.Effect<KinChatMembersResult, GroupError>;
    /** What the chat's messages were handed to other agents for, while queued or running. */
    readonly working: (
      caller: Viewers,
      input: KinChatMembersInput,
    ) => Effect.Effect<KinChatWorkingResult, GroupError>;
    readonly addMember: (
      caller: Viewers,
      input: KinGroupAddMemberInput,
    ) => Effect.Effect<KinChatMember, GroupError>;
    readonly removeMember: (
      caller: Viewers,
      input: KinGroupRemoveMemberInput,
    ) => Effect.Effect<void, GroupError>;
    readonly setLead: (
      caller: Viewers,
      input: KinGroupSetLeadInput,
    ) => Effect.Effect<KinChat, GroupError>;
    readonly rename: (
      caller: Viewers,
      input: KinGroupRenameInput,
    ) => Effect.Effect<KinChat, GroupError>;
    /** Ends the group for everyone: nobody reads or posts in it afterwards. */
    readonly remove: (
      caller: Viewers,
      input: KinGroupDeleteInput,
    ) => Effect.Effect<void, GroupError>;
    /**
     * The company chat: on, one group with everyone on the team and the owner's agents, the picked
     * one answering; off, its agents leave and its history stays readable. On again reopens it.
     */
    readonly setCompany: (
      caller: Viewers,
      input: KinGroupSetCompanyInput,
    ) => Effect.Effect<KinGroupSetCompanyResult, GroupError>;
    /** Someone let onto the team joins the company chat while it is on. Run in their accept. */
    readonly joinCompany: (
      orgId: KinOrgId,
      personId: KinPersonId,
    ) => Effect.Effect<void, GroupError>;
  }
>()("t3/kin/chat/KinGroups") {}

const decodeCreate = Schema.decodeEffect(KinChatsCreateGroupInput);
const decodeRename = Schema.decodeEffect(KinGroupRenameInput);
const decodeChatId = Schema.decodeEffect(KinChatId);
const decodeMemberId = Schema.decodeEffect(KinMemberId);
const notFound = new KinChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const ownerOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only the person who runs this group or an owner in it can change it.",
});
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const CHAT_EVENT_TAGS = ["chat.message", "widget.action", "chat.reaction"] as const;
const COMPANY_OFF = `${KIN_COMPANY_CHAT_TEAM_ID}:off`;
const COMPANY_TITLE = "Company chat";

/** The company chat while it is on, and who answers there by default. */
export const companyChatOf = Effect.fn("KinGroups.companyChatOf")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ chatId: KinChatId; leadAgentId: KinAgentId | null }>`
    SELECT chat_id AS "chatId", lead_agent_id AS "leadAgentId" FROM kin_chats
    WHERE org_id = ${orgId} AND kind = 'team_group' AND archived_at IS NULL
      AND team_id = ${KIN_COMPANY_CHAT_TEAM_ID}
    ORDER BY created_at DESC LIMIT 1`.pipe(
    Effect.mapError(toPersistenceSqlError("KinGroups.companyChatOf")),
  );
  return row ?? null;
});

/** A lead no longer hears a chat it left: what was queued for it there never runs. */
export const dropQueued = Effect.fn("KinGroups.dropQueued")(function* (
  sql: SqlClient.SqlClient,
  presence: Option.Option<KinPresence["Service"]>,
  chat: Pick<KinChat, "orgId" | "chatId">,
  agentId?: KinAgentId,
) {
  const dropped = yield* sql<{ agentId: string }>`
      UPDATE kin_events SET state = 'expired'
      WHERE org_id = ${chat.orgId} AND state = 'queued' AND tag IN ${sql.in(CHAT_EVENT_TAGS)}
        AND json_extract(json, '$.chatId') = ${chat.chatId}
        AND (${agentId ?? null} IS NULL OR agent_id = ${agentId ?? null})
      RETURNING agent_id AS "agentId"`.pipe(
    Effect.mapError(toPersistenceSqlError("KinGroups.dropQueued")),
  );
  if (Option.isNone(presence)) return;
  const line = presence.value;
  yield* sql.afterCommit(
    Effect.forEach(
      new Set(dropped.map((row) => row.agentId)),
      (id) =>
        syncQueued(line, chat.orgId, KinAgentId.make(id)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      { discard: true },
    ),
  );
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.KinChatRepository;
  const hub = yield* Hub.KinChatHub;
  const identity = yield* KinIdentity;
  const { owner } = identity;
  const presence = yield* Effect.serviceOption(KinPresence);
  const stop = yield* Effect.serviceOption(KinStop);
  const records = yield* Effect.serviceOption(KinRecords);
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql
      .withTransaction(effect)
      .pipe(
        Effect.mapError((cause) =>
          SqlError.isSqlError(cause)
            ? toPersistenceSqlError("KinGroups.transaction")(cause)
            : cause,
        ),
      );
  const query =
    (operation: string) =>
    <A>(effect: Effect.Effect<A, SqlError.SqlError>) =>
      effect.pipe(Effect.mapError(toPersistenceSqlError(operation)));

  /** The owner or a co-owner: who makes and runs groups. */
  const isOwner = (person: PersonIdentity) =>
    person.orgId === owner.orgId
      ? ownerLevel(person.orgId, person.personId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("KinGroups.isOwner")),
        )
      : Effect.succeed(false);

  /** The caller's own membership of a chat they can read; one they cannot read does not exist. */
  const memberOf = Effect.fn("KinGroups.memberOf")(function* (caller: Viewers, chatId: KinChatId) {
    for (const person of caller) {
      if (
        !(yield* personCanReadChat(person.orgId, person.personId, chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        continue;
      const chat = yield* repo.getChat({ orgId: person.orgId, chatId });
      if (Option.isNone(chat)) continue;
      const member = yield* repo.activeMember({
        orgId: person.orgId,
        chatId,
        principal: { _tag: "person", personId: person.personId },
      });
      if (Option.isNone(member)) continue;
      const recordId = discussionRecordId(chat.value.teamId);
      if (recordId === null) return { person, chat: chat.value, member: member.value };
      if (Option.isNone(records)) return yield* notFound;
      const row = yield* records.value.getById(person.orgId, recordId);
      if (!row) return yield* notFound;
      const recordRef = { registerId: row.registerId, key: row.key, title: row.title };
      return { person, chat: { ...chat.value, recordRef }, member: member.value };
    }
    return yield* notFound;
  });

  /** A group the caller runs (`canManageGroup`). Read from stored rows only. */
  const ownedGroup = Effect.fn("KinGroups.ownedGroup")(function* (
    caller: Viewers,
    chatId: KinChatId,
  ) {
    const found = yield* memberOf(caller, chatId);
    if (found.chat.kind === "direct" || kinIsPeopleChat(found.chat))
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "A direct chat stays between the two of you. Make a group instead.",
      });
    if (
      !(yield* query("KinGroups.manage")(
        canManageGroup(found.chat, found.person.personId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      ))
    )
      return yield* ownerOnly;
    return found;
  });

  /** A live lead the owner made or was given: the only agents a group takes. */
  const ownersLead = Effect.fn("KinGroups.ownersLead")(function* (
    orgId: KinOrgId,
    agentId: KinAgentId,
  ) {
    const rows = yield* query("KinGroups.ownersLead")(sql<{ agentId: string }>`
      SELECT l.agent_id AS "agentId" FROM kin_leads l
      JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId} AND a.role = 'lead'
        AND a.retired_at IS NULL AND a.owner_person_id = ${owner.personId}
      ORDER BY l.agent_id`);
    if (rows.length === 0) return yield* notFound;
  });

  /** A teammate puts in a group only an agent or person they may message themselves (`Reach`). */
  const mayAdd = Effect.fn("KinGroups.mayAdd")(function* (
    person: PersonIdentity,
    principal: KinPrincipal,
  ) {
    if (yield* isOwner(person)) return;
    const reach = yield* query("KinGroups.mayAdd")(
      Reach.mayReach(
        person.orgId,
        Reach.person(person.personId),
        principal._tag === "agent"
          ? Reach.agent(principal.agentId)
          : Reach.person(principal.personId),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    );
    if (reach === "restricted")
      return yield* new KinChatError({
        reason: "not_allowed",
        message:
          principal._tag === "agent"
            ? "You can't message that agent here, so you can't add it to a group."
            : "You can't message that person here, so you can't add them to a group.",
      });
    if (reach !== "allowed") return yield* notFound;
  });
  const party = (principal: KinPrincipal) =>
    principal._tag === "agent" ? Reach.agent(principal.agentId) : Reach.person(principal.personId);
  /**
   * And no pair the owner kept apart ends up together by a teammate's hand, through whoever is
   * already there: `principal` against each of `alongside`.
   */
  const mayJoin = Effect.fn("KinGroups.mayJoin")(function* (
    person: PersonIdentity,
    principal: KinPrincipal,
    alongside: ReadonlyArray<KinPrincipal>,
    allowSelf = false,
  ) {
    if (!allowSelf || principal._tag !== "person" || principal.personId !== person.personId)
      yield* mayAdd(person, principal);
    if (yield* isOwner(person)) return;
    for (const other of alongside) {
      const reach = yield* query("KinGroups.mayJoin")(
        Reach.mayReach(person.orgId, party(other), party(principal)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      );
      if (reach === "restricted")
        return yield* new KinChatError({
          reason: "not_allowed",
          message:
            "Someone in this group can't message them here, so they can't be in it together.",
        });
    }
  });

  const join = Effect.fn("KinGroups.join")(function* (
    chat: KinChat,
    principal: KinPrincipal,
    role: KinChatMember["role"],
    joinedAt: KinChatMember["joinedAt"],
    showEarlier?: boolean,
    showEarlierBy?: KinMemberId,
  ) {
    return yield* repo.addMember({
      orgId: chat.orgId,
      chatId: chat.chatId,
      memberId: yield* decodeMemberId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
      principal,
      role,
      joinedAt,
      leftAt: null,
      mutedUntil: null,
      ...(showEarlier === undefined ? {} : { showEarlier }),
      ...(showEarlierBy === undefined ? {} : { showEarlierBy }),
    });
  });

  /**
   * In the join's transaction (`onPersonJoined`): no turn that may hold the owner's context, or
   * read the chat before it was shared, continues once someone else can read it. Unanswered asks
   * below the new reader's history floor expire and the chat gets one plain line.
   */
  const shareWith = Effect.fn("KinGroups.shareWith")(function* (
    chat: Pick<KinChat, "orgId" | "chatId" | "teamId">,
    personId: string,
  ) {
    const shared = yield* query("KinGroups.shareWith")(
      onPersonJoined({ orgId: chat.orgId, chatId: chat.chatId, personId }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    );
    // Expiring an unanswered ask would post a private notice in the main Finance chat.
    if (kinInvoiceChatRecordId(chat.teamId) !== null && shared.stopped.length > 0)
      return yield* invalid(
        "Wait for Finance to finish or stop its reply, then invite them again.",
      );
    const withChat = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        SqlClient.SqlClient | Repository.KinChatRepository | Hub.KinChatHub
      >,
    ) =>
      effect.pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(Repository.KinChatRepository, repo),
        Effect.provideService(Hub.KinChatHub, hub),
      );
    yield* withChat(settleCards(chat)).pipe(
      Effect.catchTags({
        SqlError: (cause) => Effect.fail(toPersistenceSqlError("KinGroups.settleCards")(cause)),
      }),
    );
    for (const task of shared.moved)
      yield* withChat(
        freezeMovedCard({
          orgId: chat.orgId,
          chatId: chat.chatId,
          threadId: task.threadId,
          leadName: task.leadName,
        }),
      ).pipe(
        Effect.catchTags({
          SqlError: (cause) => Effect.fail(toPersistenceSqlError("KinGroups.freezeCard")(cause)),
        }),
      );
    yield* finishPersonJoin(chat, shared, {
      identity,
      repo,
      hub,
      ...(Option.isSome(stop) ? { stop: stop.value } : {}),
      ...(Option.isSome(presence) ? { presence: presence.value } : {}),
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  });

  /** Tells everyone still in the chat that who is in it, its name or its lead changed. */
  const changed = (member: KinChatMember) =>
    hub.publish({ type: "member.updated", orgId: member.orgId, chatId: member.chatId, member });

  /** Puts a lead or person in a group, or back in it; one already there stays as they are. */
  const admit = Effect.fn("KinGroups.admit")(function* (
    chat: KinChat,
    principal: KinPrincipal,
    showEarlier?: boolean,
    by?: Viewers,
    showEarlierBy?: KinMemberId,
  ) {
    if (principal._tag === "agent") yield* ownersLead(chat.orgId, principal.agentId);
    else if (Option.isNone(yield* repo.getPerson({ orgId: chat.orgId, ...principal })))
      return yield* notFound;
    const record = discussionRecordId(chat.teamId) !== null;
    if (record) {
      // ownersLead above restricts agent invitations to this owner's own leads.
      const personId = principal._tag === "person" ? principal.personId : owner.personId;
      if (
        !(yield* sightOf({ _tag: "person", orgId: chat.orgId, personId }, chat.teamId, null).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "Only people who can read the full record can join its discussion.",
        });
    }
    const rows = yield* repo.listMembers(chat);
    const adder = by?.find((entry) => entry.orgId === chat.orgId);
    if (adder !== undefined)
      yield* mayJoin(
        adder,
        principal,
        rows.filter((row) => row.leftAt === null).map((row) => row.principal),
        record,
      );
    // Someone added to a task's chat goes on the task, as Discuss does and the add form says.
    // An agent here is the owner's (`ownersLead`), and the owner sees every task.
    const putOn =
      chat.task !== undefined && principal._tag === "person" ? principal.personId : undefined;
    const earlier = rows.find((row) =>
      row.principal._tag === "person"
        ? principal._tag === "person" && row.principal.personId === principal.personId
        : principal._tag === "agent" && row.principal.agentId === principal.agentId,
    );
    if (earlier !== undefined && earlier.leftAt === null) return earlier;
    const joinedAt = yield* now;
    const role =
      record && principal._tag === "person"
        ? yield* taskChatRoleFor(chat.orgId, rows, principal.personId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          )
        : "member";
    const member =
      earlier === undefined
        ? yield* join(chat, principal, role, joinedAt, showEarlier, showEarlierBy)
        : // Someone who was here before keeps their member id, so their old messages stay theirs.
          yield* repo.addMember({
            ...earlier,
            role,
            joinedAt,
            leftAt: null,
            ...(showEarlier === undefined ? {} : { showEarlier }),
            ...(showEarlierBy === undefined ? {} : { showEarlierBy }),
          });
    if (putOn !== undefined) {
      const task = chat.task;
      if (by === undefined || Option.isNone(records) || task === undefined)
        return yield* new KinChatError({
          reason: "unavailable",
          message: "Avalon Flow is unavailable.",
        });
      const recordsService = records.value;
      const row = yield* recordsService.get(chat.orgId, task.key);
      if (row === undefined) return yield* notFound;
      yield* syncTaskChatHistoryFloor(sql, {
        orgId: chat.orgId,
        chatId: chat.chatId,
        memberId: member.memberId,
        personId: putOn,
      }).pipe(
        Effect.mapError((cause) =>
          SqlError.isSqlError(cause)
            ? toPersistenceSqlError("KinGroups.syncTaskChatHistoryFloor")(cause)
            : cause,
        ),
      );
      yield* putOnTask(by, chat.orgId, row, putOn).pipe(
        Effect.provideService(KinRecords, recordsService),
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(KinIdentity, identity),
      );
    }
    if (principal._tag === "person") yield* shareWith(chat, principal.personId);
    if (
      principal._tag === "agent" &&
      (chat.leadAgentId ?? null) === null &&
      chat.defaultAnswerer !== false
    )
      yield* repo.updateChat({
        orgId: chat.orgId,
        chatId: chat.chatId,
        leadAgentId: principal.agentId,
      });
    yield* record ? sql.afterCommit(changed(member)) : changed(member);
    return member;
  });

  /** Takes a member out of a group; a lead leaving hands the group to the lead in it longest. */
  const dismiss = Effect.fn("KinGroups.dismiss")(function* (chat: KinChat, member: KinChatMember) {
    const { principal } = member;
    for (const item of yield* repo.leaveChat({ ...member, leftAt: yield* now }))
      yield* hub.publish({ type: "waiting.updated", orgId: chat.orgId, item });
    if (principal._tag === "agent") {
      yield* dropQueued(sql, presence, chat, principal.agentId);
      if (chat.leadAgentId === principal.agentId && chat.defaultAnswerer !== false) {
        // The group still needs someone to answer: the lead who has been in it longest.
        const [next] = yield* query("KinGroups.nextLead")(sql<{ agentId: string }>`
          SELECT m.agent_id AS "agentId" FROM kin_chat_members m
          JOIN kin_leads l ON l.org_id = m.org_id AND l.agent_id = m.agent_id
          JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
          WHERE m.org_id = ${chat.orgId} AND m.chat_id = ${chat.chatId}
            AND m.principal_kind = 'agent' AND m.left_at IS NULL AND a.retired_at IS NULL
          ORDER BY m.joined_at, m.rowid LIMIT 1`);
        yield* repo.updateChat({
          orgId: chat.orgId,
          chatId: chat.chatId,
          leadAgentId: next === undefined ? null : KinAgentId.make(next.agentId),
        });
      }
    }
    const removed = yield* repo.getMember(member);
    if (Option.isNone(removed)) return yield* notFound;
    yield* hub.publish({ type: "member.removed", orgId: chat.orgId, member: removed.value });
  });

  /** The org's company chat, on or off, newest first; none until the owner first turns it on. */
  const companyChat = Effect.fn("KinGroups.companyChat")(function* (orgId: KinOrgId) {
    const [row] = yield* query("KinGroups.companyChat")(sql<{ chatId: string }>`
      SELECT chat_id AS "chatId" FROM kin_chats
      WHERE org_id = ${orgId} AND kind = 'team_group' AND archived_at IS NULL
        AND team_id IN (${KIN_COMPANY_CHAT_TEAM_ID}, ${COMPANY_OFF})
      ORDER BY team_id = ${KIN_COMPANY_CHAT_TEAM_ID} DESC, created_at DESC LIMIT 1`);
    if (row === undefined) return undefined;
    const chat = yield* repo.getChat({ orgId, chatId: KinChatId.make(row.chatId) });
    return Option.getOrUndefined(chat);
  });

  const markCompany = (chat: KinChat, teamId: string) =>
    query("KinGroups.markCompany")(sql`UPDATE kin_chats SET team_id = ${teamId}
      WHERE org_id = ${chat.orgId} AND chat_id = ${chat.chatId}`);

  const create = Effect.fn("KinGroups.create")(function* (
    caller: Viewers,
    raw: KinChatsCreateGroupInput,
    teamId: string | null = null,
  ) {
    const input = yield* decodeCreate(raw).pipe(
      Effect.mapError(() => invalid("A group needs a name.")),
    );
    // Anyone in the company makes a group, and runs it as its `owner` member.
    const person = caller.find((entry) => entry.orgId === input.orgId);
    if (person === undefined) return yield* notFound;
    const agentIds = [...new Set(input.agentIds)];
    const personIds = [...new Set(input.personIds)].filter((id) => id !== person.personId);
    if (agentIds.length + personIds.length === 0)
      return yield* invalid("Add at least one agent or person.");
    for (const agentId of agentIds) {
      yield* ownersLead(input.orgId, agentId);
      yield* mayAdd(person, { _tag: "agent", agentId });
    }
    if (
      input.leadAgentId !== undefined &&
      input.leadAgentId !== null &&
      !agentIds.includes(input.leadAgentId)
    )
      return yield* invalid("The default answerer must be one of the group's agents.");
    for (const personId of personIds) {
      if (Option.isNone(yield* repo.getPerson({ orgId: input.orgId, personId })))
        return yield* notFound;
      yield* mayAdd(person, { _tag: "person", personId });
    }
    // Every pair that ends up in it together, not only each with its maker.
    const joining: ReadonlyArray<KinPrincipal> = [
      ...agentIds.map((agentId) => ({ _tag: "agent" as const, agentId })),
      ...personIds.map((personId) => ({ _tag: "person" as const, personId })),
    ];
    for (const [index, principal] of joining.entries())
      yield* mayJoin(person, principal, joining.slice(0, index));
    const createdAt = yield* now;
    const defaultAnswerer = input.leadAgentId !== null;
    const leadAgentId = input.leadAgentId !== undefined ? input.leadAgentId : (agentIds[0] ?? null);
    const chat = yield* repo.createChat({
      orgId: input.orgId,
      chatId: yield* decodeChatId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
      kind: "team_group",
      directKey: null,
      title: input.title,
      teamId,
      lastMessageAt: null,
      createdAt,
      archivedAt: null,
      leadAgentId,
      ...(defaultAnswerer ? {} : { defaultAnswerer: false }),
    });
    // A group made below the owner level is that teammate's to run (`canManageGroup`).
    if (!(yield* isOwner(person)))
      yield* query(
        "KinGroups.create",
      )(sql`UPDATE kin_chats SET made_by_teammate_id = ${person.personId}
          WHERE org_id = ${chat.orgId} AND chat_id = ${chat.chatId}`);
    yield* join(chat, { _tag: "person", personId: person.personId }, "owner", createdAt);
    for (const agentId of agentIds)
      yield* join(chat, { _tag: "agent", agentId }, "member", createdAt);
    for (const personId of personIds)
      yield* join(chat, { _tag: "person", personId }, "member", createdAt);
    yield* hub.publish({ type: "chat.created", orgId: chat.orgId, chat });
    return chat;
  }, transaction);

  const readers = (orgId: KinOrgId, recordId: string, personId?: KinPersonId) =>
    query("KinGroups.invoiceReaders")(
      invoiceReaders(orgId, [recordId], personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    );

  return KinGroups.of({
    create,

    discussRecord: Effect.fn("KinGroups.discussRecord")(function* (caller, input) {
      const { orgId, key, registerId } = input;
      const person = caller.find((entry) => entry.orgId === orgId);
      if (!person || !registerId || input.direct || input.invoice || Option.isNone(records))
        return yield* notFound;
      const row = yield* records.value.get(orgId, key);
      if (!row || row.registerId !== registerId) return yield* notFound;
      const teamId = RECORD_CHAT_PREFIX + row.recordId;
      if (
        !(yield* sightOf(person, teamId, null).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* notFound;
      const chatId = KinChatId.make(`record-chat-${shortHash(`${orgId}:${row.recordId}`, 24)}`);
      const before = yield* repo.getChat({ orgId, chatId });
      const stored = Option.isSome(before)
        ? before.value
        : yield* repo.createChat({
            orgId,
            chatId,
            teamId,
            kind: "team_group",
            title: row.title.trim().slice(0, 120) || key,
            directKey: null,
            lastMessageAt: null,
            createdAt: yield* now,
            archivedAt: null,
            leadAgentId: null,
            defaultAnswerer: false,
          });
      if (stored.teamId !== teamId) return yield* notFound;
      if (stored.archivedAt !== null)
        yield* query("KinGroups.reopenRecord")(
          sql`UPDATE kin_chats SET archived_at = NULL WHERE org_id = ${orgId} AND chat_id = ${chatId}`,
        );
      const chat = {
        ...stored,
        archivedAt: null,
        recordRef: { registerId, key, title: row.title },
      };
      const created = Option.isNone(before);
      if (created || stored.archivedAt !== null)
        yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
      yield* admit(chat, { _tag: "person", personId: person.personId }, false, caller);
      if (input.withPersonId && input.withPersonId !== person.personId)
        yield* admit(chat, { _tag: "person", personId: input.withPersonId }, false, caller);
      return { _tag: "chat" as const, chat, created };
    }, transaction),

    discussInvoice: Effect.fn("KinGroups.discussInvoice")(function* (caller, input) {
      const { orgId, key } = input;
      const person = caller.find((entry) => entry.orgId === orgId);
      if (person === undefined || Option.isNone(records)) return yield* notFound;
      const row = yield* records.value.get(orgId, key);
      if (
        row?.registerId !== "invoices" ||
        (yield* readers(orgId, row.recordId, person.personId)).length === 0
      )
        return yield* notFound;
      if (input.withPersonId !== undefined || input.registerId !== undefined)
        return yield* invalid("Invite invoice readers from the discussion after opening it.");
      // Another reader can start their own discussion but never discover or enter this one.
      const teamId = KIN_INVOICE_CHAT_TEAM_PREFIX + row.recordId;
      const [held] = yield* query("KinGroups.invoiceDiscussion")(sql<{ chatId: KinChatId }>`
        SELECT c.chat_id AS "chatId" FROM kin_chats c
        JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
        WHERE c.org_id = ${orgId} AND c.kind = 'team_group' AND c.team_id = ${teamId}
          AND c.archived_at IS NULL AND m.person_id = ${person.personId} AND m.left_at IS NULL
        ORDER BY m.role = 'owner' DESC, c.created_at DESC, c.chat_id LIMIT 1`);
      if (held !== undefined) {
        const chat = yield* repo.getChat({ orgId, chatId: held.chatId });
        if (Option.isNone(chat)) return yield* notFound;
        return { _tag: "chat" as const, chat: chat.value, created: false };
      }
      const finance = yield* query("KinGroups.finance")(
        liveLead(sql, orgId, { prefer: "finance" }),
      );
      if (finance?.domain !== "finance")
        return yield* invalid("Add Finance to the team to discuss this invoice.");
      const chat = yield* create(
        caller,
        {
          orgId,
          title: `Invoice ${key}`,
          agentIds: [finance.agentId],
          personIds: [],
        },
        teamId,
      );
      return { _tag: "chat" as const, chat, created: true };
    }, transaction),

    withPerson: Effect.fn("KinGroups.withPerson")(function* (caller, input) {
      const person = caller.find((entry) => entry.orgId === input.orgId);
      if (person === undefined) return yield* notFound;
      if (input.personId === person.personId)
        return yield* invalid("Pick a teammate other than yourself.");
      const [other] = yield* query("KinGroups.withPerson")(sql<{ name: string }>`
        SELECT display_name AS name FROM kin_people
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND removed_at IS NULL`);
      if (other === undefined) return yield* notFound;
      const reach = yield* query("KinGroups.withPerson")(
        Reach.mayReach(
          input.orgId,
          Reach.person(person.personId),
          Reach.person(input.personId),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      );
      if (reach === "restricted")
        return yield* new KinChatError({
          reason: "not_allowed",
          message: `You and ${other.name} can't message each other here.`,
        });
      if (reach !== "allowed") return yield* notFound;
      const teamId = kinPeopleChatTeamId(person.personId, input.personId);
      const [held] = yield* query("KinGroups.withPerson")(sql<{ chatId: string }>`
        SELECT chat_id AS "chatId" FROM kin_chats
        WHERE org_id = ${input.orgId} AND kind = 'team_group' AND team_id = ${teamId}
          AND archived_at IS NULL
        ORDER BY created_at LIMIT 1`);
      const pair = [person.personId, input.personId] as const;
      if (held !== undefined) {
        const chat = yield* repo.getChat({
          orgId: input.orgId,
          chatId: KinChatId.make(held.chatId),
        });
        if (Option.isNone(chat)) return yield* notFound;
        // Either of them taken off the team and let back on is in it again, with their history.
        const rows = yield* repo.listMembers(chat.value);
        for (const personId of pair) {
          const row = rows.find(
            (member) =>
              member.principal._tag === "person" && member.principal.personId === personId,
          );
          if (row !== undefined && row.leftAt === null) continue;
          const joinedAt = yield* now;
          const member =
            row === undefined
              ? yield* join(chat.value, { _tag: "person", personId }, "member", joinedAt)
              : yield* repo.addMember({ ...row, joinedAt, leftAt: null });
          yield* changed(member);
        }
        return chat.value;
      }
      const createdAt = yield* now;
      const chat = yield* repo.createChat({
        orgId: input.orgId,
        chatId: yield* decodeChatId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
        kind: "team_group",
        directKey: null,
        title: null,
        teamId,
        lastMessageAt: null,
        createdAt,
        archivedAt: null,
        leadAgentId: null,
      });
      // Neither holds the chat's owner role: nobody may add a third person or rename it.
      for (const personId of pair)
        yield* join(chat, { _tag: "person", personId }, "member", createdAt);
      yield* hub.publish({ type: "chat.created", orgId: chat.orgId, chat });
      return chat;
    }, transaction),

    setCompany: Effect.fn("KinGroups.setCompany")(function* (caller, input) {
      const person = caller.find((entry) => entry.orgId === input.orgId);
      if (person === undefined) return yield* notFound;
      if (
        person.orgId !== owner.orgId ||
        !(yield* holds(person.orgId, person.personId, "agents").pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* ownerOnly;
      const found = yield* companyChat(input.orgId);
      if (input.leadAgentId === null) {
        if (found === undefined) return { chat: null };
        yield* markCompany(found, COMPANY_OFF);
        // Nobody answers there any more; the people stay, so its history stays readable.
        for (const member of yield* repo.listMembers(found))
          if (member.principal._tag === "agent" && member.leftAt === null)
            yield* dismiss(found, member);
        const off = yield* repo.updateChat({
          orgId: found.orgId,
          chatId: found.chatId,
          leadAgentId: null,
        });
        const owners = yield* repo.activeMember({
          ...found,
          principal: { _tag: "person", personId: person.personId },
        });
        if (Option.isSome(owners)) yield* changed(owners.value);
        return { chat: off };
      }
      const leadAgentId = input.leadAgentId;
      yield* ownersLead(input.orgId, leadAgentId);
      const agents = yield* query("KinGroups.companyAgents")(sql<{ agentId: KinAgentId }>`
        SELECT l.agent_id AS "agentId" FROM kin_leads l
        JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        WHERE l.org_id = ${input.orgId} AND a.role = 'lead' AND a.retired_at IS NULL
          AND a.owner_person_id = ${owner.personId}
        ORDER BY a.created_at, l.agent_id`);
      const people = yield* query("KinGroups.companyPeople")(sql<{ personId: KinPersonId }>`
        SELECT DISTINCT b.person_id AS "personId" FROM kin_session_bindings b
        WHERE b.org_id = ${input.orgId} AND b.revoked_at IS NULL
          AND b.person_id <> ${person.personId}
        ORDER BY b.person_id`);
      const createdAt = yield* now;
      const chat =
        found ??
        (yield* repo.createChat({
          orgId: input.orgId,
          chatId: yield* decodeChatId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie),
          kind: "team_group",
          directKey: null,
          title: COMPANY_TITLE,
          teamId: KIN_COMPANY_CHAT_TEAM_ID,
          lastMessageAt: null,
          createdAt,
          archivedAt: null,
          leadAgentId,
        }));
      if (found === undefined)
        yield* join(chat, { _tag: "person", personId: person.personId }, "owner", createdAt);
      const reopened = found !== undefined && found.teamId !== KIN_COMPANY_CHAT_TEAM_ID;
      if (found === undefined || reopened) {
        yield* markCompany(chat, KIN_COMPANY_CHAT_TEAM_ID);
        // Every agent the owner has, so a question finds its agent in the room; he removes any.
        for (const { agentId } of agents) yield* admit(chat, { _tag: "agent", agentId });
      } else yield* admit(chat, { _tag: "agent", agentId: leadAgentId });
      for (const { personId } of people) yield* admit(chat, { _tag: "person", personId });
      const updated = yield* repo.updateChat({
        orgId: chat.orgId,
        chatId: chat.chatId,
        leadAgentId,
      });
      if (found === undefined)
        yield* hub.publish({ type: "chat.created", orgId: chat.orgId, chat: updated });
      else {
        const owners = yield* repo.activeMember({
          ...chat,
          principal: { _tag: "person", personId: person.personId },
        });
        if (Option.isSome(owners)) yield* changed(owners.value);
      }
      return { chat: updated };
    }, transaction),

    joinCompany: Effect.fn("KinGroups.joinCompany")(function* (orgId, personId) {
      const chat = yield* companyChat(orgId);
      if (chat === undefined || chat.teamId !== KIN_COMPANY_CHAT_TEAM_ID) return;
      yield* admit(chat, { _tag: "person", personId });
    }, transaction),

    working: Effect.fn("KinGroups.working")(function* (caller, input) {
      const { person, chat } = yield* memberOf(caller, input.chatId);
      const rows = yield* query("KinGroups.working")(sql<{
        agentId: string;
        toChatId: string | null;
        wakeupId: string | null;
        since: number;
        body: string;
        inTarget: number;
      }>`SELECT h.to_agent_id AS "agentId", h.to_chat_id AS "toChatId",
          w.wakeup_id AS "wakeupId", COALESCE(w.started_at, e.queued_at) AS "since",
          m.body AS "body",
          EXISTS (SELECT 1 FROM kin_chat_members cm WHERE cm.org_id = h.org_id
            AND cm.chat_id = h.to_chat_id AND cm.principal_kind = 'person'
            AND cm.person_id = ${person.personId} AND cm.left_at IS NULL) AS "inTarget"
        FROM kin_handoffs h
        JOIN kin_messages m ON m.org_id = h.org_id AND m.message_id = h.message_id
        JOIN kin_events e ON e.org_id = h.org_id AND e.event_id = h.event_id
        LEFT JOIN kin_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
          AND w.status = 'running'
        WHERE h.org_id = ${chat.orgId} AND m.chat_id = ${chat.chatId}
          AND m.author_kind = 'human' AND m.status = 'posted'
          AND (h.to_chat_id IS NULL OR h.to_chat_id <> m.chat_id)
          AND (e.state = 'queued' OR (e.state = 'claimed' AND w.wakeup_id IS NOT NULL))
        ORDER BY "since", h.message_id`);
      return {
        handoffs: rows.map((row) => ({
          agentId: KinAgentId.make(row.agentId),
          chatId: row.toChatId !== null && row.inTarget === 1 ? KinChatId.make(row.toChatId) : null,
          wakeupId: row.wakeupId === null ? null : KinWakeupId.make(row.wakeupId),
          state: row.wakeupId === null ? ("queued" as const) : ("running" as const),
          asked: cutText(oneLine(row.body), 80, { trimEnd: true }),
          since: DateTime.formatIso(DateTime.makeUnsafe(row.since)),
        })),
      };
    }),

    members: Effect.fn("KinGroups.members")(function* (caller, input) {
      const { chat, person } = yield* memberOf(caller, input.chatId);
      const canManage = yield* query("KinGroups.manage")(
        canManageGroup(chat, person.personId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      );
      const canClear =
        canManage &&
        (yield* query("KinGroups.manage")(
          canManageGroup(chat, person.personId, "clear").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        )) &&
        (yield* query("KinGroups.manage")(
          teammateWipeBlock(chat, person.personId, "clear").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        )) === undefined;
      const canDelete =
        canManage &&
        chat.task === undefined &&
        (yield* query("KinGroups.manage")(
          teammateWipeBlock(chat, person.personId, "delete").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        )) === undefined;
      const canStopAgents = yield* kinStopRule({
        orgId: chat.orgId,
        personId: person.personId,
        target: { chatId: chat.chatId },
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      const members = yield* repo.listMembers(chat);
      const people = new Map(
        (yield* repo.listPeople(chat)).map((row) => [row.personId as string, row.displayName]),
      );
      const agents = new Map(
        (yield* repo.listAgents(chat)).map((row) => [row.agentId as string, row.displayName]),
      );
      // The owner, then the leads, then the people; within each, who joined first, then by name.
      const rank = (member: KinChatMember) =>
        member.role === "owner" ? 0 : member.principal._tag === "agent" ? 1 : 2;
      // removeMember refuses a teammate taking out an owner-level person; the sheet hides that Remove.
      const keptIn: Array<KinMemberId> = [];
      if (canManage && !(yield* isOwner(person)))
        for (const member of members)
          if (
            member.leftAt === null &&
            member.principal._tag === "person" &&
            (yield* isOwner({ ...person, personId: member.principal.personId }))
          )
            keptIn.push(member.memberId);
      const invoiceId = kinInvoiceChatRecordId(chat.teamId);
      if (invoiceId !== null) {
        for (const member of members)
          if (member.principal._tag === "agent") keptIn.push(member.memberId);
      }
      return {
        chat,
        ...(invoiceId === null
          ? {}
          : {
              invoiceReaders: canManage
                ? (yield* readers(chat.orgId, invoiceId)).map((entry) => entry.personId)
                : [],
            }),
        canManage,
        canClear,
        canDelete,
        keptIn,
        canStopAgents: canStopAgents === "allowed" || canStopAgents === "own_turns",
        members: members
          .flatMap((member) => {
            const displayName =
              member.principal._tag === "person"
                ? people.get(member.principal.personId)
                : agents.get(member.principal.agentId);
            return displayName === undefined ? [] : [{ ...member, displayName }];
          })
          .toSorted(
            (a, b) =>
              rank(a) - rank(b) ||
              a.joinedAt.localeCompare(b.joinedAt) ||
              a.displayName.localeCompare(b.displayName),
          ),
      };
    }),

    addMember: Effect.fn("KinGroups.addMember")(function* (caller, input) {
      const { chat, member: chooser } = yield* ownedGroup(caller, input.chatId);
      const invoiceId = kinInvoiceChatRecordId(chat.teamId);
      if (invoiceId !== null) {
        if (
          input.principal._tag !== "person" ||
          (yield* readers(chat.orgId, invoiceId, input.principal.personId)).length === 0
        )
          return yield* new KinChatError({
            reason: "not_allowed",
            message: "Only people who can already read this invoice can join its discussion.",
          });
        return yield* admit(chat, input.principal, false, caller, chooser.memberId);
      }
      return yield* admit(chat, input.principal, input.showEarlier, caller, chooser.memberId);
    }, transaction),

    removeMember: Effect.fn("KinGroups.removeMember")(function* (caller, input) {
      const { chat, member: ownerMember } = yield* ownedGroup(caller, input.chatId);
      const member = yield* repo.getMember({ orgId: chat.orgId, memberId: input.memberId });
      if (Option.isNone(member) || member.value.chatId !== chat.chatId) return yield* notFound;
      if (member.value.leftAt !== null) return;
      // An owner or co-owner leaves only by their own hand or another owner-level person's.
      const { principal: out } = member.value;
      if (out._tag === "agent" && kinInvoiceChatRecordId(chat.teamId) !== null)
        return yield* invalid("Finance stays in this invoice discussion.");
      const by = caller.find((entry) => entry.orgId === chat.orgId);
      if (
        out._tag === "person" &&
        by !== undefined &&
        out.personId !== by.personId &&
        !(yield* isOwner(by)) &&
        (yield* isOwner({ ...by, personId: out.personId }))
      )
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "Only an owner can take another owner out of a group.",
        });
      if (chat.task !== undefined) {
        const { principal } = member.value;
        const held = yield* query("KinGroups.holdsTask")(sql`SELECT 1 FROM kin_chats c
          JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.task_record_id
          WHERE c.org_id = ${chat.orgId} AND c.chat_id = ${chat.chatId}
            AND r.owner_kind = ${principal._tag}
            AND r.owner_id = ${principal._tag === "person" ? principal.personId : principal.agentId}
          LIMIT 1`);
        if (held.length > 0)
          return yield* new KinChatError({
            reason: "not_allowed",
            message: "They hold this task, so they stay in its chat. Hand the task over first.",
          });
      }
      if (member.value.role === "owner" && chat.task !== undefined)
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "The owner stays in a task's chat.",
        });
      yield* dismiss(chat, member.value);
      // The role passes on if its holder left; with no person left, the group closes.
      if (member.value.principal._tag === "person")
        yield* afterPersonLeft(chat.orgId, chat.chatId, yield* now, { stop, presence }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(Repository.KinChatRepository, repo),
          Effect.provideService(Hub.KinChatHub, hub),
        );
      // Those who stay hear it as a change by an active member: a departed one reads as their own exit.
      yield* changed(ownerMember);
    }, transaction),

    setLead: Effect.fn("KinGroups.setLead")(function* (caller, input) {
      const { chat, member } = yield* ownedGroup(caller, input.chatId);
      if (input.agentId === null) {
        if ((chat.leadAgentId ?? null) === null && chat.defaultAnswerer === false) return chat;
        const updated = yield* repo.updateChat({
          orgId: chat.orgId,
          chatId: chat.chatId,
          leadAgentId: null,
          defaultAnswerer: false,
        });
        yield* changed(member);
        return chat.recordRef ? { ...updated, recordRef: chat.recordRef } : updated;
      }
      yield* ownersLead(chat.orgId, input.agentId);
      const lead = yield* repo.activeMember({
        ...chat,
        principal: { _tag: "agent", agentId: input.agentId },
      });
      if (Option.isNone(lead)) return yield* invalid("That agent isn't in this group.");
      if (chat.leadAgentId === input.agentId && chat.defaultAnswerer !== false) return chat;
      const updated = yield* repo.updateChat({
        orgId: chat.orgId,
        chatId: chat.chatId,
        leadAgentId: input.agentId,
        defaultAnswerer: true,
      });
      yield* changed(member);
      return chat.recordRef ? { ...updated, recordRef: chat.recordRef } : updated;
    }, transaction),

    rename: Effect.fn("KinGroups.rename")(function* (caller, raw) {
      const input = yield* decodeRename(raw).pipe(
        Effect.mapError(() => invalid("A group needs a name.")),
      );
      const { chat, member } = yield* ownedGroup(caller, input.chatId);
      if (chat.task !== undefined)
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "A task's chat takes the task's name. Rename the task instead.",
        });
      if (chat.title === input.title) return chat;
      const updated = yield* repo.updateChat({
        orgId: chat.orgId,
        chatId: chat.chatId,
        title: input.title,
      });
      yield* changed(member);
      return chat.recordRef ? { ...updated, recordRef: chat.recordRef } : updated;
    }, transaction),

    remove: Effect.fn("KinGroups.remove")(function* (caller, input) {
      const { chat, person } = yield* ownedGroup(caller, input.chatId);
      if (chat.task !== undefined)
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "A task's chat lasts as long as the task does.",
        });
      // As with taking someone out: a teammate never closes a group on an owner or co-owner.
      const blocked = yield* query("KinGroups.remove")(
        teammateWipeBlock(chat, person.personId, "delete").pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      );
      if (blocked !== undefined)
        return yield* new KinChatError({ reason: "not_allowed", message: blocked });
      const at = yield* now;
      yield* repo.updateChat({ orgId: chat.orgId, chatId: chat.chatId, archivedAt: at });
      yield* dropQueued(sql, presence, chat);
      for (const member of yield* repo.listMembers(chat)) {
        if (member.leftAt !== null) continue;
        for (const item of yield* repo.leaveChat({ ...member, leftAt: at }))
          yield* hub.publish({ type: "waiting.updated", orgId: chat.orgId, item });
        yield* hub.publish({
          type: "member.removed",
          orgId: chat.orgId,
          member: { ...member, leftAt: at },
        });
      }
    }, transaction),
  });
});

export const layer = Layer.effect(KinGroups, make);
