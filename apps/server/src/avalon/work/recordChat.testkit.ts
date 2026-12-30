import {
  AvalonChatId,
  AvalonMemberId,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { taskChatRoleFor } from "../chat/memberAccess.ts";
import { chatsShownTo, RECORD_CHAT_NAME } from "../chat/recordChat.ts";
import {
  recordParticipantIds,
  resolveRecordForViewer,
  type SpaceRecordRef,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { syncTaskChatHistoryFloor } from "./taskDiscuss.ts";

/** The chat about a record with everyone on it, `person` and `also`, as `person` is shown it. */
export const openRecordChat = Effect.fn("test.openRecordChat")(function* (
  person: PersonIdentity,
  input: {
    readonly orgId: AvalonOrgId;
    readonly record: SpaceRecordRef | string;
    readonly also?: ReadonlyArray<AvalonPersonId>;
  },
) {
  const { orgId } = input;
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const now = yield* Clock.currentTimeMillis;
  const joinedAt = DateTime.formatIso(DateTime.makeUnsafe(now));
  const rec = yield* resolveRecordForViewer(
    orgId,
    yield* whoFor(orgId, person.personId),
    input.record,
  );
  if (rec === undefined) return yield* Effect.die("the person can't open this record");
  const held = yield* repo.getChatByTask({ orgId, taskRecordId: rec.id });
  if (Option.isSome(held)) return (yield* chatsShownTo(orgId, person.personId, [held.value]))[0]!;
  const chat = yield* repo.createChat({
    orgId,
    chatId: AvalonChatId.make(`task-chat-${rec.id}`),
    kind: "team_group",
    title: RECORD_CHAT_NAME,
    teamId: null,
    directKey: null,
    lastMessageAt: null,
    createdAt: joinedAt,
    archivedAt: null,
    leadAgentId: null,
    defaultAnswerer: false,
    taskRecordId: rec.id,
  });
  yield* sql`UPDATE avalon_chats SET shared_at = ${now}, shared_from_seq = 1
    WHERE org_id = ${orgId} AND chat_id = ${chat.chatId}`;
  const people = yield* sql<{ id: AvalonPersonId }>`SELECT person_id AS id FROM avalon_people
    WHERE org_id = ${orgId} AND person_id IN ${sql.in([
      ...recordParticipantIds(rec.cKind, rec.row),
      person.personId,
      ...(input.also ?? []),
    ])} ORDER BY person_id`;
  for (const { id: personId } of people) {
    const { memberId } = yield* repo.addMember({
      orgId,
      chatId: chat.chatId,
      memberId: AvalonMemberId.make(`${chat.chatId}:${personId}`),
      principal: { _tag: "person", personId },
      role: yield* taskChatRoleFor(orgId, yield* repo.listMembers(chat), personId),
      joinedAt,
      leftAt: null,
      mutedUntil: null,
      preserveHistory: true,
    });
    yield* syncTaskChatHistoryFloor(sql, { orgId, chatId: chat.chatId, memberId, personId });
  }
  const opened = Option.getOrThrow(yield* repo.getChat(chat));
  return (yield* chatsShownTo(orgId, person.personId, [opened]))[0]!;
});
