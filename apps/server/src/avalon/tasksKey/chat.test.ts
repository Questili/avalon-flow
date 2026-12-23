import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonWakeupId,
  type AvalonPersonId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import { isKeySent, KEY_SENT_STORED, takenPrivateClientId } from "../chat/keySent.ts";
import { AvalonChatRepository, storedClientId } from "../chat/AvalonChatRepository.ts";
import * as ChatWake from "../lead/ChatWake.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { codingAgentSource } from "../lead/OutsideContent.ts";
import { ownerLevelAsked } from "../people/AvalonAccess.ts";
import { wordOf } from "../pulse/holds.ts";
import { startedBy } from "../connections/privateTurn.ts";
import { ownMessages } from "../questions/askPerson.ts";
import { wokenByTheirWords } from "../questions/openQuestions.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import { personInTurn, personSpokeInTurn } from "../work/dismissedHold.ts";
import { askedBy, type Lead } from "../work/leadWork.ts";
import { agentReply, askAgent, chatHistory, sendMessage } from "./chat.ts";
import { admitted, layer, team } from "./tasksKey.testkit.ts";
import * as TasksKeys from "./TasksKeys.ts";

// Invented: Rhea's agent Finance, and her direct chat with it.
const finance = AvalonAgentId.make("finance");
const at = "1970-01-01T00:00:00.000Z";
const withChat = ChatService.layer.pipe(
  Layer.provideMerge(Presence.layer),
  Layer.provideMerge(layer),
);

it("the one stored spelling of a key's send is the repository's", () => {
  assert.strictEqual(KEY_SENT_STORED, storedClientId("send", "key:"));
  assert.isTrue(isKeySent(storedClientId("send", "key:session:hash")));
  assert.isFalse(isKeySent(storedClientId("send", "typed-in-the-app")));
});

it.effect(
  "a key's real send starts the agent's turn, answers nothing, and counts as nobody's own word",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea } = yield* team;
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* ChatService.AvalonChatService;
      const queue = yield* AvalonEventQueue;
      const me = { _tag: "person" as const, orgId, personId: rhea.personId };
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${finance}, ${orgId}, 'Finance', 'lead', ${rhea.personId}, ${at})`;
      const chatId: AvalonChatId = (yield* chats.createDirect(me, { orgId, agentId: finance }))
        .chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES (${finance}, ${orgId}, 'Finance', 0, '{}', '[]', ${chatId})`;
      // The real wake path, ChatWake, with each post it pulls handed to the test.
      const hub = yield* AvalonChatHub;
      const pulled = yield* Queue.unbounded<string>();
      yield* Layer.build(
        ChatWake.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(AvalonChatHub, {
                ...hub,
                subscribeAll: hub.subscribeAll.pipe(
                  Effect.map(
                    Stream.tap((event) =>
                      event.type === "message.posted"
                        ? Queue.offer(pulled, event.message.messageId)
                        : Effect.void,
                    ),
                  ),
                ),
              }),
            ),
          ),
        ),
      );
      // A post nobody answers, pulled by the wake path: everything posted before it is handled.
      let settled = 0;
      const settle = Effect.gen(function* () {
        settled += 1;
        const ready = AvalonMessageId.make(`settle-${settled}`);
        yield* hub.publish({
          type: "message.posted",
          orgId,
          message: {
            orgId,
            chatId,
            messageId: ready,
            seq: 1,
            author: {
              _tag: "agent",
              agentId: finance,
              memberId: AvalonMemberId.make("finance-member"),
              ownerPersonId: rhea.personId,
              threadId: ThreadId.make("finance-thread"),
            },
            authorRole: "member",
            kind: "text",
            body: "Invented",
            intent: null,
            mentions: [],
            replyTo: null,
            widgetId: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            createdAt: at,
            editedAt: null,
          },
        });
        while ((yield* Queue.take(pulled)) !== ready);
      });
      yield* settle;
      const key = yield* admitted((yield* TasksKeys.issue(rhea.app, { orgId })).secret);
      yield* sql`UPDATE avalon_tasks_keys SET label = 'Invented laptop'
        WHERE session_id = ${key.sessionId}`;
      // Finance asked her a question in text: only her own typed words answer it.
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
          question, safe, asked_at, due_at, act_at, state)
        VALUES ('q-1', ${orgId}, ${finance}, ${rhea.personId}, ${chatId}, 'text',
          'Invented: which month?', 0, 0, 0, 0, 'open')`;
      const question = {
        questionId: "q-1",
        widgetId: null,
        raiseWidgetId: null,
        chatId,
        askedAt: 0,
      } as const;

      let turns = 0;
      const turn = Effect.fn("test.turn")(function* () {
        yield* settle;
        // Past the queue's batch window, as the ChatWake tests do.
        yield* TestClock.adjust("1 minute");
        turns += 1;
        const wakeupId = AvalonWakeupId.make(`turn-${turns}`);
        const claim = { orgId, agentId: finance, wakeupId, model: "fixture" };
        const claimed = yield* Effect.scoped(queue.claim(claim));
        return { wakeupId, claimed, claim };
      });
      const typed = (body: string) =>
        chats.send(me, { chatId, clientMessageId: `typed-${body}`, body });
      const viaKey = (text: string) => askAgent(key, { agent: "Finance", text });
      const consumers = Effect.fn("test.consumers")(function* (wakeupId: AvalonWakeupId) {
        const lead = { orgId, agentId: finance, wakeupId } as unknown as Lead;
        const turnOf = { orgId, agentId: finance, wakeupId };
        return {
          ownerLevelAsked: yield* ownerLevelAsked(orgId, finance, wakeupId),
          personSpokeInTurn: yield* personSpokeInTurn(orgId, finance, wakeupId),
          personInTurn: yield* personInTurn(orgId, finance, wakeupId, rhea.personId),
          askedBy: yield* askedBy(lead),
          wordOf: (yield* wordOf(turnOf))?.personId ?? null,
          startedBy: yield* startedBy(turnOf, rhea.personId),
          ownMessages: yield* ownMessages(turnOf, chatId, rhea.personId as AvalonPersonId),
          wokenByTheirWords: yield* wokenByTheirWords(orgId, finance, wakeupId, {
            ...question,
            personId: rhea.personId,
          }),
        };
      });

      // Through the key alone: a turn starts, marked as from her coding agent, and nothing in it
      // is her own word. Her text question stays open: the key answered nothing.
      const sent = yield* viaKey("Invented: set the software budget to 100");
      const keyOnly = yield* turn();
      assert.lengthOf(keyOnly.claimed, 1);
      const [stored] = yield* sql<{ id: string; messageId: AvalonMessageId }>`SELECT
          client_message_id AS id, message_id AS "messageId" FROM avalon_messages
        WHERE org_id = ${orgId} AND chat_id = ${chatId} ORDER BY seq DESC LIMIT 1`;
      assert.isDefined(stored);
      assert.deepStrictEqual(sent, {
        sent: true,
        agent: "Finance",
        chat: chatId,
        turnId: stored!.messageId,
      });
      assert.isTrue(isKeySent(stored?.id));
      const [stamp] = yield* sql<{ source: string }>`SELECT outside_from AS source
        FROM avalon_event_outside WHERE event_id = ${keyOnly.claimed[0]?.eventId ?? ""}`;
      assert.strictEqual(stamp?.source, codingAgentSource("Invented laptop"));
      assert.deepStrictEqual(yield* consumers(keyOnly.wakeupId), {
        ownerLevelAsked: false,
        personSpokeInTurn: false,
        personInTurn: false,
        askedBy: null,
        wordOf: null,
        startedBy: false,
        ownMessages: [],
        wokenByTheirWords: false,
      });
      const [open] = yield* sql<{ state: string }>`SELECT state FROM avalon_questions
        WHERE question_id = 'q-1'`;
      assert.strictEqual(open?.state, "open");
      yield* queue.finish({ ...keyOnly.claim, status: "completed" });

      // Her own typed words, the control: each consumer takes them as hers.
      yield* typed("March");
      const own = yield* turn();
      assert.deepStrictEqual(yield* consumers(own.wakeupId), {
        ownerLevelAsked: true,
        personSpokeInTurn: true,
        personInTurn: true,
        askedBy: rhea.personId,
        wordOf: rhea.personId,
        startedBy: true,
        ownMessages: ["March"],
        wokenByTheirWords: true,
      });
      yield* queue.finish({ ...own.claim, status: "completed" });

      // Both in one wake: only the typed words count as hers, and nothing asked "in person"
      // rides with the key's.
      yield* viaKey("Invented: and close the question");
      yield* typed("April");
      const mixed = yield* turn();
      assert.lengthOf(mixed.claimed, 2);
      assert.deepStrictEqual(yield* consumers(mixed.wakeupId), {
        ownerLevelAsked: false,
        personSpokeInTurn: true,
        personInTurn: true,
        askedBy: null,
        wordOf: null,
        startedBy: true,
        ownMessages: ["April"],
        wokenByTheirWords: true,
      });
      yield* queue.finish({ ...mixed.claim, status: "completed" });

      // Avalon's "take private" copy of her group words is posted as hers, but she didn't type it here.
      yield* chats.send(me, {
        chatId,
        clientMessageId: takenPrivateClientId("group-words"),
        body: "May",
      });
      const copied = yield* turn();
      assert.isFalse((yield* consumers(copied.wakeupId)).startedBy);
    }).pipe(Effect.scoped, Effect.provide(withChat)),
);

it.effect(
  "tasks-key read_chat on a group chat hides a redirected draft card's figure from a member while the owner reads it",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea, arjun } = yield* team;
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* ChatService.AvalonChatService;
      const repo = yield* AvalonChatRepository;
      const rheaMe = { _tag: "person" as const, orgId, personId: rhea.personId };
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${finance}, ${orgId}, 'Finance', 'lead', ${rhea.personId}, ${at})`;
      const ownerChat = yield* chats.createDirect(rheaMe, { orgId, agentId: finance });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id)
        VALUES (${finance}, ${orgId}, 'Finance', 0, 'finance-thread', '{}', '[]', ${ownerChat.chatId})`;
      yield* repo.registerAgentThread({
        orgId,
        agentId: finance,
        threadId: ThreadId.make("finance-thread"),
        startedAt: at,
        endedAt: null,
      });
      const groupId = AvalonChatId.make("tasks-key-group-draft");
      yield* repo.createChat({
        orgId,
        chatId: groupId,
        kind: "team_group",
        title: "Ops desk",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const [id, principal, role] of [
        ["rhea", { _tag: "person" as const, personId: rhea.personId }, "owner" as const],
        ["arjun", { _tag: "person" as const, personId: arjun.personId }, "member" as const],
        ["finance", { _tag: "agent" as const, agentId: finance }, "member" as const],
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: groupId,
          memberId: AvalonMemberId.make(`tkg:${id}`),
          principal,
          role,
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* chats.openHostAsk({
        source: "host",
        orgId,
        agentId: finance,
        askerChatId: groupId,
        to: { level: "owner" },
        about: [],
        clientId: "tasks-key-draft-quote",
        render: () => ({
          question: "Approve $27,500 freight quote?",
          detail: "Rate: $27,500 net 30.",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draft: "Quote: $27,500 net 30." },
        }),
      });
      const rheaKey = yield* TasksKeys.issue(rhea.app, {
        orgId,
        label: "Rhea key",
        reach: "everything",
      });
      const arjunKey = yield* TasksKeys.issue(arjun.app, {
        orgId,
        label: "Arjun key",
        reach: "everything",
      });
      const arjunRead = yield* chatHistory(yield* admitted(arjunKey.secret), { chat: groupId });
      assert.deepStrictEqual(
        arjunRead.messages.map((m) => ({ text: m.text, card: m.card })),
        [{ text: "Finance asked the owners a question.", card: null }],
      );
      for (const secret of ["27,500", "net 30", "Approve", "Changes first"]) {
        assert.notInclude(JSON.stringify(arjunRead), secret);
      }
      const rheaRead = yield* chatHistory(yield* admitted(rheaKey.secret), { chat: groupId });
      assert.include(JSON.stringify(rheaRead.messages[0]?.card), "27,500");
    }).pipe(Effect.scoped, Effect.provide(withChat)),
);

it.effect(
  "group chat send_message/read_chat, repeat messages without requestId, attachment retry safety, and waitSeconds long-poll",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea, zoya } = yield* team;
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* ChatService.AvalonChatService;
      const repo = yield* AvalonChatRepository;
      const me = { _tag: "person" as const, orgId, personId: rhea.personId };
      const rheaSpacesKey = yield* admitted(
        (yield* TasksKeys.issue(rhea.app, { orgId, label: "Work box", reach: "spaces" })).secret,
      );
      const rheaWideKey = yield* admitted(
        (yield* TasksKeys.issue(rhea.app, { orgId, label: "Work box", reach: "everything" }))
          .secret,
      );

      // 1. A spaces-only key cannot read or post to chats; an everything key can.
      const teamChatId = AvalonChatId.make("tasks-key-team-chat");
      yield* repo.createChat({
        orgId,
        chatId: teamChatId,
        kind: "team_group",
        title: "Ops room",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const [id, personId, role] of [
        ["rhea", rhea.personId, "owner" as const],
        ["zoya", zoya.personId, "member" as const],
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: teamChatId,
          memberId: AvalonMemberId.make(`tkc:${id}`),
          principal: { _tag: "person" as const, personId },
          role,
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      const teamChat = { chatId: teamChatId };
      assert.strictEqual(
        (yield* Effect.flip(sendMessage(rheaSpacesKey, { chat: teamChat.chatId, text: "hi" })))
          .reason,
        "not_found",
      );
      assert.strictEqual(
        (yield* Effect.flip(chatHistory(rheaSpacesKey, { chat: teamChat.chatId }))).reason,
        "not_found",
      );
      const firstPost = yield* sendMessage(rheaWideKey, {
        chat: teamChat.chatId,
        text: "status?",
      });
      // Repeat without requestId sends a distinct message (never permanently swallowed for 30 days).
      const secondPost = yield* sendMessage(rheaWideKey, {
        chat: teamChat.chatId,
        text: "status?",
      });
      assert.notStrictEqual(firstPost.message, secondPost.message);
      const readTeam = yield* chatHistory(rheaWideKey, { chat: teamChat.chatId });
      assert.deepStrictEqual(
        readTeam.messages.map((m) => m.text),
        ["status?", "status?"],
      );
      const storedMsg = Option.getOrThrow(
        yield* repo.getMessage({ orgId, messageId: firstPost.message }),
      );
      assert.strictEqual(storedMsg.body, "status?");
      assert.deepStrictEqual(storedMsg.viaCodingAgent, { label: "Work box" });

      // 2. Attachment retry with explicit requestId short-circuits without re-uploading or deleting committed files.
      let uploads = 0;
      const removed: Array<ReadonlyArray<string>> = [];
      const fakeStore = AvalonAttachmentStore.of({
        storeUpload: (file: {
          readonly bytes: Uint8Array;
          readonly name: string;
          readonly mimeType: string;
        }) =>
          Effect.sync(() => {
            uploads += 1;
            return {
              type: "file" as const,
              id: `att-${uploads}`,
              name: file.name,
              mimeType: file.mimeType,
              sizeBytes: file.bytes.byteLength,
            };
          }),
        remove: (ids: ReadonlyArray<string>) =>
          Effect.sync(() => {
            removed.push(ids);
          }),
      } as never);
      const fileInput = {
        chat: teamChat.chatId,
        text: "With file",
        requestId: "retry-file-1",
        files: [
          {
            name: "note.txt",
            mimeType: "text/plain",
            dataBase64: Buffer.from("hello").toString("base64"),
          },
        ],
      };
      const uploadedOnce = yield* sendMessage(rheaWideKey, fileInput).pipe(
        Effect.provideService(AvalonAttachmentStore, fakeStore),
      );
      const uploadedRetry = yield* sendMessage(rheaWideKey, fileInput).pipe(
        Effect.provideService(AvalonAttachmentStore, fakeStore),
      );
      assert.deepStrictEqual(uploadedRetry, uploadedOnce);
      assert.strictEqual(uploads, 1);
      assert.deepStrictEqual(removed, []);

      // 3. ask_agent repeat without requestId creates distinct turns, while requestId deduplicates;
      //    get_agent_reply(waitSeconds) returns immediately when a reply arrives via AvalonChatHub.
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${finance}, ${orgId}, 'Finance', 'lead', ${rhea.personId}, ${at})`;
      const directChat = yield* chats.createDirect(me, { orgId, agentId: finance });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES (${finance}, ${orgId}, 'Finance', 0, '{}', '[]', ${directChat.chatId})`;
      const ask1 = yield* askAgent(rheaWideKey, { agent: "Finance", text: "status?" });
      const ask2 = yield* askAgent(rheaWideKey, { agent: "Finance", text: "status?" });
      assert.notStrictEqual(ask1.turnId, ask2.turnId);
      const askDupA = yield* askAgent(rheaWideKey, {
        agent: "Finance",
        text: "status?",
        requestId: "same-ask",
      });
      const askDupB = yield* askAgent(rheaWideKey, {
        agent: "Finance",
        text: "status?",
        requestId: "same-ask",
      });
      assert.deepStrictEqual(askDupB, askDupA);

      // Timeout path: waitSeconds elapses while still_working.
      const hub = yield* AvalonChatHub;
      const subscribedTimeout = yield* Deferred.make<void>();
      const observedTimeoutHub = AvalonChatHub.of({
        ...hub,
        subscribeForViewer: (identity, only) =>
          hub
            .subscribeForViewer(identity, only)
            .pipe(Effect.tap(() => Deferred.succeed(subscribedTimeout, undefined))),
      });
      const timeoutFiber = yield* Effect.forkChild(
        agentReply(rheaWideKey, { turnId: ask1.turnId, waitSeconds: 2 }).pipe(
          Effect.provideService(AvalonChatHub, observedTimeoutHub),
        ),
      );
      yield* Deferred.await(subscribedTimeout);
      yield* TestClock.adjust(Duration.seconds(3));
      const timedOut = yield* Fiber.join(timeoutFiber);
      assert.strictEqual(timedOut.state, "still_working");

      // Immediate wakeup path: reply commits & publishes to AvalonChatHub during waitSeconds.
      const ask1Msg = Option.getOrThrow(yield* repo.getMessage({ orgId, messageId: ask1.turnId }));
      const wakeEv = ChatWake.wakeEvent(ask1Msg, finance, undefined);
      const [agentMember] = (yield* repo.listMembers({ orgId, chatId: directChat.chatId })).filter(
        (m) => m.principal._tag === "agent",
      );
      const subscribedWake = yield* Deferred.make<void>();
      const observedWakeHub = AvalonChatHub.of({
        ...hub,
        subscribeForViewer: (identity, only) =>
          hub
            .subscribeForViewer(identity, only)
            .pipe(Effect.tap(() => Deferred.succeed(subscribedWake, undefined))),
      });
      const waitFiber = yield* Effect.forkChild(
        agentReply(rheaWideKey, { turnId: ask1.turnId, waitSeconds: 30 }).pipe(
          Effect.provideService(AvalonChatHub, observedWakeHub),
        ),
      );
      yield* Deferred.await(subscribedWake);
      const replyNotice = yield* chats.notice({
        orgId,
        chatId: directChat.chatId,
        messageId: AvalonMessageId.make("reply-wait-1"),
        body: "All clear.",
        audience: "chat",
      });
      yield* sql`UPDATE avalon_messages SET author_kind = 'agent', author_member_id = ${agentMember!.memberId},
          author_agent_id = ${finance}, author_owner_person_id = ${rhea.personId}, author_thread_id = 'fin-t'
        WHERE org_id = ${orgId} AND message_id = ${replyNotice.message.messageId}`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
        VALUES ('wake-wait-1', ${orgId}, ${finance}, 'fixture', 0, 'completed', '[]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id, replied_at)
        VALUES (${wakeEv.eventId}, ${orgId}, ${finance}, 'chat.message', 'P1',
          ${JSON.stringify({ _keyReply: [replyNotice.message.messageId] })}, 0, 0, 'done', 'wake-wait-1', 1)`;
      yield* hub.publish({
        type: "message.posted",
        orgId,
        message: Option.getOrThrow(
          yield* repo.getMessage({ orgId, messageId: replyNotice.message.messageId }),
        ),
      });
      const woke = yield* Fiber.join(waitFiber);
      assert.strictEqual(woke.state, "replied");
      assert.deepStrictEqual(
        woke.messages.map((m) => m.text),
        ["All clear."],
      );
    }).pipe(Effect.scoped, Effect.provide(withChat)),
);
