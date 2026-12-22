import {
  AvalonChatError,
  AvalonChoiceCardState,
  decodeAvalonAskBlocks,
  AVALON_CHOICE_CARD_ACTION,
  AVALON_CHOICE_DISMISS_ACTION,
  type AvalonWidget,
  type AvalonWidgetId,
  AVALON_MESSAGE_BODY_MAX_LENGTH,
  AVALON_TASKS_KEY_LABEL_MAX_LENGTH,
  type AvalonAttachment,
  AvalonChatId,
  type AvalonMessage,
  AvalonMessageId,
  type AvalonRecordKey,
  type AvalonTasksKeyReach,
  type AvalonChatSummary,
  type AvalonChatHistoryResult,
  avalonIsPeopleChat,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { keySentClientId } from "../chat/keySent.ts";
import { CATCH_UP_WINDOW, wakeEvent } from "../lead/ChatWake.ts";
import { codingAgentSource, stampEvent } from "../lead/OutsideContent.ts";
import { sha256Hex } from "../shortHash.ts";
import { connectionReaches } from "../work/codingAgent.ts";
import { AvalonRecords, requestHashOf } from "../work/AvalonRecords.ts";
import { personSeesRecord } from "../work/recordSight.ts";
import { workFailure } from "../work/recordRows.ts";
import { ensureTaskChatForKey } from "../work/taskDiscuss.ts";
import { openWaiting } from "../open/AvalonOpen.ts";

import { MATERIAL } from "../you/projection.ts";
import { cardText } from "./cardText.ts";
import { offsetOf, pageAt } from "./paging.ts";
import { whoNamed } from "./people.ts";
import { plansOf } from "../widgets/cardPlans.ts";
import * as Operations from "../operations/Operations.ts";
import { CodingAgentTap } from "../work/keyCall.ts";
import { asPerson, keyed, requestIdOf } from "./tasks.ts";
import type { LiveTasksKey, TasksKeyHolder } from "./TasksKeys.ts";

const decodeChoice = Schema.decodeUnknownEffect(AvalonChoiceCardState);
const notAnAgent = new AvalonChatError({
  reason: "invalid_state",
  message:
    "ask_agent asks one of Avalon Flow's agents. To reach a person, use send_message in a chat you are in.",
});

const personOf = (holder: TasksKeyHolder): PersonIdentity => ({
  _tag: "person",
  orgId: holder.orgId,
  personId: holder.personId,
});

export const KEY_TEAM_MESSAGE_MAX_LENGTH = AVALON_MESSAGE_BODY_MAX_LENGTH;

const keyLabel = Effect.fn("AvalonTasksKeyChat.keyLabel")(function* (holder: TasksKeyHolder) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ label: string }>`SELECT label FROM avalon_tasks_keys
    WHERE org_id = ${holder.orgId} AND session_id = ${holder.sessionId}`.pipe(workFailure);
  const label = row?.label.trim().slice(0, AVALON_TASKS_KEY_LABEL_MAX_LENGTH) ?? "";
  return label === "" ? "Coding agent" : label;
});

/**
 * The person's words to one of Avalon's agents, in their own direct chat with it, carrying structured
 * coding-agent provenance. It starts the agent's turn as their message would, but answers nothing
 * (`replies: false`), and the stamp that tells the turn where the words came from commits with the
 * message.
 */
export const askAgent = Effect.fn("AvalonTasksKeyChat.ask")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly agent: string;
    readonly text: string;
    readonly requestId?: string | undefined;
  },
) {
  const who = yield* whoNamed(holder, input.agent);
  if (who._tag !== "agent") return yield* notAnAgent;
  const chats = yield* AvalonChatService;
  const sql = yield* SqlClient.SqlClient;
  const label = yield* keyLabel(holder);
  const me = personOf(holder);
  const askRequest =
    input.requestId === undefined
      ? null
      : {
          clientRequestId: "",
          agentId: who.agentId,
          requestId: input.requestId,
          text: input.text,
        };
  const clientMessageId =
    askRequest === null
      ? keySentClientId(holder.sessionId, SecureRandom.uuidV4Unsafe())
      : keySentClientId(holder.sessionId, requestHashOf(askRequest).slice(0, 40));
  return yield* keyed(holder, () =>
    Effect.gen(function* () {
      const chat = yield* chats.createDirect(me, { orgId: holder.orgId, agentId: who.agentId });
      const sent = yield* chats.send(me, {
        chatId: chat.chatId,
        clientMessageId,
        body: input.text,
        replies: false,
        keySource: codingAgentSource(label),
      });
      yield* stampEvent(
        holder.orgId,
        wakeEvent(sent, who.agentId, undefined).eventId,
        codingAgentSource(label),
      );
      const [agent] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_agents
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

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});

const isChatError = Schema.is(AvalonChatError);
const cannotRead = (error: unknown) =>
  isChatError(error) && (error.reason === "not_found" || error.reason === "not_allowed");

const speaker = Effect.fn("AvalonTasksKeyChat.speaker")(function* (
  holder: TasksKeyHolder,
  author: AvalonMessage["author"],
) {
  const repo = yield* AvalonChatRepository;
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

export const chatName = Effect.fn("AvalonTasksKeyChat.chatName")(function* (
  holder: Pick<TasksKeyHolder, "orgId" | "personId">,
  chat: Pick<AvalonChatSummary, "members" | "title" | "kind" | "teamId">,
) {
  const repo = yield* AvalonChatRepository;
  const peer = chat.members.find(
    ({ principal }) => principal._tag === "agent" || principal.personId !== holder.personId,
  )?.principal;
  if (peer?._tag === "person" && avalonIsPeopleChat(chat))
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

export const chatSnapshot = Effect.fn("AvalonTasksKeyChat.snapshot")(function* (
  holder: TasksKeyHolder,
) {
  const chats = yield* AvalonChatService;
  const head = yield* Stream.runHead(chats.subscribeChats([personOf(holder)], {}));
  if (Option.isNone(head) || head.value._tag !== "snapshot") return yield* notFound;
  return head.value.chats;
});

export const listChats = Effect.fn("AvalonTasksKeyChat.list")(function* (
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

const projectMessage = Effect.fn("AvalonTasksKeyChat.projectMessage")(function* (
  holder: TasksKeyHolder,
  message: AvalonMessage,
  widgets: AvalonChatHistoryResult["widgets"],
) {
  const card = widgets.find(
    (one) => one.chatId === message.chatId && one.messageId === message.messageId,
  );
  const service = yield* AvalonChatService;
  const privateCard =
    message.askRef === undefined
      ? undefined
      : yield* service.readAsk([personOf(holder)], message.askRef.askId).pipe(
          Effect.map((ask) => ask.widget),
          Effect.catchIf(cannotRead, () => Effect.undefined),
        );
  const shown = privateCard ?? card;
  const files = (message.attachments ?? []).map((file) => ({
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
  }));
  return {
    message: message.messageId,
    by: yield* speaker(holder, message.author),
    at: message.createdAt,
    text: message.body,
    card: shown === undefined ? null : cardText(shown),
    ...(files.length === 0 ? {} : { files }),
  };
});

export const chatHistory = Effect.fn("AvalonTasksKeyChat.history")(function* (
  holder: TasksKeyHolder & { readonly reach?: AvalonTasksKeyReach | undefined },
  input: {
    readonly chat?: AvalonChatId | undefined;
    readonly task?: AvalonRecordKey | undefined;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  if ((input.chat === undefined) === (input.task === undefined)) {
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Pass either chat or task, not both (and not neither).",
    });
  }
  if (holder.reach === "tasks" && input.chat !== undefined) return yield* notFound;
  const beforeSeq =
    input.cursor === undefined ? Number.MAX_SAFE_INTEGER : yield* offsetOf(input.cursor);
  const service = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  const records = yield* AvalonRecords;
  return yield* keyed(holder, () =>
    Effect.gen(function* () {
      let chatId = input.chat;
      if (input.task !== undefined) {
        const key = input.task;
        const { connection } = asPerson(holder);
        const row = yield* records.get(holder.orgId, key);
        if (
          row === undefined ||
          row.registerId !== "work" ||
          !(yield* personSeesRecord(holder.orgId, holder.personId, row.recordId).pipe(
            workFailure,
          )) ||
          !(yield* connectionReaches(connection, row.recordId).pipe(workFailure))
        )
          return yield* notFound;
        const found = yield* repo
          .getChatByTask({ orgId: holder.orgId, taskRecordId: row.recordId })
          .pipe(workFailure);
        if (Option.isNone(found)) {
          return { messages: [], more: false, next: null, material: MATERIAL };
        }
        chatId = found.value.chatId;
      }
      const page = yield* service.history(
        personOf(holder),
        {
          chatId: chatId!,
          beforeSeq,
          limit: input.limit ?? 10,
        },
        undefined,
        input.task === undefined ? undefined : { allowTaskViewer: true },
      );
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

const readMessage = Effect.fn("AvalonTasksKeyChat.readMessage")(function* (
  holder: TasksKeyHolder,
  messageId: AvalonMessageId,
) {
  const repo = yield* AvalonChatRepository;
  const service = yield* AvalonChatService;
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
  Schema.fromJsonString(Schema.Array(AvalonMessageId)),
);

export const agentReply = Effect.fn("AvalonTasksKeyChat.agentReply")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly turnId: AvalonMessageId;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
    readonly waitSeconds?: number | undefined;
  },
) {
  const repo = yield* AvalonChatRepository;
  const sql = yield* SqlClient.SqlClient;
  const beforeSeq =
    input.cursor === undefined ? Number.MAX_SAFE_INTEGER : yield* offsetOf(input.cursor);
  const readOnce = () =>
    keyed(holder, () =>
      Effect.gen(function* () {
        const { message } = yield* readMessage(holder, input.turnId);
        const service = yield* AvalonChatService;
        if (message.author._tag !== "human" || message.author.personId !== holder.personId)
          return yield* notFound;
        const chat = Option.getOrUndefined(yield* repo.getChat(message));
        if (chat?.kind !== "direct" || avalonIsPeopleChat(chat)) return yield* notFound;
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
        FROM avalon_event_outside s LEFT JOIN avalon_events e ON e.org_id = s.org_id AND e.event_id = s.event_id
        LEFT JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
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
          chatId: chat.chatId,
          result: {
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
          },
        };
      }),
    );

  const first = yield* readOnce();
  const waitSeconds = input.waitSeconds ?? 0;
  if (first.result.state !== "still_working" || waitSeconds <= 0 || input.cursor !== undefined)
    return first.result;
  const hubOpt = yield* Effect.serviceOption(AvalonChatHub);
  if (Option.isNone(hubOpt)) return first.result;

  const settled = yield* Effect.scoped(
    Effect.gen(function* () {
      const events = yield* hubOpt.value.subscribeForViewer(personOf(holder), first.chatId, {
        links: false,
      });
      // Re-check after subscribing so a reply committed in the gap is never missed.
      const afterSub = yield* readOnce();
      if (afterSub.result.state !== "still_working") return afterSub.result;
      return yield* events.pipe(
        Stream.filter(
          (event) =>
            event.type === "message.posted" ||
            event.type === "message.changed" ||
            (event.type === "presence.updated" && event.presence === null) ||
            event.type === "waiting.updated",
        ),
        Stream.mapEffect(() => readOnce()),
        Stream.filter(({ result }) => result.state !== "still_working"),
        Stream.runHead,
        Effect.map((found) => (Option.isSome(found) ? found.value.result : undefined)),
      );
    }),
  ).pipe(
    workFailure,
    Effect.timeoutOption(Duration.seconds(waitSeconds)),
    Effect.map((outcome) => (Option.isSome(outcome) ? outcome.value : undefined)),
  );
  if (settled !== undefined) return settled;
  return (yield* readOnce()).result;
});

export type KeySendFileInput = {
  readonly name: string;
  readonly mimeType: string;
  readonly dataBase64: string;
};

export const sendMessage = Effect.fn("AvalonTasksKeyChat.send")(function* (
  holder: TasksKeyHolder & { readonly reach?: AvalonTasksKeyReach | undefined },
  input: {
    readonly chat?: AvalonChatId | undefined;
    readonly task?: AvalonRecordKey | undefined;
    readonly text?: string | undefined;
    readonly files?: ReadonlyArray<KeySendFileInput> | undefined;
    readonly requestId?: string | undefined;
  },
) {
  if ((input.chat === undefined) === (input.task === undefined)) {
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Pass either chat or task, not both (and not neither).",
    });
  }
  if (holder.reach === "tasks" && input.chat !== undefined) return yield* notFound;
  const text = input.text?.trim() ?? "";
  const files = input.files ?? [];
  if (text.length === 0 && files.length === 0) {
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Send words, at least one file, or both.",
    });
  }
  const service = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  const records = yield* AvalonRecords;
  const storeOpt = yield* Effect.serviceOption(AvalonAttachmentStore);
  const label = yield* keyLabel(holder);
  const me = personOf(holder);

  // Resolve target chat: existing chat id, or lazily create/open the task's discussion chat.
  let targetChatId: AvalonChatId;
  if (input.task !== undefined) {
    const key = input.task;
    const { connection, people } = asPerson(holder);
    const row = yield* keyed(holder, () =>
      Effect.gen(function* () {
        const found = yield* records.get(holder.orgId, key);
        if (
          found === undefined ||
          found.registerId !== "work" ||
          !(yield* connectionReaches(connection, found.recordId).pipe(workFailure))
        )
          return yield* notFound;
        return found;
      }),
    );
    const chat = yield* ensureTaskChatForKey(people, holder.orgId, row.key);
    targetChatId = chat.chatId;
  } else {
    targetChatId = input.chat!;
  }

  const decodedFiles: Array<{
    readonly name: string;
    readonly mimeType: string;
    readonly bytes: Uint8Array;
    readonly hash: string;
  }> = [];
  for (const file of files) {
    const cleaned = file.dataBase64.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: `File ${file.name} is not valid base64.`,
      });
    }
    const bytes = new Uint8Array(Buffer.from(cleaned, "base64"));
    decodedFiles.push({
      name: file.name,
      mimeType: file.mimeType,
      bytes,
      hash: sha256Hex(bytes),
    });
  }

  const sendRequest =
    input.requestId === undefined
      ? null
      : {
          clientRequestId: "",
          kind: input.task !== undefined ? "task-chat" : "chat",
          target: input.task ?? targetChatId,
          requestId: input.requestId,
          text,
          files: decodedFiles.map((f) => `${f.name}:${f.mimeType}:${f.hash}`),
        };
  const clientMessageId =
    sendRequest === null
      ? keySentClientId(holder.sessionId, SecureRandom.uuidV4Unsafe())
      : keySentClientId(holder.sessionId, requestHashOf(sendRequest).slice(0, 40));

  const sendResult = (message: AvalonMessage) => {
    const attached = (message.attachments ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
    }));
    return {
      sent: true as const,
      chat: message.chatId,
      message: message.messageId,
      ...(attached.length === 0 ? {} : { files: attached }),
    };
  };

  // If a retry with an explicit requestId already committed, return it without re-uploading or
  // ever risking deletion of committed attachments on a downstream error.
  if (input.requestId !== undefined) {
    const member = yield* repo
      .activeMember({ orgId: holder.orgId, chatId: targetChatId, principal: me })
      .pipe(workFailure);
    const existing = Option.isSome(member)
      ? yield* repo
          .findClientMessage({
            orgId: holder.orgId,
            chatId: targetChatId,
            memberId: member.value.memberId,
            kind: "send",
            clientId: clientMessageId,
          })
          .pipe(workFailure)
      : Option.none();
    if (Option.isSome(existing)) {
      return yield* keyed(holder, () => Effect.succeed(sendResult(existing.value)));
    }
  }

  // Upload files outside the send transaction, tracking only newly stored ids for cleanup.
  const storedAttachments: Array<AvalonAttachment> = [];
  const newlyStoredIds: Array<string> = [];
  if (decodedFiles.length > 0) {
    if (Option.isNone(storeOpt))
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Files can't be kept here right now.",
      });
    const store = storeOpt.value;
    for (const file of decodedFiles) {
      const attachment = yield* store
        .storeUpload({ bytes: file.bytes, name: file.name, mimeType: file.mimeType })
        .pipe(
          Effect.onError(() =>
            newlyStoredIds.length > 0 ? store.remove(newlyStoredIds) : Effect.void,
          ),
        );
      storedAttachments.push(attachment);
      newlyStoredIds.push(attachment.id);
    }
  }

  const cleanup =
    newlyStoredIds.length > 0 && Option.isSome(storeOpt)
      ? storeOpt.value.remove(newlyStoredIds)
      : Effect.void;

  return yield* keyed(holder, () =>
    service
      .send(me, {
        chatId: targetChatId,
        clientMessageId,
        body: text,
        replies: false,
        keyTeamMessage: true,
        keySource: codingAgentSource(label),
        ...(storedAttachments.length === 0 ? {} : { preStoredAttachments: storedAttachments }),
      })
      .pipe(
        Effect.onError(() => cleanup),
        Effect.tap((message) => {
          if (newlyStoredIds.length === 0 || Option.isNone(storeOpt)) return Effect.void;
          const kept = new Set((message.attachments ?? []).map((a) => a.id));
          const unused = newlyStoredIds.filter((id) => !kept.has(id));
          return unused.length > 0 ? storeOpt.value.remove(unused) : Effect.void;
        }),
        Effect.map(sendResult),
      ),
  );
});

const refused = new AvalonChatError({
  reason: "not_allowed",
  message: "This key can't answer that card. Open Needs You in Avalon Flow.",
});

// Inspect the stored card, not an action supplied by the key. Company details have no sealed plan.
const answerable = Effect.fn("AvalonTasksKeyChat.answerable")(function* (widget: AvalonWidget) {
  if (widget.type !== "choice" || widget.closedAt !== null) return refused;
  const sql = yield* SqlClient.SqlClient;
  const [profile] = yield* sql`SELECT 1 FROM avalon_profile_changes
    WHERE org_id = ${widget.orgId} AND widget_id = ${widget.widgetId}`;
  if (profile !== undefined)
    return new AvalonChatError({
      reason: "not_allowed",
      message:
        "Changing company details is a tap in Avalon Flow, under Settings → Company details.",
    });
  const plans = yield* plansOf(widget.orgId, widget.widgetId);
  return [...plans.values()].some(
    (plan) =>
      plan.kind === "handover" ||
      plan.kind === "mail_read" ||
      plan.kind === "let_talk" ||
      plan.kind === "leaver",
  )
    ? refused
    : (true as const);
});

export const answerCard = Effect.fn("AvalonTasksKeyChat.answerCard")(function* (
  holder: LiveTasksKey,
  input: {
    readonly card: AvalonWidgetId;
    readonly revision: number;
    readonly option: number | "dismiss";
  },
) {
  if (!holder.answerCards || holder.reach !== "everything") return yield* refused;
  const service = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  return yield* keyed(holder, (people) =>
    Effect.gen(function* () {
      const found = yield* repo.getWidget({ orgId: holder.orgId, widgetId: input.card });
      if (Option.isNone(found)) return yield* refused;
      const allowed = yield* answerable(found.value);
      if (allowed !== true) return yield* allowed;
      const card = yield* decodeChoice(found.value.state);
      const blocks = decodeAvalonAskBlocks(card.blocks);
      const index = input.option === "dismiss" ? null : input.option - 1;
      const value =
        index === null
          ? undefined
          : blocks === null || card.askId === undefined
            ? card.options[index]?.optionId
            : blocks.buttons[index]?.id;
      if (index !== null && value === undefined) return yield* refused;
      const label = yield* keyLabel(holder);
      const ops = yield* Operations.resolve();
      return yield* service
        .act(people, {
          widgetId: input.card,
          revision: input.revision,
          actionId: index === null ? AVALON_CHOICE_DISMISS_ACTION : AVALON_CHOICE_CARD_ACTION,
          value,
          clientActionId: requestIdOf(holder, "answer", input),
        })
        .pipe(
          Effect.provideService(CodingAgentTap, { sessionId: holder.sessionId, label }),
          Effect.tap(() =>
            ops.record({
              orgId: holder.orgId,
              actor: { kind: "person", personId: holder.personId },
              operation: "answer_card",
              mark: "change",
              via: `key:${holder.sessionId}`,
              target: input.card,
              args: { revision: input.revision, option: input.option },
              status: "ok",
            }),
          ),
          Effect.as({ answered: true }),
          workFailure,
          // A stale tap may close its card before reporting the refusal.
          Effect.result,
        );
    }),
  ).pipe(Effect.flatMap(Effect.fromResult));
});

export const listCards = Effect.fn("AvalonTasksKeyChat.listCards")(function* (
  holder: LiveTasksKey,
  input: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
) {
  const at = yield* offsetOf(input.cursor);
  const service = yield* AvalonChatService;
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
            ...(holder.answerCards && (yield* answerable(widget)) === true
              ? { card: widget.widgetId, revision: widget.revision }
              : {}),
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
        answer: holder.answerCards
          ? "Use answer_card with card, revision and the option number (starting at 1) or 'dismiss'. Cards without an id stay in Avalon Flow."
          : "To answer a card, open it in Needs You in Avalon Flow and tap there.",
        material: MATERIAL,
      };
    }),
  );
});
