import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonPersonId,
  type AvalonMessageId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { personCanReadChat } from "../chat/memberAccess.ts";
import { ownsAgent } from "../people/AvalonAccess.ts";
import { privateDirectChat } from "../scheduled/personal.ts";
import * as LeadAccess from "./LeadAccess.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "./orgLeads.ts";
import * as Reach from "./Reach.ts";

export const noticeExcerpt = (body: string) => {
  const clean = body.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  const chars = Array.from(clean);
  return chars.length > 60 ? `${chars.slice(0, 59).join("").trimEnd()}…` : clean;
};

/**
 * Picks the live lead whose private chat with `personId` should receive an unanswered notice about
 * `sourceChatId`: the group's answerer (else another live agent in that group, in speaker order)
 * when reachable, else the company's Chief of staff (else the first live lead), else undefined.
 */
const choosePrivateNoticeAgent = Effect.fn("AvalonPrivateNotice.chooseAgent")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly sourceChatId: AvalonChatId;
  readonly personId: AvalonPersonId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, sourceChatId, personId } = input;
  const [recipient] = yield* sql`SELECT 1 FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  if (recipient === undefined) return undefined;
  const candidates = yield* sql<{ agentId: string; ownerPersonId: string }>`
    SELECT a.agent_id AS "agentId", a.owner_person_id AS "ownerPersonId"
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      AND a.role = 'lead' AND a.retired_at IS NULL
    LEFT JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = ${sourceChatId}
    LEFT JOIN avalon_chat_members m ON m.org_id = l.org_id AND m.chat_id = ${sourceChatId}
      AND m.principal_kind = 'agent' AND m.agent_id = l.agent_id AND m.left_at IS NULL
    WHERE l.org_id = ${orgId}
    ORDER BY
      CASE WHEN m.member_id IS NOT NULL THEN 0 ELSE 1 END,
      CASE WHEN m.member_id IS NOT NULL AND a.agent_id = c.lead_agent_id THEN 0 ELSE 1 END,
      CASE WHEN m.member_id IS NOT NULL THEN m.joined_at END,
      CASE WHEN m.member_id IS NOT NULL THEN m.rowid END,
      CASE WHEN l.domain = ${CHIEF_OF_STAFF_DOMAIN} THEN 0 ELSE 1 END,
      a.created_at, l.agent_id`;
  for (const row of candidates) {
    const agentId = AvalonAgentId.make(row.agentId);
    if (
      yield* Reach.reaches(orgId, Reach.person(personId), Reach.agent(agentId)).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      )
    )
      return { agentId, ownerPersonId: AvalonPersonId.make(row.ownerPersonId) };
  }
  return undefined;
});

/**
 * Finds or creates `personId`'s private direct chat with the chosen notice lead for `sourceChatId`,
 * inside the caller's transaction. Returns `undefined` if `personId` is removed or may reach no
 * live lead.
 */
const ensurePrivateNoticeChat = Effect.fn("AvalonPrivateNotice.ensureChat")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly sourceChatId: AvalonChatId;
  readonly personId: AvalonPersonId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const { orgId, personId } = input;
  const chosen = yield* choosePrivateNoticeAgent(input);
  if (chosen === undefined) return undefined;
  const directKey = LeadAccess.directKey(personId, chosen.agentId);
  const [existing] = yield* sql<{ chatId: string }>`
    SELECT chat_id AS "chatId" FROM avalon_chats
    WHERE org_id = ${orgId} AND kind = 'direct' AND archived_at IS NULL
      AND direct_key = ${directKey}
    ORDER BY created_at LIMIT 1`;
  const now = DateTime.formatIso(yield* DateTime.now);
  const own = ownsAgent(chosen, personId);
  const role = own ? ("owner" as const) : ("member" as const);
  if (existing !== undefined) {
    const chatId = AvalonChatId.make(existing.chatId);
    if (yield* privateDirectChat(sql, orgId, chatId, personId, chosen.agentId)) return chatId;
    const members = yield* repo.listMembers({ orgId, chatId });
    const mine = members.find(
      (member) => member.principal._tag === "person" && member.principal.personId === personId,
    );
    const otherPeople = members.some(
      (member) =>
        member.leftAt === null &&
        ((member.principal._tag === "person" && member.principal.personId !== personId) ||
          (member.principal._tag === "agent" && member.principal.agentId !== chosen.agentId)),
    );
    if (mine === undefined || otherPeople) return undefined;
    if (mine.leftAt !== null) {
      const rejoined = yield* repo.addMember({
        ...mine,
        role,
        joinedAt: now,
        leftAt: null,
        mutedUntil: null,
      });
      yield* sql.afterCommit(
        hub.publish({ type: "member.updated", orgId, chatId, member: rejoined }),
      );
    }
    return chatId;
  }
  const chatId = AvalonChatId.make(SecureRandom.uuidV4Unsafe());
  const chat = yield* repo.createChat({
    orgId,
    chatId,
    kind: "direct",
    directKey,
    title: null,
    teamId: null,
    lastMessageAt: null,
    createdAt: now,
    archivedAt: null,
  });
  if (chat.chatId !== chatId) {
    return (yield* privateDirectChat(sql, orgId, chat.chatId, personId, chosen.agentId))
      ? chat.chatId
      : undefined;
  }
  for (const principal of [
    { _tag: "person" as const, personId },
    { _tag: "agent" as const, agentId: chosen.agentId },
  ]) {
    yield* repo.addMember({
      orgId,
      chatId: chat.chatId,
      memberId: AvalonMemberId.make(SecureRandom.uuidV4Unsafe()),
      principal,
      role: principal._tag === "person" ? role : "member",
      joinedAt: now,
      leftAt: null,
      mutedUntil: null,
    });
  }
  yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat }));
  return chat.chatId;
});

/**
 * Posts one deduplicated system notice to `sourceChatId` (direct) or `personId`'s private direct
 * chat with the chosen notice lead (group), recording a block when no live lead is reachable.
 */
export const postPrivateNotice = Effect.fn("AvalonPrivateNotice.post")(function* <
  E = never,
>(input: {
  readonly orgId: AvalonOrgId;
  readonly sourceChatId: AvalonChatId;
  readonly isGroup: boolean;
  readonly personId: AvalonPersonId;
  readonly messageId: AvalonMessageId | ((targetChatId: AvalonChatId) => AvalonMessageId);
  readonly body: string;
  readonly replyTo?: AvalonMessageId | null;
  readonly recordBlock?: boolean;
  readonly allowTarget?: (targetChatId: AvalonChatId) => Effect.Effect<boolean, E>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  if (
    !(yield* personCanReadChat(input.orgId, input.personId, input.sourceChatId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    ))
  )
    return false;
  if (
    typeof input.messageId !== "function" &&
    Option.isSome(yield* repo.getMessage({ orgId: input.orgId, messageId: input.messageId }))
  )
    return false;
  const targetChatId = input.isGroup
    ? yield* ensurePrivateNoticeChat({
        orgId: input.orgId,
        sourceChatId: input.sourceChatId,
        personId: input.personId,
      })
    : input.sourceChatId;
  if (targetChatId === undefined) {
    if (input.recordBlock !== false) {
      yield* AvalonBlocks.record({
        orgId: input.orgId,
        personId: input.personId,
        chatId: input.sourceChatId,
        attempted: "notice",
        place: "teammate",
        rule: "wake.reach",
      });
    }
    return false;
  }
  if (input.allowTarget !== undefined && !(yield* input.allowTarget(targetChatId))) return false;
  const messageId =
    typeof input.messageId === "function" ? input.messageId(targetChatId) : input.messageId;
  if (
    typeof input.messageId === "function" &&
    Option.isSome(yield* repo.getMessage({ orgId: input.orgId, messageId }))
  )
    return false;
  const message = yield* repo.insertMessage({
    orgId: input.orgId,
    chatId: targetChatId,
    audience: "chat",
    messageId,
    author: { _tag: "system" },
    kind: "system",
    body: input.body,
    intent: null,
    mentions: [],
    replyTo: targetChatId === input.sourceChatId ? (input.replyTo ?? null) : null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: DateTime.formatIso(yield* DateTime.now),
    editedAt: null,
  });
  yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId: input.orgId, message }));
  return true;
});
