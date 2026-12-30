import { AvalonChatId, AvalonMessageId, type AvalonMessage } from "@t3tools/contracts/avalonChat";
import type { AvalonSearchInput, AvalonSearchMessageHit } from "@t3tools/contracts/avalonDocs";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import { STORED_UPDATE_PREFIX } from "../reply/turnVoice.ts";
import { chatName } from "../tasksKey/chat.ts";
import { workFailure } from "../work/recordRows.ts";
import { oneLine } from "../text.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import type { PersonIdentity } from "./AvalonIdentity.ts";
import { visibleChatsForPerson } from "./memberAccess.ts";
import { chatsShownTo } from "./recordChat.ts";
import { personReads } from "./sharing.ts";

type Candidate = { chatId: string; messageId: string; seq: number; at: string };

const HITS = 20;
const BATCH = 50;
// At most 200 candidates, each re-read through `history`: one search's work stays bounded.
const BATCHES = 4;
const EXCERPT = 140;

// SQLite's lower() folds only A–Z, so a word with other letters also matches as Title and UPPER.
const casings = (word: string) => {
  if (/^[\u0000-\u007f]*$/u.test(word)) return [word];
  const [first = "", ...rest] = Array.from(word);
  return [...new Set([word, first.toUpperCase() + rest.join(""), word.toUpperCase()])];
};

/** Words of two or more characters, each of which a message must hold. */
const wordsOf = (text: string) =>
  [
    ...new Set(
      text
        .toLowerCase()
        .split(/\s+/u)
        .filter((word) => word.length >= 2),
    ),
  ].slice(0, 8);

const holdsAll = (text: string, words: ReadonlyArray<string>) => {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
};

const excerptOf = (text: string, words: ReadonlyArray<string>) => {
  const plain = oneLine(text);
  if (plain.length <= EXCERPT) return plain;
  const lower = plain.toLowerCase();
  const at = Math.min(...words.map((word) => lower.indexOf(word)).filter((index) => index >= 0));
  const start = at <= 40 ? 0 : plain.lastIndexOf(" ", at - 40) + 1;
  const cut = Math.min(plain.length, start + EXCERPT);
  const space = cut === plain.length ? -1 : plain.lastIndexOf(" ", cut);
  const end = space > at ? space : cut;
  return `${start > 0 ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
};

// The chat feed drops these host lines and a turn's progress updates (`avalonChatFeed.ts`).
const HOST_LINES = [STORED_ID.handoff, STORED_ID.handoffBack, STORED_ID.retrying];

/** Words a person could find again by opening the chat: text people or agents posted. */
const findable = (message: AvalonMessage) =>
  message.kind === "text" &&
  message.status === "posted" &&
  message.withdrawn === undefined &&
  message.author._tag !== "system" &&
  message.progress !== true &&
  !HOST_LINES.some((prefix) => message.messageId.startsWith(prefix));

/**
 * Chat messages for `avalon.search`, newest first. Stored text only picks candidates, from chats
 * `visibleChatsForPerson` lets them open; each is then read through `AvalonChatService.history`, the
 * chat's own read for this person, and matched and cut from what that returns, so a message or part
 * they would not be shown neither matches nor counts. Candidates are read on SQLite's readers.
 */
const readMatches = Effect.fn("AvalonChatSearch.messages")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonSearchInput,
  take: number,
) {
  const readers = people.filter((person) => person.orgId === input.orgId);
  const reader = readers[0];
  const words = wordsOf(input.text);
  if (reader === undefined || words.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  // Only narrows: chats this person could open now, so rows `history` would refuse cost nothing.
  const joined = yield* sql<{ chatId: AvalonChatId }>`SELECT DISTINCT m.chat_id AS "chatId"
      FROM avalon_chat_members m
      JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.archived_at IS NULL
      JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id AND p.removed_at IS NULL
      WHERE m.org_id = ${input.orgId} AND m.principal_kind = 'person'
        AND m.person_id = ${reader.personId} AND m.left_at IS NULL`.pipe(NodeSqliteClient.readOnly);
  const readable = yield* visibleChatsForPerson(
    reader,
    joined.map((row) => row.chatId),
  ).pipe(NodeSqliteClient.readOnly);
  if (readable.size === 0) return [];
  const found: Array<{ readonly message: AvalonMessage; readonly chatId: AvalonChatId }> = [];
  let after: { readonly at: string; readonly id: string } | null = input.messageCursor ?? null;
  for (let batch = 0; batch < BATCHES && found.length < take; batch++) {
    const rows: ReadonlyArray<Candidate> =
      yield* sql<Candidate>`SELECT chat_id AS "chatId", message_id AS "messageId", seq, created_at AS at
          FROM avalon_messages
          WHERE org_id = ${input.orgId} AND chat_id IN ${sql.in([...readable])}
            AND kind = 'text' AND status = 'posted' AND widget_id IS NULL
            AND withdrawn_json IS NULL AND author_kind IN ('human', 'agent')
            AND (client_message_id IS NULL
              OR substr(client_message_id, 1, ${STORED_UPDATE_PREFIX.length}) <> ${STORED_UPDATE_PREFIX})
            AND ${sql.and(HOST_LINES.map((prefix) => sql`substr(message_id, 1, ${prefix.length}) <> ${prefix}`))}
            AND ${sql.and(words.map((word) => sql.or(casings(word).map((form, at) => (at === 0 ? sql`instr(lower(body), ${form}) > 0` : sql`instr(body, ${form}) > 0`)))))}
            AND ${personReads(sql, reader.personId)}
            ${after === null ? sql`` : sql`AND (created_at < ${after.at} OR (created_at = ${after.at} AND message_id < ${after.id}))`}
          ORDER BY created_at DESC, message_id DESC LIMIT ${BATCH}`.pipe(NodeSqliteClient.readOnly);
    const byChat = Map.groupBy(rows, (row) => row.chatId);
    const shown = new Map<string, AvalonMessage>();
    for (const [chatId, inChat] of byChat) {
      const page = yield* chats
        .history(
          readers,
          {
            chatId: AvalonChatId.make(chatId),
            beforeSeq: Math.max(...inChat.map((row) => row.seq)) + 1,
            limit: inChat.length,
          },
          inChat.map((row) => AvalonMessageId.make(row.messageId)),
        )
        .pipe(
          Effect.catchTags({
            // A chat they can't read now: what history refuses is no hit, and no error.
            AvalonChatError: (error) =>
              error.reason === "not_found" || error.reason === "not_allowed"
                ? Effect.succeed(null)
                : Effect.fail(error),
          }),
        );
      for (const message of page?.messages ?? []) shown.set(message.messageId, message);
    }
    for (const row of rows) {
      const message = shown.get(row.messageId);
      if (message !== undefined && findable(message) && holdsAll(message.body, words))
        found.push({ message, chatId: message.chatId });
      if (found.length === take) break;
    }
    if (rows.length < BATCH) break;
    const last = rows.at(-1)!;
    after = { at: last.at, id: last.messageId };
  }
  const names = new Map<string, string>();
  const chatIds = [...new Set(found.map((one) => one.chatId))];
  const stored = chatIds.length === 0 ? [] : yield* repo.listChats({ orgId: input.orgId, chatIds });
  for (const chat of yield* chatsShownTo(input.orgId, reader.personId, stored)) {
    const members = yield* repo.listMembers(chat);
    names.set(chat.chatId, yield* chatName(reader, { ...chat, members }));
  }
  const authors = new Map<string, string>();
  const personIds = [
    ...new Set(
      found.flatMap(({ message: { author } }) =>
        author._tag === "human" ? [author.personId] : [],
      ),
    ),
  ];
  if (personIds.length > 0)
    for (const person of yield* repo.listPeople({ orgId: input.orgId, personIds }))
      authors.set(person.personId, person.displayName);
  for (const { message } of found)
    if (message.author._tag === "agent" && !authors.has(message.author.agentId)) {
      const agent = yield* repo.getAgent({ orgId: input.orgId, agentId: message.author.agentId });
      if (Option.isSome(agent)) authors.set(message.author.agentId, agent.value.displayName);
    }
  return found.map(({ message, chatId }): AvalonSearchMessageHit => {
    const { author } = message;
    const by =
      author._tag === "human" ? author.personId : author._tag === "agent" ? author.agentId : "";
    return {
      chatId,
      messageId: message.messageId,
      chat: names.get(chatId) ?? "Chat",
      author: authors.get(by) ?? "Someone",
      ...(author._tag === "human" && readers.some((one) => one.personId === author.personId)
        ? { mine: true as const }
        : {}),
      at: message.createdAt,
      excerpt: excerptOf(message.body, words),
    };
  });
}, workFailure);

export const searchMessages = (people: ReadonlyArray<PersonIdentity>, input: AvalonSearchInput) =>
  readMatches(people, input, HITS);

// Only a further visible hit justifies offering another page. Never return an unredacted candidate as a cursor.
export const searchMessagePage = Effect.fn("AvalonChatSearch.page")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonSearchInput,
) {
  const hits = yield* readMatches(people, input, HITS + 1);
  const messages = hits.slice(0, HITS);
  const last = messages.at(-1);
  return {
    messages,
    ...(hits.length <= HITS || last === undefined
      ? {}
      : { messageCursor: { at: last.at, id: last.messageId } }),
  };
});
