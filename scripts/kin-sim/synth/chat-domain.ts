import {
  KinChatHistoryResult,
  KinChatListEvent,
  KinChatMembersResult,
  KinChatStreamEvent,
  KinMessageId,
  KinPeopleListResult,
  type KinChatSummary,
  type KinMessage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../types.ts";

const decodeList = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(KinChatListEvent)));
const decodePeople = Schema.decodeUnknownSync(Schema.toCodecJson(KinPeopleListResult));
const decodeChat = Schema.decodeUnknownSync(KinChatMembersResult.fields.chat);
const decodeMembers = Schema.decodeUnknownSync(Schema.toCodecJson(KinChatMembersResult));
const encodeList = Schema.encodeSync(Schema.toCodecJson(KinChatListEvent));
const encodeMembers = Schema.encodeSync(Schema.toCodecJson(KinChatMembersResult));
const encodeStream = Schema.encodeSync(Schema.toCodecJson(KinChatStreamEvent));
const encodeHistory = Schema.encodeSync(Schema.toCodecJson(KinChatHistoryResult));
const pageSize = 50;
const prefix = "sim-data-press-ledger";

export const pressId = (seq: number) => KinMessageId.make(`${prefix}-${seq}`);
export const pressNote = (seq: number) => `Press ledger entry ${String(seq).padStart(4, "0")}`;

export function chatDomain(
  chat: KinChatSummary,
  author: KinMessage["author"],
  size: number,
  body = pressNote,
) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 10_000)
    throw new Error("Chat fixture size must be between 1 and 10,000");
  const rows = Array.from({ length: size }, (_, i): KinMessage => ({
    orgId: chat.orgId,
    chatId: chat.chatId,
    messageId: pressId(i + 1),
    seq: i + 1,
    author,
    authorRole: "owner",
    kind: "text",
    body: body(i + 1),
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    editedAt: null,
    createdAt: DateTime.formatIso(
      DateTime.makeUnsafe(Date.parse("2026-10-30T07:00:00.000Z") + 60_000 * i),
    ),
  }));
  function history(beforeSeq: number, limit: number): KinChatHistoryResult {
    if (
      !Number.isSafeInteger(beforeSeq) ||
      beforeSeq < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new Error("Invalid chat history position or page size");
    const right = Math.min(rows.length, beforeSeq - 1);
    const left = Math.max(0, right - limit);
    return { messages: rows.slice(left, right), widgets: [], hasMore: left !== 0 };
  }
  const lastMessage = rows.at(-1)!;
  const { lastPreview: _stalePreview, lastAuthorName: _staleAuthor, ...summary } = chat;
  const head = {
    ...summary,
    lastMessage,
    lastSeq: lastMessage.seq,
    lastMessageAt: lastMessage.createdAt,
    unread: 0,
  };
  const backlog = {
    _tag: "backlog",
    ...history(size + 1, pageSize),
    lastSeq: head.lastSeq,
    readSeq: head.lastSeq,
  } as const;
  const { hasMore: _unused, ...stream } = backlog;
  return { head, stream, history, row: (seq: number) => rows[seq - 1] };
}

const rule = (id: string, method: string, value: unknown, payloadContains?: unknown): SimRule => ({
  id: `data-chat-${id}`,
  match: { method, person: "owner", ...(payloadContains === undefined ? {} : { payloadContains }) },
  action: { kind: "replace", value },
});

export const historyReceipts = (count: number) =>
  Array.from(
    { length: Math.ceil(count / pageSize) - 1 },
    (_, index) => `data-chat-before-${count - (index + 1) * pageSize + 1}`,
  );

export async function installChatDomain(sim: SimHandle, count: number, body = pressNote) {
  const snapshot = decodeList(
    await sim.rpc("owner", "kin.chats.subscribe", { resumeFrom: null }),
  ).find((event) => event._tag === "snapshot");
  if (!snapshot) throw new Error("Missing chat list snapshot");
  const people = decodePeople(await sim.rpc("owner", "kin.people.list"));
  const guest = people.people.find(
    ({ access, personId }) => access === "member" && people.joined.includes(personId),
  );
  if (!guest) throw new Error("Press ledger requires a joined teammate");
  const group = decodeChat(
    await sim.rpc("owner", "kin.groups.create", {
      title: "Press ledger",
      agentIds: [],
      personIds: [guest.personId],
    }),
  );
  const detail = decodeMembers(
    await sim.rpc("owner", "kin.chat.members", { chatId: group.chatId }),
  );
  const member = detail.members.find(
    ({ principal, role }) => principal._tag === "person" && role === "owner",
  );
  if (!member || member.principal._tag !== "person") throw new Error("Missing Press ledger author");
  const fixture = chatDomain(
    { ...group, members: [member], unread: 0, lastMessage: null },
    { _tag: "human", personId: member.principal.personId, memberId: member.memberId },
    count,
    body,
  );
  const chat = {
    ...group,
    lastSeq: fixture.head.lastSeq,
    lastMessageAt: fixture.head.lastMessageAt,
  };
  const match = { chatId: group.chatId };
  const rules = [
    rule(
      "list",
      "kin.chats.subscribe",
      encodeList({
        ...snapshot,
        chats: [fixture.head, ...snapshot.chats],
      }),
    ),
    rule("detail", "kin.chat.members", encodeMembers({ ...detail, chat }), match),
    rule("stream", "kin.chat.subscribe", encodeStream(fixture.stream), match),
    rule("read-mark", "kin.messages.markRead", {}, match),
  ];
  for (let beforeSeq = count - pageSize + 1; beforeSeq > 1; beforeSeq -= pageSize)
    rules.push(
      rule(
        `before-${beforeSeq}`,
        "kin.chat.history",
        encodeHistory(fixture.history(beforeSeq, pageSize)),
        { ...match, beforeSeq, limit: pageSize },
      ),
    );
  await sim.setRules(rules);
  return group.chatId;
}
