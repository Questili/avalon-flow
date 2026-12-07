import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  EnvironmentId,
  KinAgentId,
  KinPersonId,
  KinPushData,
  type KinPushToken,
  KinWakeupId,
  ThreadId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as AttachmentStore from "../chat/KinAttachmentStore.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinGroups } from "../chat/KinGroups.ts";
import { KinIdentity, type AgentIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import * as Kin from "../layer.ts";
import * as ChatWake from "../lead/ChatWake.ts";
import * as OfflineCatchUp from "../host/offlineCatchUp.ts";
import { kinSecretsTest } from "../lead/layer.testkit.ts";
import { authorityLayer } from "../chat/WakeupAuthority.testkit.ts";
import type { Services } from "../KinServer.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import { migrateTaskCommentsToChats } from "../persistence/migrations/K267_TaskDiscussChats.ts";
import { KinApnsTransport, type KinApnsPush } from "../push/Apns.ts";
import { KinFcmTransport } from "../push/Fcm.ts";
import * as DesktopNotices from "../push/KinDesktopNotices.ts";
import * as Devices from "../push/KinPushDevices.ts";
import { layerTrusting } from "../push/KinPushPresence.testkit.ts";
import * as KinPushSender from "../push/KinPushSender.ts";
import * as KinWhy from "../why/KinWhy.ts";
import * as TasksKeyChat from "../tasksKey/chat.ts";
import * as TasksKeyTasks from "../tasksKey/tasks.ts";
import * as OwnerClients from "./ownerClients.ts";
import * as OwnerWork from "./ownerWork.ts";
import { KinRecords } from "./KinRecords.ts";
import { discuss, resolveTaskChatForAgent } from "./taskDiscuss.ts";

const NOW = Date.parse("2026-11-18T12:00:00.000Z");
const ISO = "2026-11-18T12:00:00.000Z";
const chief = KinAgentId.make("chief");
const zoyaId = KinPersonId.make("zoya");
const arjunId = KinPersonId.make("arjun");
const meeraId = KinPersonId.make("meera");

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* KinIdentity;
  const chats = yield* KinChatService;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const groups = yield* KinGroups;
  const records = yield* KinRecords;
  const owner = identity.owner;
  const { orgId } = owner;

  yield* sql`UPDATE kin_people SET display_name = 'Rhea' WHERE person_id = ${owner.personId}`;
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${ISO})`;
  const ownerAgentChat = yield* chats.createDirect(owner, { orgId, agentId: chief });
  const threadId = ThreadId.make("chief-thread");
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id, domain, charter)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'L0', 0, ${threadId}, '{}', '[]',
      ${ownerAgentChat.chatId}, 'chief-of-staff', 'Helps the team.')`;
  yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });

  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
    VALUES (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
           (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1),
           (${meeraId}, ${orgId}, 'meera', 'Meera', ${ISO}, 'co_owner', 1)`;
  for (const pid of [zoyaId, arjunId, meeraId]) {
    yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${`phone-${pid}`}, ${orgId}, ${pid}, ${ISO})`;
  }

  const person = (personId: KinPersonId): PersonIdentity => ({ _tag: "person", orgId, personId });
  const rhea = person(owner.personId);
  const zoya = person(zoyaId);
  const arjun = person(arjunId);
  const meera = person(meeraId);
  const chiefAgent: AgentIdentity = {
    _tag: "agent",
    orgId,
    agentId: chief,
    ownerPersonId: owner.personId,
    threadId,
  };

  const issueKey = Effect.fn("test.issueKey")(function* (
    personId: KinPersonId,
    reach: "tasks" | "everything" = "everything",
  ) {
    const sessionId = AuthSessionId.make(`key-${personId}-${reach}`);
    const subject = reach === "tasks" ? "kin-coding-agent-tasks" : "kin-coding-agent";
    yield* sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
      VALUES (${sessionId}, ${subject}, 'bearer-access-token', '["kin:tasks"]', ${ISO},
        '2026-12-18T12:00:00.000Z')`;
    yield* sql`INSERT INTO kin_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at,
        made_by_session_id)
      VALUES (${sessionId}, ${orgId}, ${personId}, 'Invented laptop', ${NOW},
        ${Date.parse("2026-12-18T12:00:00.000Z")}, ${`phone-${personId}`})`;
    return {
      holder: { orgId, personId, sessionId, reach } as const,
    };
  });

  return {
    sql,
    orgId,
    chats,
    repo,
    hub,
    groups,
    records,
    ownerAgentChat,
    rhea,
    zoya,
    arjun,
    meera,
    chiefAgent,
    issueKey,
  };
});

type Ctx = Effect.Success<typeof seed>;

const run = <A, E>(
  test: (
    ctx: Ctx,
  ) => Effect.Effect<
    A,
    E,
    SqlClient.SqlClient | Services | AttachmentStore.KinAttachmentStore | Scope.Scope
  >,
) =>
  Effect.andThen(
    TestClock.setTime(NOW),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Kin.KinServer).services);
      const ctx = yield* seed.pipe(Effect.provideContext(services));
      return yield* test(ctx).pipe(Effect.provideContext(services));
    }).pipe(
      Effect.provide(
        Layer.merge(
          Kin.layer.pipe(
            Layer.provide(kinSecretsTest),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
          ),
          AttachmentStore.layer.pipe(
            Layer.provide(Layer.mock(DocumentText.DocumentText)({})),
            Layer.provide(
              ServerConfig.layerTest(process.cwd(), {
                prefix: "kin-task-discuss-test-",
              }),
            ),
            Layer.provide(NodeServices.layer),
          ),
        ).pipe(Layer.provideMerge(environment), Layer.provideMerge(authorityLayer)),
      ),
    ),
  );

it.effect(
  "1-2. lazy task chat creation, idempotency, solo redirect to agent chat, and picking a teammate",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        // Creating a 2-person task creates NO chat yet; task detail shows discussion.chatId = null.
        const multi = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: finalise pilot deck",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "multi-1",
        });
        assert.strictEqual(multi.discussion?.chatId, null);
        assert.strictEqual(multi.discussion?.unread, 0);
        assert.deepStrictEqual(
          multi.discussion?.members
            .map((m) =>
              m.principal._tag === "person" ? m.principal.personId : m.principal.agentId,
            )
            .toSorted(),
          [ctx.rhea.personId, zoyaId].toSorted(),
        );
        const chatsBefore =
          yield* ctx.sql`SELECT 1 FROM kin_chats WHERE task_record_id = ${multi.recordId}`;
        assert.lengthOf(chatsBefore, 0);

        // Non-viewer cannot open discuss on a task they cannot see.
        const denied = yield* Effect.flip(
          discuss([ctx.arjun], { orgId: ctx.orgId, key: multi.key }),
        );
        assert.strictEqual(denied.reason, "not_found");

        // First discuss creates the ordinary team_group chat with leadAgentId = null and chat.task.
        const first = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: multi.key });
        assert.strictEqual(first._tag, "chat");
        assert.isTrue(first.created);
        assert.strictEqual(first.chat.kind, "team_group");
        assert.isNull(first.chat.leadAgentId);
        assert.deepInclude(first.chat.task, {
          key: multi.key,
          title: "Invented: finalise pilot deck",
          state: "open",
        });

        // Second discuss is idempotent (created: false, same chatId).
        const second = yield* discuss([ctx.zoya], { orgId: ctx.orgId, key: multi.key });
        assert.strictEqual(second._tag, "chat");
        assert.isFalse(second.created);
        assert.strictEqual(second.chat.chatId, first.chat.chatId);

        // Solo 1-person task: NEVER creates a 1-member group chat; returns solo with agentChatId.
        const solo = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: solo review",
          owner: { _tag: "person", personId: ctx.rhea.personId },
          clientRequestId: "solo-1",
        });
        const soloResult = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: solo.key });
        if (soloResult._tag !== "solo") return assert.fail("expected solo result");
        assert.strictEqual(soloResult.agentChatId, ctx.ownerAgentChat.chatId);
        assert.strictEqual(soloResult.agentId, chief);
        assert.strictEqual(soloResult.task.key, solo.key);
        const soloChats =
          yield* ctx.sql`SELECT 1 FROM kin_chats WHERE task_record_id = ${solo.recordId}`;
        assert.lengthOf(soloChats, 0);

        // Picking a teammate on the solo task creates a 2-person task chat and adds them to alsoOn.
        const picked = yield* discuss([ctx.rhea], {
          orgId: ctx.orgId,
          key: solo.key,
          withPersonId: zoyaId,
        });
        if (picked._tag !== "chat") return assert.fail("expected chat result");
        assert.isTrue(picked.created);
        const members = (yield* ctx.repo.listMembers(picked.chat))
          .filter((m) => m.leftAt === null && m.principal._tag === "person")
          .map((m) => (m.principal._tag === "person" ? m.principal.personId : ""))
          .toSorted();
        assert.deepStrictEqual(members, [ctx.rhea.personId, zoyaId].toSorted());
        const refreshedSolo = yield* OwnerWork.get([ctx.rhea], { orgId: ctx.orgId, key: solo.key });
        assert.isTrue(
          (refreshedSolo.alsoOn ?? []).some((p) => p._tag === "person" && p.personId === zoyaId),
        );
      }),
    ),
);

it.effect(
  "3. people follow the task: new holder/alsoOn join with earlier history, leaving task keeps chat, losing access removes from chat",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const project = yield* OwnerClients.createProject([ctx.rhea], {
          orgId: ctx.orgId,
          name: "Invented Launch",
          clientRequestId: "proj-1",
        });
        // Make project private to Rhea + Zoya + Arjun.
        yield* OwnerClients.projectPeople([ctx.rhea], {
          orgId: ctx.orgId,
          key: project.key,
          add: [
            { _tag: "person", personId: zoyaId },
            { _tag: "person", personId: arjunId },
          ],
        });
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: prepare press kit",
          owner: { _tag: "person", personId: zoyaId },
          project: project.key,
          clientRequestId: "press-1",
        });

        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat result");
        const chatId = opened.chat.chatId;

        // Post an earlier message BEFORE Arjun joins.
        yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "Invented earlier note before Arjun joined.",
          clientMessageId: "early-1",
        });

        // Adding Arjun to alsoOn automatically joins him with preserved earlier history.
        let latest = yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          alsoOn: [{ _tag: "person", personId: arjunId }],
        });
        const arjunHistory = yield* ctx.chats.history(ctx.arjun, {
          chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        });
        assert.deepStrictEqual(
          arjunHistory.messages.map((m) => m.body),
          ["Invented earlier note before Arjun joined."],
        );

        // Removing Arjun from alsoOn leaves him in the task chat (he still sees the project).
        latest = yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: latest.rev,
          alsoOn: [],
        });
        const arjunStillIn = yield* ctx.repo.activeMember({
          orgId: ctx.orgId,
          chatId,
          principal: ctx.arjun,
        });
        assert.isTrue(Option.isSome(arjunStillIn));

        // Removing Arjun from the private project revokes his access -> removed from the task chat.
        yield* OwnerClients.projectPeople([ctx.rhea], {
          orgId: ctx.orgId,
          key: project.key,
          remove: [{ _tag: "person", personId: arjunId }],
        });
        const arjunAfterProject = yield* ctx.repo.activeMember({
          orgId: ctx.orgId,
          chatId,
          principal: ctx.arjun,
        });
        assert.isTrue(Option.isNone(arjunAfterProject));

        // Reassigning the task to Rhea and marking it sensitive (private to owner level)
        // revokes Zoya's access -> removes Zoya from the task chat.
        const reassigned = yield* OwnerWork.assign([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          to: { _tag: "person", personId: ctx.rhea.personId },
          rev: latest.rev,
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: reassigned.rev,
          sensitive: true,
        });
        const zoyaAfterSensitive = yield* ctx.repo.activeMember({
          orgId: ctx.orgId,
          chatId,
          principal: ctx.zoya,
        });
        assert.isTrue(Option.isNone(zoyaAfterSensitive));
      }),
    ),
);

it.effect(
  "4-5. no default AI answerer, explicit @mention wakes only that agent, dropped task chat is read-only",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: vendor shortlist",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "vendor-1",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat result");
        const chatId = opened.chat.chatId;

        // Admitting Chief of staff to the task chat NEVER sets leadAgentId.
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId,
          principal: { _tag: "agent", agentId: chief },
        });
        const afterAdmit = Option.getOrThrow(yield* ctx.repo.getChat({ orgId: ctx.orgId, chatId }));
        assert.isNull(afterAdmit.leadAgentId);

        // Start ChatWake subscriber so message.posted events run through real wake rules.
        yield* Layer.build(ChatWake.layer.pipe(Layer.provide(OfflineCatchUp.layer)));

        // Teammates talking without @mention wakes ZERO agents and grants ZERO floor.
        yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "Zoya, did the vendor send numbers?",
          clientMessageId: "talk-1",
        });
        yield* TestClock.adjust("50 millis");
        const wakesAfterPlain = yield* ctx.sql`SELECT event_id FROM kin_events
          WHERE org_id = ${ctx.orgId} AND tag = 'chat.message'`;
        assert.lengthOf(wakesAfterPlain, 0);

        // Explicitly @naming Chief of staff wakes Chief of staff.
        const chiefMember = (yield* ctx.repo.listMembers({ orgId: ctx.orgId, chatId })).find(
          (m) => m.leftAt === null && m.principal._tag === "agent" && m.principal.agentId === chief,
        )!;
        yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "@Chief of staff pull last quarter's vendor rate.",
          mentions: [chiefMember.memberId],
          clientMessageId: "mention-1",
        });
        yield* TestClock.adjust("50 millis");
        const wakesAfterMention = yield* ctx.sql<{ agentId: string }>`SELECT agent_id AS "agentId"
          FROM kin_events WHERE org_id = ${ctx.orgId} AND tag = 'chat.message'`;
        assert.deepStrictEqual(wakesAfterMention, [{ agentId: chief }]);

        // Follow-up unmentioned message still wakes nobody.
        yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "Got it, checking on my side too.",
          clientMessageId: "talk-2",
        });
        yield* TestClock.adjust("50 millis");
        const wakesAfterFollowup = yield* ctx.sql`SELECT event_id FROM kin_events
          WHERE org_id = ${ctx.orgId} AND tag = 'chat.message'`;
        assert.lengthOf(wakesAfterFollowup, 1);

        // Subscribe to chat events, wait for snapshot so hub subscription is live, then drop task.
        const events = yield* Stream.toQueue(ctx.chats.subscribe(ctx.rhea, { chatId }), {
          capacity: "unbounded",
        });
        const snap = yield* Queue.take(events);
        assert.strictEqual(snap._tag, "backlog");
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          state: "dropped",
        });
        const taskEvent = yield* Queue.take(events);
        if (taskEvent._tag !== "task") return assert.fail("expected task stream event");
        assert.strictEqual(taskEvent.task.state, "dropped");

        // Dropped task chat stays readable, but sending is refused.
        const history = yield* ctx.chats.history(ctx.zoya, {
          chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.isAbove(history.messages.length, 0);
        const refusedSend = yield* Effect.flip(
          ctx.chats.send(ctx.zoya, {
            chatId,
            body: "Late note",
            clientMessageId: "dropped-send",
          }),
        );
        assert.strictEqual(
          refusedSend._tag === "KinChatError" ? refusedSend.reason : undefined,
          "invalid_state",
        );
      }),
    ),
);

it.effect(
  "6. unread message from teammate lifts open task into Waiting on you (needsYou) and markRead clears it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: review catering menu",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "menu-1",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat result");
        const chatId = opened.chat.chatId;

        // Before any message: task is in waiting (Rhea asked Zoya), NOT needsYou.
        const before = yield* OwnerWork.list([ctx.rhea], { orgId: ctx.orgId, byMove: true });
        assert.strictEqual(before.moves?.find((m) => m.key === task.key)?.group, "waiting");

        // Zoya sends a message -> task lifts into needsYou for Rhea with unread: 1.
        const msg = yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "Can you approve the vegetarian option?",
          clientMessageId: "menu-msg-1",
        });
        const during = yield* OwnerWork.list([ctx.rhea], { orgId: ctx.orgId, byMove: true });
        const moveDuring = during.moves?.find((m) => m.key === task.key);
        assert.strictEqual(moveDuring?.group, "needsYou");
        assert.isNull(moveDuring?.under ?? null);
        const rowDuring = during.records.find((r) => r.key === task.key);
        assert.strictEqual(rowDuring?.discussion?.chatId, chatId);
        assert.strictEqual(rowDuring?.discussion?.unread, 1);
        assert.strictEqual(
          rowDuring?.discussion?.lastMessage?.body,
          "Can you approve the vegetarian option?",
        );

        // Rhea reads the task chat -> task drops back out of needsYou and unread = 0.
        yield* ctx.chats.markRead(ctx.rhea, { chatId, seq: msg.seq });
        const after = yield* OwnerWork.list([ctx.rhea], { orgId: ctx.orgId, byMove: true });
        assert.strictEqual(after.moves?.find((m) => m.key === task.key)?.group, "waiting");
        const afterSheet = yield* OwnerWork.get([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        assert.strictEqual(afterSheet.discussion?.unread, 0);
      }),
    ),
);

it.effect(
  "7. coding agent send_message/read_chat with task + files, tasks-reach scoping, company agent kin_chat_post/read, and deprecation errors",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: ship API patch",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "patch-1",
        });
        const zoyaTasksKey = yield* ctx.issueKey(zoyaId, "tasks");

        // Tasks-only key can post text + a base64 file to `task`, and read it back via `read_chat(task)`.
        const fileBytes = Buffer.from("patch-diff-content").toString("base64");
        const sent = yield* TasksKeyChat.sendMessage(zoyaTasksKey.holder, {
          task: task.key,
          text: "Uploaded the patch summary.",
          files: [{ name: "summary.txt", mimeType: "text/plain", dataBase64: fileBytes }],
          requestId: "patch-upload-1",
        });
        assert.isTrue(sent.sent);
        assert.lengthOf(sent.files ?? [], 1);
        assert.strictEqual(sent.files![0]!.name, "summary.txt");

        // File access follows chat membership: Rhea & Zoya can read it; Arjun cannot.
        const fileId = sent.files![0]!.id;
        assert.isTrue(yield* ctx.chats.attachmentReadable([ctx.rhea], fileId));
        assert.isTrue(yield* ctx.chats.attachmentReadable([ctx.zoya], fileId));
        assert.isFalse(yield* ctx.chats.attachmentReadable([ctx.arjun], fileId));

        // Tasks-only key can read the task chat via `task`, but is refused an arbitrary `chat` id.
        const readBack = yield* TasksKeyChat.chatHistory(zoyaTasksKey.holder, { task: task.key });
        assert.lengthOf(readBack.messages, 1);
        assert.include(readBack.messages[0]!.text, "Uploaded the patch summary.");
        const directDenied = yield* Effect.flip(
          TasksKeyChat.chatHistory(zoyaTasksKey.holder, { chat: sent.chat }),
        );
        assert.strictEqual(directDenied.reason, "not_found");

        // get_task returns chat, unread, lastLine, messages.
        const sheet = yield* TasksKeyTasks.getMine(zoyaTasksKey.holder, task.key);
        assert.strictEqual(sheet.chat, sent.chat);
        assert.lengthOf(sheet.messages, 1);
        assert.strictEqual(sheet.messages[0]!.files?.[0]?.name, "summary.txt");

        // Old comment_on_task returns a clear deprecation error naming send_message + task.
        const removedErr = yield* Effect.flip(TasksKeyTasks.commentRemoved(task.key));
        assert.strictEqual(removedErr.reason, "invalid_state");
        assert.include(removedErr.message, "send_message");
        assert.include(removedErr.message, task.key);

        // Company agent posts to task chat via resolveTaskChatForAgent + KinChatService.send.
        const wakeupId = KinWakeupId.make("agent-task-wake-1");
        yield* ctx.sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
          VALUES (${wakeupId}, ${ctx.orgId}, ${chief}, ${ctx.chiefAgent.threadId}, 'test', ${NOW}, 'running', '[]', 'owner_only')`;
        const agentChatId = yield* resolveTaskChatForAgent(ctx.chiefAgent, task.key, "post");
        assert.strictEqual(agentChatId, sent.chat);
        const agentMsg = yield* ctx.chats.send(
          { ...ctx.chiefAgent, wakeupId },
          {
            chatId: agentChatId!,
            body: "CI checks passed on the patch.",
            intent: "evidence",
            clientMessageId: "agent-task-post-1",
          },
        );
        assert.strictEqual(agentMsg.status, "posted");
        const afterAgent = yield* ctx.chats.history(ctx.rhea, {
          chatId: sent.chat,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.isTrue(afterAgent.messages.some((m) => m.body === "CI checks passed on the patch."));
      }),
    ),
);

it.effect(
  "8. migration K267_TaskDiscussChats moves standing work comments + files idempotently, skips uncommented tasks and pnote_* project notes, and keeps tables",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const taskWithComments = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: migrated task",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "mig-1",
        });
        const taskWithoutComments = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: untouched task",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "mig-2",
        });
        const project = yield* OwnerClients.createProject([ctx.rhea], {
          orgId: ctx.orgId,
          name: "Invented: project with note",
          clientRequestId: "mig-proj",
        });

        const fileJson = JSON.stringify([
          {
            id: "kin-chat-00000000-0000-4000-8000-000000000001-pdf",
            name: "quote.pdf",
            mimeType: "application/pdf",
            sizeBytes: 1234,
          },
        ]);
        // Seed 2 standing work comments (human with file + agent), 1 removed work comment, and 1 pnote_* project note.
        yield* ctx.sql`INSERT INTO kin_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES
            (${ctx.orgId}, 'cmt_1', ${taskWithComments.recordId}, 1, 'person', ${zoyaId},
              'First standing comment', ${fileJson}, 'h1', ${NOW - 20_000}, NULL),
            (${ctx.orgId}, 'cmt_2', ${taskWithComments.recordId}, 2, 'agent', ${chief},
              'Agent follow-up comment', '[]', 'h2', ${NOW - 10_000}, NULL),
            (${ctx.orgId}, 'cmt_3', ${taskWithComments.recordId}, 3, 'person', ${ctx.rhea.personId},
              'Removed comment', '[]', 'h3', ${NOW - 5_000}, ${NOW - 1_000}),
            (${ctx.orgId}, 'pnote_1', ${project.recordId}, 1, 'person', ${ctx.rhea.personId},
              'Pinned project guidance', '[]', 'h4', ${NOW - 15_000}, NULL)`;

        // Run migration TWICE to prove idempotency.
        yield* migrateTaskCommentsToChats();
        yield* migrateTaskCommentsToChats();

        // Only taskWithComments got a chat.
        const chats = yield* ctx.sql<{
          chatId: string;
          taskRecordId: string;
          leadAgentId: string | null;
        }>`
          SELECT chat_id AS "chatId", task_record_id AS "taskRecordId", lead_agent_id AS "leadAgentId"
          FROM kin_chats WHERE org_id = ${ctx.orgId} AND task_record_id IS NOT NULL`;
        assert.lengthOf(chats, 1);
        assert.strictEqual(chats[0]!.taskRecordId, taskWithComments.recordId);
        assert.isNull(chats[0]!.leadAgentId);

        // Untouched task and project got NO chat.
        const untouched = yield* ctx.sql`SELECT 1 FROM kin_chats
          WHERE org_id = ${ctx.orgId} AND task_record_id IN (${taskWithoutComments.recordId}, ${project.recordId})`;
        assert.lengthOf(untouched, 0);

        // Exactly 2 migrated messages, in order, with file link and zero duplicates.
        const chatId = chats[0]!.chatId;
        const msgs = yield* ctx.sql<{
          authorKind: string;
          body: string;
          attachmentsJson: string | null;
        }>`
          SELECT author_kind AS "authorKind", body, attachments_json AS "attachmentsJson"
          FROM kin_messages WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} ORDER BY seq`;
        assert.deepStrictEqual(msgs, [
          { authorKind: "human", body: "First standing comment", attachmentsJson: fileJson },
          { authorKind: "agent", body: "Agent follow-up comment", attachmentsJson: null },
        ]);

        // Migrated file is registered in kin_message_attachments.
        const attRows = yield* ctx.sql<{
          attachmentId: string;
        }>`SELECT attachment_id AS "attachmentId"
          FROM kin_message_attachments WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`;
        assert.deepStrictEqual(attRows, [
          { attachmentId: "kin-chat-00000000-0000-4000-8000-000000000001-pdf" },
        ]);

        // Active agents in migrated task chat = 0 (agent member row has left_at set).
        const activeAgents = yield* ctx.sql`SELECT 1 FROM kin_chat_members
          WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}
            AND principal_kind = 'agent' AND left_at IS NULL`;
        assert.lengthOf(activeAgents, 0);

        // Project note row and comment tables are preserved intact.
        const pnotes = yield* ctx.sql<{ body: string }>`SELECT body FROM kin_record_comments
          WHERE org_id = ${ctx.orgId} AND comment_id = 'pnote_1'`;
        assert.deepStrictEqual(pnotes, [{ body: "Pinned project guidance" }]);
      }),
    ),
);

it.effect(
  "9. push notifications: 2-person task chat rings on every message; 3-person task chat rings on mention and stays quiet otherwise",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const sent: Array<KinApnsPush> = [];
        const apns = Layer.succeed(KinApnsTransport, {
          status: "ready",
          send: (push) =>
            Effect.sync(() => {
              sent.push(push);
              return { status: 200, reason: undefined };
            }),
        });
        const fcm = Layer.succeed(KinFcmTransport, {
          status: "unconfigured",
          send: () => Effect.succeed({ status: 200, reason: undefined }),
        });
        const pushLayer = Layer.fresh(KinPushSender.layer).pipe(
          Layer.provideMerge(
            Layer.mergeAll(Devices.layer, layerTrusting, apns, fcm, DesktopNotices.layer),
          ),
          Layer.provide(MemoryCache.layer),
          Layer.provide(
            Layer.mock(ServerEnvironment.ServerEnvironment)({
              getEnvironmentId: Effect.succeed(EnvironmentId.make("env_kin")),
            }),
          ),
          Layer.provide(KinWhy.layer),
        );
        yield* Effect.gen(function* () {
          const sender = yield* KinPushSender.KinPushSender;
          const devices = yield* Devices.KinPushDevices;
          const decodePushData = Schema.decodeUnknownEffect(KinPushData);
          const rheaToken = "a".repeat(64) as KinPushToken;
          const arjunToken = "b".repeat(64) as KinPushToken;
          yield* ctx.sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
            VALUES ('dev-rhea', 'ios', 'bearer-access-token', '["kin:chat"]', ${ISO}, '2026-12-18T12:00:00.000Z'),
                   ('dev-arjun', 'ios', 'bearer-access-token', '["kin:chat"]', ${ISO}, '2026-12-18T12:00:00.000Z')`;
          yield* ctx.sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
              dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
            VALUES (${ctx.orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')
            ON CONFLICT (org_id) DO UPDATE SET time_zone = 'UTC', quiet_hours_json = '{}'`;
          yield* ctx.sql`UPDATE kin_people SET time_zone = 'UTC' WHERE org_id = ${ctx.orgId}`;
          yield* devices.register(
            {
              session: {
                sessionId: AuthSessionId.make("dev-rhea"),
                subject: "ios",
                method: "bearer-access-token",
                scopes: [],
              },
              people: [ctx.rhea],
            },
            { orgId: ctx.orgId, token: rheaToken, platform: "ios", apsEnvironment: "development" },
          );
          yield* devices.register(
            {
              session: {
                sessionId: AuthSessionId.make("dev-arjun"),
                subject: "ios",
                method: "bearer-access-token",
                scopes: [],
              },
              people: [ctx.arjun],
            },
            { orgId: ctx.orgId, token: arjunToken, platform: "ios", apsEnvironment: "development" },
          );

          const notify = (notification: KinPushSender.KinPushNotification) =>
            sender.notify(notification).pipe(Effect.flatMap(Fiber.join));

          // 2-person task chat (Rhea + Zoya): message rings for Rhea and lands on chat.
          const twoPerson = yield* OwnerWork.create([ctx.rhea], {
            orgId: ctx.orgId,
            title: "Invented: 2-person push task",
            owner: { _tag: "person", personId: zoyaId },
            clientRequestId: "push-2p",
          });
          const opened2 = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: twoPerson.key });
          if (opened2._tag !== "chat") return assert.fail("expected chat result");
          const msg2 = yield* ctx.chats.send(ctx.zoya, {
            chatId: opened2.chat.chatId,
            body: "Ready for your eyes.",
            clientMessageId: "push-2p-msg",
          });
          yield* notify({ _tag: "message", orgId: ctx.orgId, messageId: msg2.messageId });
          const rheaPush = sent.find((p) => p.token === rheaToken);
          assert.isDefined(rheaPush);
          const payload2 = rheaPush!.payload as { aps?: { alert?: unknown }; body?: unknown };
          assert.isDefined(payload2.aps?.alert);
          const data2 = yield* decodePushData(payload2.body);
          assert.deepStrictEqual(data2.landing, {
            _tag: "chat",
            chatId: opened2.chat.chatId,
            messageId: msg2.messageId,
          });

          // 3-person task chat (Rhea + Zoya + Arjun): plain message stays quiet for Arjun; @Arjun rings.
          sent.length = 0;
          const threePerson = yield* OwnerWork.create([ctx.rhea], {
            orgId: ctx.orgId,
            title: "Invented: 3-person push task",
            owner: { _tag: "person", personId: zoyaId },
            alsoOn: [{ _tag: "person", personId: arjunId }],
            clientRequestId: "push-3p",
          });
          const opened3 = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: threePerson.key });
          if (opened3._tag !== "chat") return assert.fail("expected chat result");
          const plain3 = yield* ctx.chats.send(ctx.zoya, {
            chatId: opened3.chat.chatId,
            body: "General update for the group.",
            clientMessageId: "push-3p-plain",
          });
          yield* notify({ _tag: "message", orgId: ctx.orgId, messageId: plain3.messageId });
          const arjunQuiet = sent.find((p) => p.token === arjunToken);
          assert.isUndefined(
            (arjunQuiet?.payload as { aps?: { alert?: unknown } } | undefined)?.aps?.alert,
          );

          sent.length = 0;
          const arjunMember = (yield* ctx.repo.listMembers(opened3.chat)).find(
            (m) =>
              m.leftAt === null &&
              m.principal._tag === "person" &&
              m.principal.personId === arjunId,
          )!;
          const mention3 = yield* ctx.chats.send(ctx.zoya, {
            chatId: opened3.chat.chatId,
            body: "@Arjun can you check this?",
            mentions: [arjunMember.memberId],
            clientMessageId: "push-3p-mention",
          });
          yield* notify({ _tag: "message", orgId: ctx.orgId, messageId: mention3.messageId });
          const arjunRing = sent.find((p) => p.token === arjunToken);
          assert.isDefined(arjunRing);
          const payload3 = arjunRing!.payload as { aps?: { alert?: unknown }; body?: unknown };
          assert.isDefined(payload3.aps?.alert);
          const data3 = yield* decodePushData(payload3.body);
          assert.deepStrictEqual(data3.landing, {
            _tag: "chat",
            chatId: opened3.chat.chatId,
            messageId: mention3.messageId,
          });
        }).pipe(Effect.provide(pushLayer));
      }),
    ),
);
