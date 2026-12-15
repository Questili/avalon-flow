import {
  KinChatId,
  KinMessageId,
  type KinMessage,
  type KinSearchInput,
  type KinSearchMessageHit,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { chatName } from "../tasksKey/chat.ts";
import { workFailure } from "../work/recordRows.ts";
import { oneLine } from "../text.ts";
import { KinChatRepository } from "./KinChatRepository.ts";
import { KinChatService } from "./KinChatServiceKey.ts";
import type { PersonIdentity } from "./KinIdentity.ts";
import { personReads } from "./sharing.ts";

type Candidate = { chatId: string; messageId: string; seq: number; at: string };

const HITS = 20;
const BATCH = 50;
const EXCERPT = 140;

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

// The chat feed drops these host lines and a turn's progress updates (`kinChatFeed.ts`).
const HOST_LINES = ["kin-handoff:", "kin-handoff-back:", "kin-retrying:"];

/** Words a person could find again by opening the chat: text people or agents posted. */
const findable = (message: KinMessage) =>
  message.kind === "text" &&
  message.status === "posted" &&
  message.withdrawn === undefined &&
  message.author._tag !== "system" &&
  message.progress !== true &&
  !HOST_LINES.some((prefix) => message.messageId.startsWith(prefix));

/**
 * Chat messages for `kin.search`, newest first. Stored text only picks candidates; each is then
 * read through `KinChatService.history`, the chat's own read for this person, and matched and cut
 * from what that returns, so a message or part they would not be shown neither matches nor counts.
 */
export const searchMessages = Effect.fn("KinChatSearch.messages")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSearchInput,
) {
  const readers = people.filter((person) => person.orgId === input.orgId);
  const reader = readers[0];
  const words = wordsOf(input.text);
  if (reader === undefined || words.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* KinChatService;
  const repo = yield* KinChatRepository;
  const found: Array<{ readonly message: KinMessage; readonly chatId: KinChatId }> = [];
  let after: { readonly at: string; readonly id: string } | null = null;
  while (found.length < HITS) {
    const rows: ReadonlyArray<Candidate> =
      yield* sql<Candidate>`SELECT chat_id AS "chatId", message_id AS "messageId", seq, created_at AS at
          FROM kin_messages
          WHERE org_id = ${input.orgId} AND kind = 'text' AND status = 'posted'
            AND withdrawn_json IS NULL AND author_kind IN ('human', 'agent')
            AND ${sql.and(words.map((word) => sql`instr(lower(body), ${word}) > 0`))}
            AND ${personReads(sql, reader.personId)}
            AND EXISTS (SELECT 1 FROM kin_chats c WHERE c.org_id = kin_messages.org_id
              AND c.chat_id = kin_messages.chat_id AND c.archived_at IS NULL)
            ${after === null ? sql`` : sql`AND (created_at < ${after.at} OR (created_at = ${after.at} AND message_id < ${after.id}))`}
          ORDER BY created_at DESC, message_id DESC LIMIT ${BATCH}`;
    const byChat = Map.groupBy(rows, (row) => row.chatId);
    const shown = new Map<string, KinMessage>();
    for (const [chatId, inChat] of byChat) {
      const page = yield* chats
        .history(
          readers,
          {
            chatId: KinChatId.make(chatId),
            beforeSeq: Math.max(...inChat.map((row) => row.seq)) + 1,
            limit: inChat.length,
          },
          inChat.map((row) => KinMessageId.make(row.messageId)),
        )
        .pipe(
          Effect.catchTags({
            // A chat they can't read now: what history refuses is no hit, and no error.
            KinChatError: (error) =>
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
      if (found.length === HITS) break;
    }
    if (rows.length < BATCH) break;
    const last = rows.at(-1)!;
    after = { at: last.at, id: last.messageId };
  }
  const names = new Map<string, string>();
  for (const chatId of new Set(found.map((one) => one.chatId))) {
    const chat = Option.getOrUndefined(yield* repo.getChat({ orgId: input.orgId, chatId }));
    if (chat === undefined) continue;
    const members = yield* repo.listMembers({ orgId: input.orgId, chatId });
    names.set(chatId, yield* chatName(reader, { ...chat, members }));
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
  return found.map(({ message, chatId }): KinSearchMessageHit => {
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
