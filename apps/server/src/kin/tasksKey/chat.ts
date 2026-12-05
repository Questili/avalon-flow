import {
  KinChatError,
  KIN_MESSAGE_BODY_MAX_LENGTH,
  KIN_TASKS_KEY_LABEL_MAX_LENGTH,
  KinChatId,
  type KinMessage,
  KinMessageId,
  type KinChatSummary,
  type KinChatHistoryResult,
  kinIsPeopleChat,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatRepository } from "../chat/KinChatRepository.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { keyMessageSourceKey, keySentClientId } from "../chat/keySent.ts";
import { CATCH_UP_WINDOW, wakeEvent } from "../lead/ChatWake.ts";
import { codingAgentSource, stampEvent } from "../lead/OutsideContent.ts";
import { requestHashOf } from "../work/KinRecords.ts";
import { workFailure } from "../work/recordRows.ts";
import { openWaiting } from "../open/KinOpen.ts";

import { MATERIAL } from "../you/projection.ts";
import { cardText } from "./cardText.ts";
import { offsetOf, pageAt } from "./paging.ts";
import { whoNamed } from "./people.ts";
import { keyed } from "./tasks.ts";
import type { TasksKeyHolder } from "./TasksKeys.ts";

const notAnAgent = new KinChatError({
  reason: "invalid_state",
  message:
    "ask_agent asks one of Avalon Flow's agents. To reach a person, use send_message in a chat you are in.",
});

const personOf = (holder: TasksKeyHolder): PersonIdentity => ({
  _tag: "person",
  orgId: holder.orgId,
  personId: holder.personId,
});

const keyMessagePrefix = (label: string) => `*Sent by my coding agent, ${label}.*\n\n`;
export const KEY_TEAM_MESSAGE_MAX_LENGTH =
  KIN_MESSAGE_BODY_MAX_LENGTH - keyMessagePrefix("x".repeat(KIN_TASKS_KEY_LABEL_MAX_LENGTH)).length;

const keyLabel = Effect.fn("KinTasksKeyChat.keyLabel")(function* (holder: TasksKeyHolder) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ label: string }>`SELECT label FROM kin_tasks_keys
    WHERE org_id = ${holder.orgId} AND session_id = ${holder.sessionId}`.pipe(workFailure);
  const label = row?.label.trim().slice(0, KIN_TASKS_KEY_LABEL_MAX_LENGTH) ?? "";
  return label === "" ? "Coding agent" : label;
});

/**
 * The person's words to one of Kin's agents, in their own direct chat with it, with a first line
 * saying their coding agent wrote them. It starts the agent's turn as their message would, but
 * answers nothing (`replies: false`), and the stamp that tells the turn where the words came from
 * commits with the message.
 */
export const askAgent = Effect.fn("KinTasksKeyChat.ask")(function* (
  holder: TasksKeyHolder,
  input: { readonly agent: string; readonly text: string },
) {
  const who = yield* whoNamed(holder, input.agent);
  if (who._tag !== "agent") return yield* notAnAgent;
  const chats = yield* KinChatService;
  const sql = yield* SqlClient.SqlClient;
  const label = yield* keyLabel(holder);
  const me = personOf(holder);
  const request = { clientRequestId: "", agentId: who.agentId, text: input.text };
  return yield* keyed(holder, () =>
    Effect.gen(function* () {
      const chat = yield* chats.createDirect(me, { orgId: holder.orgId, agentId: who.agentId });
      const sent = yield* chats.send(me, {
        chatId: chat.chatId,
        clientMessageId: keySentClientId(holder.sessionId, requestHashOf(request).slice(0, 40)),
        body: keyMessagePrefix(label) + input.text,
        replies: false,
      });
      yield* stampEvent(
        holder.orgId,
        wakeEvent(sent, who.agentId, undefined).eventId,
        codingAgentSource(label),
      );
      const [agent] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_agents
        WHERE org_id = ${holder.orgId} AND agent_id = ${who.agentId}`;
      return {
        sent: true as const,
        agent: agent?.name ?? input.agent,
        chat: chat.chatId,
        turnId: sent.messageId,
      };
    }),
  );
});

const notFound = new KinChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});

const isChatError = Schema.is(KinChatError);
const cannotRead = (error: unknown) =>
  isChatError(error) && (error.reason === "not_found" || error.reason === "not_allowed");

const speaker = Effect.fn("KinTasksKeyChat.speaker")(function* (
  holder: TasksKeyHolder,
  author: KinMessage["author"],
) {
  const repo = yield* KinChatRepository;
  switch (author._tag) {
    case "human":
      return (
        Option.getOrUndefined(
          yield* repo.getPerson({ orgId: holder.orgId, personId: author.personId }),
        )?.displayName ?? "Teammate"
      );
    case "agent":
      return (
        Option.getOrUndefined(
          yield* repo.getAgent({ orgId: holder.orgId, agentId: author.agentId }),
        )?.displayName ?? "Agent"
      );
    default:
      return "Avalon Flow";
  }
});

export const chatName = Effect.fn("KinTasksKeyChat.chatName")(function* (
  holder: TasksKeyHolder,
  chat: KinChatSummary,
) {
  const repo = yield* KinChatRepository;
  const peer = chat.members.find(
    ({ principal }) => principal._tag === "agent" || principal.personId !== holder.personId,
  )?.principal;
  if (peer?._tag === "person" && kinIsPeopleChat(chat))
    return (
      Option.getOrUndefined(yield* repo.getPerson({ orgId: holder.orgId, personId: peer.personId }))
        ?.displayName ??
      chat.title ??
      "Direct chat"
    );
  if (chat.title !== null) return chat.title;
  if (peer?._tag === "agent" && chat.kind === "direct")
    return (
      Option.getOrUndefined(yield* repo.getAgent({ orgId: holder.orgId, agentId: peer.agentId }))
        ?.displayName ?? "Direct chat"
    );
  return "Chat";
});

export const chatSnapshot = Effect.fn("KinTasksKeyChat.snapshot")(function* (
  holder: TasksKeyHolder,
) {
  const chats = yield* KinChatService;
  const head = yield* Stream.runHead(chats.subscribeChats([personOf(holder)], {}));
  if (Option.isNone(head) || head.value._tag !== "snapshot") return yield* notFound;
  return head.value.chats;
});

export const listChats = Effect.fn("KinTasksKeyChat.list")(function* (
  holder: TasksKeyHolder,
  input: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
) {
  const at = yield* offsetOf(input.cursor);
  const rows = yield* chatSnapshot(holder).pipe(workFailure);
  const { rows: shown, ...page } = pageAt(
    rows.toSorted(
      (a, b) =>
        (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt) ||
        a.chatId.localeCompare(b.chatId),
    ),
    at,
    input.limit ?? 20,
  );
  return {
    chats: yield* Effect.forEach(shown, (chat) =>
      chatName(holder, chat).pipe(
        Effect.map((name) => ({
          chat: chat.chatId,
          name,
          kind: chat.kind,
          lastActivity: chat.lastMessageAt,
          unread: chat.unread,
        })),
        workFailure,
      ),
    ),
    ...page,
    material: MATERIAL,
  };
});

const projectMessage = Effect.fn("KinTasksKeyChat.projectMessage")(function* (
  holder: TasksKeyHolder,
  message: KinMessage,
  widgets: KinChatHistoryResult["widgets"],
) {
  const card = widgets.find(
    (one) => one.chatId === message.chatId && one.messageId === message.messageId,
  );
  const service = yield* KinChatService;
  const privateCard =
    message.askRef === undefined
      ? undefined
      : yield* service.readAsk([personOf(holder)], message.askRef.askId).pipe(
          Effect.map((ask) => ask.widget),
          Effect.catchIf(cannotRead, () => Effect.undefined),
        );
  const shown = privateCard ?? card;
  return {
    message: message.messageId,
    by: yield* speaker(holder, message.author),
    at: message.createdAt,
    text: message.body,
    card: shown === undefined ? null : cardText(shown),
  };
});

export const chatHistory = Effect.fn("KinTasksKeyChat.history")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly chat: KinChatId;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  const beforeSeq =
    input.cursor === undefined ? Number.MAX_SAFE_INTEGER : yield* offsetOf(input.cursor);
  const service = yield* KinChatService;
  return yield* keyed(holder, () =>
    Effect.gen(function* () {
      const page = yield* service.history(personOf(holder), {
        chatId: input.chat,
        beforeSeq,
        limit: input.limit ?? 10,
      });
      const messages = yield* Effect.forEach(page.messages.toReversed(), (m) =>
        projectMessage(holder, m, page.widgets),
      );
      return {
        messages,
        more: page.hasMore,
        next: page.hasMore ? String(page.messages[0]!.seq) : null,
        material: MATERIAL,
      };
    }),
  );
});

const readMessage = Effect.fn("KinTasksKeyChat.readMessage")(function* (
  holder: TasksKeyHolder,
  messageId: KinMessageId,
) {
  const repo = yield* KinChatRepository;
  const service = yield* KinChatService;
  const row = Option.getOrUndefined(yield* repo.getMessage({ orgId: holder.orgId, messageId }));
  if (row === undefined) return yield* notFound;
  const { messages, widgets } = yield* service.history(personOf(holder), {
    chatId: row.chatId,
    beforeSeq: row.seq + 1,
    limit: 1,
  });
  const message = messages.find((one) => one.messageId === messageId);
  if (message === undefined) return yield* notFound;
  return { message, widgets };
});

const decodeReplyIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(KinMessageId)),
);

export const agentReply = Effect.fn("KinTasksKeyChat.agentReply")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly turnId: KinMessageId;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  const repo = yield* KinChatRepository;
  const sql = yield* SqlClient.SqlClient;
  const beforeSeq =
    input.cursor === undefined ? Number.MAX_SAFE_INTEGER : yield* offsetOf(input.cursor);
  return yield* keyed(holder, () =>
    Effect.gen(function* () {
      const { message } = yield* readMessage(holder, input.turnId);
      const service = yield* KinChatService;
      if (message.author._tag !== "human" || message.author.personId !== holder.personId)
        return yield* notFound;
      const chat = Option.getOrUndefined(yield* repo.getChat(message));
      if (chat?.kind !== "direct" || kinIsPeopleChat(chat)) return yield* notFound;
      const asked = (yield* repo.listMembers(chat)).find(
        (member) => member.principal._tag === "agent",
      )?.principal;
      if (asked?._tag !== "agent") return yield* notFound;
      const event = wakeEvent(message, asked.agentId, undefined);
      // The origin stamp identifies ask_agent, including the window before ChatWake queues it.
      const [turn] = yield* sql<{
        state: string | null;
        wakeupId: string | null;
        repliedAt: number | null;
        ending: string | null;
        status: string | null;
        source: string;
        ids: string | null;
        refusal: string | null;
      }>`SELECT e.state, e.wakeup_id AS "wakeupId", e.replied_at AS "repliedAt", w.ending, w.status, s.outside_from AS source, json_extract(e.json, '$._keyReply') AS ids,
        json_extract(e.json, '$._admissionRefusal') AS refusal
      FROM kin_event_outside s LEFT JOIN kin_events e ON e.org_id = s.org_id AND e.event_id = s.event_id
      LEFT JOIN kin_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
      WHERE s.org_id = ${holder.orgId} AND s.event_id = ${event.eventId}`;
      if (turn === undefined || !turn.source.startsWith(codingAgentSource("")))
        return yield* notFound;
      const limit = input.limit ?? 10;
      const ids = Option.getOrElse(decodeReplyIds(turn.ids), () => []);
      const page =
        ids.length === 0
          ? { messages: [], widgets: [], hasMore: false }
          : yield* service.history(
              personOf(holder),
              { chatId: chat.chatId, beforeSeq, limit },
              ids,
            );
      const shown = yield* Effect.forEach(page.messages.toReversed(), (row) =>
        projectMessage(holder, row, page.widgets),
      );
      const expired =
        turn.state === null &&
        Date.parse(message.createdAt) <
          DateTime.toEpochMillis(DateTime.subtract(yield* DateTime.now, CATCH_UP_WINDOW));
      const more = page.hasMore;
      const pending =
        !expired && (turn.state === null || turn.state === "queued" || turn.state === "claimed");
      return {
        state:
          shown.length > 0
            ? ("replied" as const)
            : pending
              ? ("still_working" as const)
              : ("did_not_reply" as const),
        reason:
          shown.length > 0 || pending
            ? null
            : expired
              ? "expired"
              : turn.state === "expired"
                ? (turn.refusal ?? "expired")
                : turn.repliedAt !== null
                  ? "no_visible_reply"
                  : (turn.ending ?? turn.status ?? turn.state),
        messages: shown,
        more,
        next: more ? String(page.messages[0]!.seq) : null,
        material: MATERIAL,
      };
    }),
  );
});

export const sendMessage = Effect.fn("KinTasksKeyChat.send")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly chat: KinChatId;
    readonly text: string;
    readonly requestId?: string | undefined;
  },
) {
  const service = yield* KinChatService;
  const label = yield* keyLabel(holder);
  const request = {
    clientRequestId: "",
    kind: "chat",
    chat: input.chat,
    requestId: input.requestId ?? "",
    text: input.text,
  };
  return yield* keyed(holder, () =>
    service
      .send(personOf(holder), {
        chatId: input.chat,
        clientMessageId: keySentClientId(holder.sessionId, requestHashOf(request).slice(0, 40)),
        body: keyMessagePrefix(label) + input.text,
        replies: false,
        keyTeamMessage: true,
      })
      .pipe(
        Effect.tap((message) =>
          stampEvent(
            holder.orgId,
            keyMessageSourceKey(message.messageId),
            codingAgentSource(label),
          ),
        ),
        Effect.map((message) => ({
          sent: true as const,
          chat: message.chatId,
          message: message.messageId,
        })),
      ),
  );
});

export const listCards = Effect.fn("KinTasksKeyChat.listCards")(function* (
  holder: TasksKeyHolder,
  input: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
) {
  const at = yield* offsetOf(input.cursor);
  const service = yield* KinChatService;
  const rows = yield* chatSnapshot(holder).pipe(workFailure);
  const byChat = new Map(rows.map((row) => [row.chatId, row]));
  return yield* keyed(holder, () =>
    Effect.gen(function* () {
      const waiting = yield* openWaiting(
        holder.orgId,
        holder.personId,
        yield* Clock.currentTimeMillis,
      );
      const { rows: shown, ...page } = pageAt(
        waiting
          .filter(
            (item) =>
              item.waitsFor === undefined &&
              (item.askId !== undefined ||
                (item.reason !== "mention" && item.messageId !== null && item.widgetId !== null)),
          )
          .toSorted(
            (a, b) =>
              a.createdAt.localeCompare(b.createdAt) || a.waitingId.localeCompare(b.waitingId),
          ),
        at,
        input.limit ?? 10,
      );
      const missing = <A, E, R>(read: Effect.Effect<A, E, R>) =>
        read.pipe(Effect.catchIf(cannotRead, () => Effect.succeed(null)));
      const cards = yield* Effect.forEach(shown, (item) =>
        Effect.gen(function* () {
          const explicit =
            item.askId === undefined
              ? null
              : yield* missing(service.readAsk([personOf(holder)], item.askId));
          const source =
            item.messageId === null ? null : yield* missing(readMessage(holder, item.messageId));
          const widget =
            explicit?.widget ??
            source?.widgets.find(
              (one) => one.widgetId === item.widgetId && one.messageId === source.message.messageId,
            );
          if (widget === undefined || widget.closedAt !== null) return null;
          const card = cardText(widget);
          const chat = byChat.get(item.chatId);
          return {
            chat: item.chatId,
            chatName:
              chat === undefined
                ? (item.ask?.agent ?? "Direct chat")
                : yield* chatName(holder, chat),
            kind: item.reason,
            since: item.createdAt,
            askedBy:
              card.askedBy ??
              item.ask?.agent ??
              (source === null ? "Avalon Flow" : yield* speaker(holder, source.message.author)),
            text: card.text || source?.message.body || item.question || "",
            options: card.options,
            state: card.state,
          };
        }),
      );
      return {
        cards: cards.filter((one) => one !== null),
        ...page,
        answer: "To answer a card, open it in Needs You in Avalon Flow and tap there.",
        material: MATERIAL,
      };
    }),
  );
});
