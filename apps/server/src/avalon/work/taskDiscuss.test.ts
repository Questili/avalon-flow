import { assert, it } from "@effect/vitest";
import {
  AuthAvalonChatScope,
  AuthSessionId,
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  EnvironmentId,
  AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX,
  AVALON_TASK_DISCUSSION_PREVIEW_MAX,
  AvalonAgentId,
  AvalonChatId,
  type AvalonChatListEvent,
  type AvalonChatSummary,
  type AvalonMemberId,
  AvalonPersonId,
  AvalonPushData,
  type AvalonPushToken,
  AvalonRecordKey,
  AvalonMessageId,
  AvalonWakeupId,
  avalonPeopleChatTeamId,
  avalonDeptScopeId,
  ThreadId,
  STORED_ID,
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
import * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { SessionStore } from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import { chatPeople, sendFiles } from "../files/chatFiles.ts";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import { AvalonIdentity, type AgentIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import * as Avalon from "../layer.ts";
import * as ChatWake from "../lead/ChatWake.ts";
import { sharedToolAllowed } from "../lead/SharedTools.ts";
import { destination, ownerOnlyChat, turnAudience, turnPeople } from "../lead/Audience.ts";
import { AvalonStop } from "../lead/AvalonStop.ts";
import { liveScopes } from "../access/liveScopes.ts";
import * as OfflineCatchUp from "../host/offlineCatchUp.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { authorityLayer } from "../chat/WakeupAuthority.testkit.ts";
import type { Services } from "../AvalonServer.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as AvalonPeople from "../people/AvalonPeople.ts";
import { migrateTaskCommentsToChats } from "../persistence/migrations/K270_TaskDiscussChats.ts";
import { AvalonApnsTransport, type AvalonApnsPush } from "../push/Apns.ts";
import { AvalonFcmTransport } from "../push/Fcm.ts";
import * as DesktopNotices from "../push/AvalonDesktopNotices.ts";
import * as Devices from "../push/AvalonPushDevices.ts";
import { layerTrusting } from "../push/AvalonPushPresence.testkit.ts";
import * as AvalonPushSender from "../push/AvalonPushSender.ts";
import * as TasksKeyChat from "../tasksKey/chat.ts";
import * as TasksKeyTasks from "../tasksKey/tasks.ts";
import * as OwnerClients from "./ownerClients.ts";
import * as Deals from "./deals.ts";
import { AvalonShell } from "../shell/AvalonShell.ts";
import { readableSources } from "../memory/quoteAccess.ts";
import * as OwnerWork from "./ownerWork.ts";
import { dealLink } from "./promises.ts";
import { AvalonImport } from "./AvalonImport.ts";
import { AvalonRecords, type Tick } from "./AvalonRecords.ts";
import { discuss, resolveTaskChatForAgent } from "./taskDiscuss.ts";
import { makeAvalonWorkHandlers } from "./rpcHandlers.ts";
import { presetDefinition } from "./registers.ts";
import { makeWorkStream } from "./workStream.ts";

const NOW = Date.parse("2026-11-18T12:00:00.000Z");
const ISO = "2026-11-18T12:00:00.000Z";
const chief = AvalonAgentId.make("chief");
const zoyaId = AvalonPersonId.make("zoya");
const arjunId = AvalonPersonId.make("arjun");
const meeraId = AvalonPersonId.make("meera");

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* AvalonIdentity;
  const chats = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const groups = yield* AvalonGroups;
  const records = yield* AvalonRecords;
  const owner = identity.owner;
  const { orgId } = owner;

  yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE person_id = ${owner.personId}`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${ISO})`;
  const ownerAgentChat = yield* chats.createDirect(owner, { orgId, agentId: chief });
  const threadId = ThreadId.make("chief-thread");
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id, domain, charter)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'L0', 0, ${threadId}, '{}', '[]',
      ${ownerAgentChat.chatId}, 'chief-of-staff', 'Helps the team.')`;
  yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });

  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
    VALUES (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
           (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1),
           (${meeraId}, ${orgId}, 'meera', 'Meera', ${ISO}, 'co_owner', 1)`;
  for (const pid of [zoyaId, arjunId, meeraId]) {
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${`phone-${pid}`}, ${orgId}, ${pid}, ${ISO})`;
  }

  const person = (personId: AvalonPersonId): PersonIdentity => ({
    _tag: "person",
    orgId,
    personId,
  });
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
    personId: AvalonPersonId,
    reach: "tasks" | "everything" = "everything",
  ) {
    const sessionId = AuthSessionId.make(`key-${personId}-${reach}`);
    const subject = reach === "tasks" ? STORED_ID.codingAgentTasks : STORED_ID.codingAgent;
    yield* sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
      VALUES (${sessionId}, ${subject}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO},
        '2026-12-18T12:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at,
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
    SqlClient.SqlClient | Services | AttachmentStore.AvalonAttachmentStore | Scope.Scope
  >,
) =>
  Effect.andThen(
    TestClock.setTime(NOW),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const ctx = yield* seed.pipe(Effect.provideContext(services));
      return yield* test(ctx).pipe(Effect.provideContext(services));
    }).pipe(
      Effect.provide(
        Layer.merge(
          Avalon.layer.pipe(
            Layer.provide(avalonSecretsTest),
            Layer.provide(
              ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
            ),
          ),
          AttachmentStore.layer.pipe(
            Layer.provide(Layer.mock(DocumentText.DocumentText)({})),
            Layer.provide(
              ServerConfig.layerTest(process.cwd(), {
                prefix: "avalon-task-discuss-test-",
              }),
            ),
            Layer.provide(NodeServices.layer),
          ),
        ).pipe(Layer.provideMerge(environment), Layer.provideMerge(authorityLayer)),
      ),
    ),
  );

it.effect(
  "invoice discussions require an invitation and current invoice access, even for co-owners",
  () =>
    run(({ sql, orgId, groups, chats, records, ownerAgentChat, rhea, meera, arjun }) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
        const { row } = yield* records.create(
          orgId,
          { actor: rhea, via: "owner" },
          {
            list: "invoices",
            originKey: "pilot-invoice",
            title: "Invented pilot invoice",
            owner: rhea,
            state: "open",
            amount: { minor: 100_00, currency: "EUR" },
          },
        );
        assert.deepStrictEqual(
          yield* sql`SELECT scope_id AS scope FROM avalon_records WHERE org_id = ${orgId} AND record_id = ${row.recordId}`,
          [{ scope: AVALON_SCOPE_OWNERS }],
        );
        const input = { orgId, key: AvalonRecordKey.make(row.key), invoice: true as const };
        const directRead = {
          chatId: ownerAgentChat.chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        };
        const before = (yield* chats.history(rhea, directRead)).messages;
        // A different live lead is never a fallback for Finance.
        yield* Effect.flip(groups.discussInvoice([rhea], input));
        yield* sql`UPDATE avalon_leads SET domain = 'finance', name = 'Finance' WHERE org_id = ${orgId} AND agent_id = ${chief}`;
        yield* Effect.flip(groups.discussInvoice([], input));
        yield* Effect.flip(groups.discussInvoice([arjun], input));
        yield* Effect.flip(groups.discussInvoice([rhea], { ...input, withPersonId: meeraId }));
        const opened = yield* groups.discussInvoice([rhea], input);
        assert.strictEqual(opened._tag, "chat");
        const { chatId } = opened.chat;
        assert.notStrictEqual(chatId, ownerAgentChat.chatId);
        assert.strictEqual(opened.chat.leadAgentId, chief);
        const group = yield* groups.members([rhea], { chatId });
        assert.deepStrictEqual(
          group.members.map((m) => m.principal),
          [
            { _tag: "person", personId: rhea.personId },
            { _tag: "agent", agentId: chief },
          ],
        );
        assert.deepStrictEqual(
          group.invoiceReaders?.toSorted(),
          [meeraId, rhea.personId].toSorted(),
        );
        const reopened = yield* groups.discussInvoice([rhea], input);
        assert.strictEqual(reopened._tag, "chat");
        assert.strictEqual(reopened.chat.chatId, chatId);
        assert.isFalse(reopened.created);
        const read = { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 };
        yield* chats.send(rhea, {
          chatId,
          body: "Before the invite",
          clientMessageId: "invoice-early",
        });
        yield* Effect.flip(chats.history(meera, read));
        const services = yield* Effect.context<Services>();
        const rpc = yield* makeAvalonWorkHandlers({
          sessionId: AuthSessionId.make(`phone-${meeraId}`),
          subject: "browser",
          method: "bearer-access-token",
          scopes: [AuthAvalonChatScope],
        }).pipe(
          Effect.provideService(Avalon.AvalonServer, {
            services: Option.some(services),
            taskCardUpdater: Layer.empty,
            subscribeForViewer: Option.none(),
          }),
        );
        const other = yield* rpc["avalon.work.discuss"](input);
        if (other._tag !== "chat") return assert.fail("expected an invoice discussion");
        assert.notStrictEqual(other.chat.chatId, chatId);
        yield* Effect.flip(chats.history(rhea, { ...read, chatId: other.chat.chatId }));
        const scopes = liveScopes(sql);
        yield* scopes.syncMemberships(orgId);
        const widening = yield* Effect.flip(
          scopes.transferScope(
            orgId,
            { _tag: "person", personId: rhea.personId, ownTap: true },
            { table: "avalon_chats", entityId: chatId, nextScopeId: AVALON_SCOPE_COMPANY },
          ),
        );
        assert.match(widening.message, /invite-only/);
        yield* Effect.flip(groups.addMember([rhea], { chatId, principal: arjun }));
        yield* Effect.flip(
          groups.addMember([rhea], { chatId, principal: { _tag: "agent", agentId: chief } }),
        );
        const blocked = yield* Effect.flip(groups.addMember([rhea], { chatId, principal: meera }));
        assert.match(blocked.message, /stop its reply/);
        yield* Effect.flip(chats.history(meera, read));
        yield* (yield* AvalonStop).stopAll([rhea], { chatId });
        yield* groups.addMember([rhea], { chatId, principal: meera, showEarlier: true });
        assert.isEmpty((yield* chats.history(meera, read)).messages);
        yield* chats.send(rhea, {
          chatId,
          body: "After the invite",
          clientMessageId: "invoice-late",
        });
        assert.deepStrictEqual(
          (yield* chats.history(meera, read)).messages.map((m) => m.body),
          ["After the invite"],
        );
        assert.deepStrictEqual((yield* chats.history(rhea, directRead)).messages, before);
        assert.strictEqual((yield* records.get(orgId, row.key))?.rev, row.rev);
        // Change access without first pruning membership: every read and write must still fail closed.
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${meeraId}`;
        yield* scopes.syncMemberships(orgId);
        yield* Effect.flip(OwnerWork.get([meera], { orgId, key: input.key }));
        yield* Effect.flip(chats.history(meera, read));
        yield* Effect.flip(rpc["avalon.work.discuss"](input));
        yield* Effect.flip(groups.members([meera], { chatId }));
        yield* Effect.flip(
          chats.send(meera, { chatId, body: "No access", clientMessageId: "invoice-revoked" }),
        );
        yield* records.pruneTaskChats(orgId);
        const repo = yield* AvalonChatRepository;
        assert.isNotNull(Option.getOrThrow(yield* repo.getChat(other.chat)).archivedAt);
        assert.isTrue(
          (yield* repo.listMembers(other.chat)).every((member) => member.leftAt !== null),
        );
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${meeraId}`;
        yield* scopes.syncMemberships(orgId);
        yield* OwnerWork.get([meera], { orgId, key: input.key });
        yield* Effect.flip(chats.history(meera, read));
        yield* Effect.flip(chats.history(meera, { ...read, chatId: other.chat.chatId }));
        const fresh = yield* groups.discussInvoice([meera], input);
        assert.isTrue(fresh.created);
        assert.notStrictEqual(fresh.chat.chatId, other.chat.chatId);
      }),
    ),
);

const peopleForAccessChanges = AvalonPeople.AvalonPeople.pipe(
  Effect.provide(
    AvalonPeople.layer.pipe(
      Layer.provide(Layer.mock(SessionStore)({ cookieName: "test", legacyCookieName: undefined })),
    ),
  ),
);

it.effect(
  "invoice discussions transfer to a remaining Finance reader, then close when Money is revoked",
  () =>
    run(({ sql, orgId, groups, chats, records, repo, rhea, meera, zoya, arjun }) =>
      Effect.gen(function* () {
        const people = yield* peopleForAccessChanges;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('invoice-owner', ${orgId}, ${rhea.personId}, ${NOW})`;
        const ownerSession = {
          sessionId: AuthSessionId.make("invoice-owner"),
          subject: "owner",
          method: "bearer-access-token" as const,
          scopes: [AuthAvalonChatScope],
        };
        yield* people.setPlaces(ownerSession, { orgId, personId: zoyaId, money: true });
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
        yield* sql`UPDATE avalon_leads SET domain = 'finance', name = 'Finance' WHERE org_id = ${orgId} AND agent_id = ${chief}`;
        const { row } = yield* records.create(
          orgId,
          { actor: rhea, via: "owner" },
          {
            list: "invoices",
            originKey: "shared-invoice",
            title: "Invented invoice for Finance",
            owner: rhea,
            state: "open",
            amount: { minor: 12500, currency: "EUR" },
            team: true,
          },
        );
        const input = { orgId, key: AvalonRecordKey.make(row.key) };
        assert.deepStrictEqual(
          yield* sql`SELECT scope_id AS scope FROM avalon_records WHERE org_id = ${orgId} AND record_id = ${row.recordId}`,
          [{ scope: avalonDeptScopeId("finance") }],
        );
        assert.strictEqual((yield* OwnerWork.get([zoya], input)).amount?.minor, 12500);
        yield* Effect.flip(OwnerWork.get([arjun], input));
        const { chat } = yield* groups.discussInvoice([meera], { ...input, invoice: true });
        const { chatId } = chat;
        const before = yield* groups.members([meera], { chatId });
        assert.isTrue(before.invoiceReaders?.includes(zoyaId));
        assert.isFalse(before.invoiceReaders?.includes(arjunId));
        yield* Effect.flip(groups.addMember([meera], { chatId, principal: arjun }));
        yield* groups.addMember([meera], { chatId, principal: zoya });
        yield* people.setAccess(ownerSession, { orgId, personId: meeraId, access: "member" });
        yield* Effect.flip(groups.members([meera], { chatId }));
        const remaining = yield* groups.members([zoya], { chatId });
        assert.isTrue(remaining.canManage);
        assert.isTrue(remaining.canStopAgents);
        assert.isFalse(remaining.canClear);
        assert.isFalse(remaining.invoiceReaders?.includes(meeraId));
        assert.deepStrictEqual(
          remaining.members
            .filter((m) => m.leftAt === null && m.role === "owner")
            .map((m) => m.principal),
          [{ _tag: "person", personId: zoyaId }],
        );
        yield* chats.send(zoya, {
          chatId,
          body: "Check this invoice",
          clientMessageId: "invoice-left",
        });
        yield* people.setPlaces(ownerSession, { orgId, personId: zoyaId, money: false });
        yield* Effect.flip(OwnerWork.get([zoya], input));
        assert.isEmpty(
          yield* sql`SELECT event_id FROM avalon_events
          WHERE org_id = ${orgId} AND json_extract(json, '$.chatId') = ${chatId}
            AND state IN ('queued', 'claimed')`,
        );
        assert.isNotNull(Option.getOrThrow(yield* repo.getChat(chat)).archivedAt);
        assert.isTrue((yield* repo.listMembers(chat)).every((member) => member.leftAt !== null));
        yield* people.setPlaces(ownerSession, { orgId, personId: zoyaId, money: true });
        yield* OwnerWork.get([zoya], input);
        yield* Effect.flip(
          chats.history(zoya, { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 }),
        );
      }),
    ),
);

it.effect(
  "Discuss opens an existing pair without granting task access or converting their chat to a group",
  () =>
    run(({ sql, orgId, groups, chats, rhea, zoya, meera, arjun }) =>
      Effect.gen(function* () {
        const services = yield* Effect.context<Services>();
        const rpc = yield* makeAvalonWorkHandlers({
          sessionId: AuthSessionId.make(`phone-${zoyaId}`),
          subject: "browser",
          method: "bearer-access-token",
          scopes: [AuthAvalonChatScope],
        }).pipe(
          Effect.provideService(Avalon.AvalonServer, {
            services: Option.some(services),
            taskCardUpdater: Layer.empty,
            subscribeForViewer: Option.none(),
          }),
        );
        const open = rpc["avalon.work.discuss"];
        const task = yield* OwnerWork.create([rhea], {
          orgId,
          title: "Invented: direct handoff",
          owner: zoya,
          clientRequestId: "direct-task",
        });
        const input = { orgId, key: task.key };
        const original = yield* groups.withPerson([rhea], { orgId, personId: zoyaId });
        const read = { chatId: original.chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 };
        yield* chats.send(rhea, {
          chatId: original.chatId,
          clientMessageId: "private-history",
          body: "Unrelated personal message",
        });
        const before = yield* chats.history(zoya, read);
        const pair = yield* open({ ...input, direct: {} });
        if (pair._tag !== "direct") return assert.fail("expected a direct chat");
        assert.strictEqual(pair.chatId, original.chatId);
        assert.strictEqual(original.teamId, avalonPeopleChatTeamId(rhea.personId, zoyaId));
        assert.strictEqual(pair.task.key, task.key);
        assert.deepStrictEqual(yield* chats.history(zoya, read), before);
        assert.isNull((yield* OwnerWork.get([zoya], input)).discussion?.chatId);
        const solo = yield* OwnerWork.create([zoya], {
          orgId,
          title: "Invented: revise the numbers",
          owner: zoya,
          clientRequestId: "direct-solo",
        });
        const one = { orgId, key: solo.key };
        yield* Effect.flip(open({ ...one, direct: { personId: zoyaId } }));
        yield* Effect.flip(open({ ...one, direct: { personId: arjunId } }));
        yield* Effect.flip(open({ ...one, withPersonId: arjunId }));
        yield* Effect.flip(OwnerWork.get([arjun], one));
        const picked = yield* open({ ...one, direct: { personId: meeraId } });
        if (picked._tag !== "direct") return assert.fail("expected a co-owner direct chat");
        assert.strictEqual(
          picked.chatId,
          (yield* groups.withPerson([meera], { orgId, personId: zoyaId })).chatId,
        );
        assert.strictEqual((yield* OwnerWork.get([zoya], one)).rev, solo.rev);
        assert.lengthOf(
          yield* sql`SELECT 1 FROM avalon_chats WHERE task_record_id IN (${task.recordId}, ${solo.recordId})`,
          0,
        );
        yield* OwnerWork.update([rhea], { ...input, rev: task.rev, alsoOn: [arjun] });
        const group = yield* open({ ...input, direct: {} });
        if (group._tag !== "chat") return assert.fail("expected a task discussion");
        assert.strictEqual(group.chat.task?.key, task.key);
        assert.notStrictEqual(group.chat.chatId, original.chatId);
        yield* Effect.flip(chats.history(arjun, read));
        const latest = yield* OwnerWork.get([rhea], input);
        yield* OwnerWork.update([rhea], { ...input, rev: latest.rev, alsoOn: [] });
        const existing = yield* open({ ...input, direct: {} });
        if (existing._tag !== "chat") return assert.fail("expected existing task history");
        assert.strictEqual(existing.chat.chatId, group.chat.chatId);
      }),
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
          (multi.discussion?.members ?? [])
            .map((m) =>
              m.principal._tag === "person" ? m.principal.personId : m.principal.agentId,
            )
            .toSorted(),
          [ctx.rhea.personId, zoyaId].toSorted(),
        );
        const chatsBefore =
          yield* ctx.sql`SELECT 1 FROM avalon_chats WHERE task_record_id = ${multi.recordId}`;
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
        const holder = AvalonAgentId.make("agent-other");
        yield* ctx.sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${holder}, ${ctx.orgId}, 'Other lead', 'lead', ${ctx.rhea.personId}, ${ISO})`;
        const holderChat = yield* ctx.chats.createDirect(ctx.rhea, {
          orgId: ctx.orgId,
          agentId: holder,
        });
        yield* ctx.sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json, worker_projects_json, owner_chat_id)
          VALUES (${holder}, ${ctx.orgId}, 'Other lead', 0, 'holder-thread', '{}', '[]', ${holderChat.chatId})`;
        const held = yield* ctx.records.create(
          ctx.orgId,
          { actor: { _tag: "system" }, via: "import" },
          {
            originKey: "invented:agent-holder",
            title: "Invented: check stock",
            owner: { _tag: "agent", agentId: holder },
          },
        );
        const forAgent = yield* discuss(
          [ctx.rhea],
          {
            orgId: ctx.orgId,
            key: held.row.key,
            direct: {},
          },
          ctx.groups.withPerson,
        );
        if (forAgent._tag !== "solo") return assert.fail("expected a direct agent suggestion");
        assert.strictEqual(forAgent.agentId, holder);
        assert.strictEqual(forAgent.agentChatId, holderChat.chatId);
        const legacy = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: held.row.key });
        assert.deepStrictEqual(legacy, forAgent);
        const teammate = yield* discuss([ctx.meera], { orgId: ctx.orgId, key: held.row.key });
        if (teammate._tag !== "solo") return assert.fail("expected a direct agent chat");
        assert.strictEqual(teammate.agentId, holder);
        assert.isNotNull(teammate.agentChatId);
        assert.notStrictEqual(teammate.agentChatId, holderChat.chatId);
        yield* ctx.sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({ alsoOn: ["agent:chief", "person:zoya"] })}
          WHERE org_id = ${ctx.orgId} AND record_id = ${held.row.recordId}`;
        const group = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: held.row.key });
        if (group._tag !== "chat") return assert.fail("expected group");
        assert.strictEqual(group.chat.leadAgentId, holder);
        assert.notStrictEqual(group.chat.defaultAnswerer, false);
        const agents = (yield* ctx.repo.listMembers(group.chat)).flatMap((m) =>
          m.principal._tag === "agent" && m.leftAt === null ? [m.principal.agentId] : [],
        );
        assert.deepStrictEqual(agents.toSorted(), [chief, holder].toSorted());
        const soloResult = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: solo.key });
        if (soloResult._tag !== "solo") return assert.fail("expected solo result");
        assert.strictEqual(soloResult.agentChatId, ctx.ownerAgentChat.chatId);
        assert.strictEqual(soloResult.agentId, chief);
        assert.strictEqual(soloResult.task.key, solo.key);
        const soloChats =
          yield* ctx.sql`SELECT 1 FROM avalon_chats WHERE task_record_id = ${solo.recordId}`;
        assert.lengthOf(soloChats, 0);

        // Older clients may open a task group, but they must add the person explicitly first.
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: solo.key,
          rev: solo.rev,
          alsoOn: [ctx.zoya],
        });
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
        const wakesAfterPlain = yield* ctx.sql`SELECT event_id FROM avalon_events
          WHERE org_id = ${ctx.orgId} AND tag = 'chat.message'`;
        assert.lengthOf(wakesAfterPlain, 0);

        // Explicitly @naming Chief of staff wakes Chief of staff via server-parsed mentions.
        yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "@Chief of staff pull last quarter's vendor rate.",
          clientMessageId: "mention-1",
        });
        yield* TestClock.adjust("50 millis");
        const wakesAfterMention = yield* ctx.sql<{ agentId: string }>`SELECT agent_id AS "agentId"
          FROM avalon_events WHERE org_id = ${ctx.orgId} AND tag = 'chat.message'`;
        assert.deepStrictEqual(wakesAfterMention, [{ agentId: chief }]);

        // Follow-up unmentioned message still wakes nobody.
        yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "Got it, checking on my side too.",
          clientMessageId: "talk-2",
        });
        yield* TestClock.adjust("50 millis");
        const wakesAfterFollowup = yield* ctx.sql`SELECT event_id FROM avalon_events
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
          refusedSend._tag === "AvalonChatError" ? refusedSend.reason : undefined,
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
  "7. coding agent send_message/read_chat with task + files, tasks-reach scoping, company agent avalon_chat_post/read, and deprecation errors",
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

        // Company agent posts to task chat via resolveTaskChatForAgent + AvalonChatService.send.
        const wakeupId = AvalonWakeupId.make("agent-task-wake-1");
        yield* ctx.sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
          VALUES (${wakeupId}, ${ctx.orgId}, ${chief}, ${ctx.chiefAgent.threadId}, 'test', ${NOW}, 'running', '["ev-task-wake-1"]', 'shared')`;
        yield* ctx.sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES ('ev-task-wake-1', ${ctx.orgId}, ${chief}, 'chat.message', 'P1',
            ${JSON.stringify({ chatId: sent.chat, messageId: sent.message })},
            ${NOW}, ${NOW}, 'claimed', ${wakeupId})`;
        const agentOnTurn = { ...ctx.chiefAgent, wakeupId };
        const turn = { orgId: ctx.orgId, agentId: chief, wakeupId };
        for (const tool of ["avalon_chat_post", "avalon_chat_read"]) {
          assert.isTrue(yield* sharedToolAllowed(turn, tool, { task: task.key }));
          assert.isFalse(yield* sharedToolAllowed(turn, tool, { task: "W-999" }));
        }
        yield* ctx.sql`UPDATE avalon_chats SET archived_at = ${NOW} WHERE chat_id = ${sent.chat}`;
        for (const tool of ["avalon_chat_post", "avalon_chat_read"])
          assert.isFalse(yield* sharedToolAllowed(turn, tool, { task: task.key }));
        yield* ctx.sql`UPDATE avalon_chats SET archived_at = NULL WHERE chat_id = ${sent.chat}`;
        const agentChatId = yield* resolveTaskChatForAgent(agentOnTurn, task.key, "post");
        assert.strictEqual(agentChatId, sent.chat);
        const agentMsg = yield* ctx.chats.send(agentOnTurn, {
          chatId: agentChatId!,
          body: "CI checks passed on the patch.",
          intent: "evidence",
          clientMessageId: "agent-task-post-1",
        });
        assert.strictEqual(agentMsg.status, "posted");
        const afterAgent = yield* ctx.chats.history(ctx.rhea, {
          chatId: sent.chat,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.isTrue(afterAgent.messages.some((m) => m.body === "CI checks passed on the patch."));
        yield* ctx.sql`UPDATE avalon_events SET tag = 'record.changed', json = ${JSON.stringify({ recordId: task.recordId })}
          WHERE org_id = ${ctx.orgId} AND wakeup_id = ${wakeupId}`;
        assert.isTrue(yield* sharedToolAllowed(turn, "avalon_chat_post", { task: task.key }));
        assert.isFalse(yield* sharedToolAllowed(turn, "avalon_chat_read", { task: task.key }));
        assert.isFalse(yield* sharedToolAllowed(turn, "avalon_widget_upsert", { task: task.key }));
        assert.strictEqual(yield* destination(turn, sent.chat, true), "allowed");
        assert.strictEqual(yield* destination(turn, sent.chat), "elsewhere");
      }),
    ),
);

it.effect(
  "8. migration K270_TaskDiscussChats moves standing work comments + files idempotently, skips uncommented tasks and pnote_* project notes, and keeps tables",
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
            id: `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001-pdf`,
            name: "quote.pdf",
            mimeType: "application/pdf",
            sizeBytes: 1234,
          },
        ]);
        // Seed 2 standing work comments (human with file + agent), 1 removed work comment, and 1 pnote_* project note.
        yield* ctx.sql`INSERT INTO avalon_record_comments (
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
          FROM avalon_chats WHERE org_id = ${ctx.orgId} AND task_record_id IS NOT NULL`;
        assert.lengthOf(chats, 1);
        assert.strictEqual(chats[0]!.taskRecordId, taskWithComments.recordId);
        assert.isNull(chats[0]!.leadAgentId);

        // Untouched task and project got NO chat.
        const untouched = yield* ctx.sql`SELECT 1 FROM avalon_chats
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
          FROM avalon_messages WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} ORDER BY seq`;
        assert.deepStrictEqual(msgs, [
          { authorKind: "human", body: "First standing comment", attachmentsJson: fileJson },
          { authorKind: "agent", body: "Agent follow-up comment", attachmentsJson: null },
        ]);

        // Migrated file is registered in avalon_message_attachments.
        const attRows = yield* ctx.sql<{
          attachmentId: string;
        }>`SELECT attachment_id AS "attachmentId"
          FROM avalon_message_attachments WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`;
        assert.deepStrictEqual(attRows, [
          { attachmentId: `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001-pdf` },
        ]);

        // Active agents in migrated task chat = 0 (agent member row has left_at set).
        const activeAgents = yield* ctx.sql`SELECT 1 FROM avalon_chat_members
          WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}
            AND principal_kind = 'agent' AND left_at IS NULL`;
        assert.lengthOf(activeAgents, 0);

        // Project note row and comment tables are preserved intact.
        const pnotes = yield* ctx.sql<{ body: string }>`SELECT body FROM avalon_record_comments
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
        const sent: Array<AvalonApnsPush> = [];
        const apns = Layer.succeed(AvalonApnsTransport, {
          status: "ready",
          send: (push) =>
            Effect.sync(() => {
              sent.push(push);
              return { status: 200, reason: undefined };
            }),
        });
        const fcm = Layer.succeed(AvalonFcmTransport, {
          status: "unconfigured",
          send: () => Effect.succeed({ status: 200, reason: undefined }),
        });
        const pushLayer = Layer.fresh(AvalonPushSender.layer).pipe(
          Layer.provideMerge(
            Layer.mergeAll(Devices.layer, layerTrusting, apns, fcm, DesktopNotices.layer),
          ),
          Layer.provide(MemoryCache.layer),
          Layer.provide(
            Layer.mock(ServerEnvironment.ServerEnvironment)({
              getEnvironmentId: Effect.succeed(EnvironmentId.make("env_avalon")),
            }),
          ),
        );
        yield* Effect.gen(function* () {
          const sender = yield* AvalonPushSender.AvalonPushSender;
          const devices = yield* Devices.AvalonPushDevices;
          const decodePushData = Schema.decodeUnknownEffect(AvalonPushData);
          const rheaToken = "a".repeat(64) as AvalonPushToken;
          const arjunToken = "b".repeat(64) as AvalonPushToken;
          yield* ctx.sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
            VALUES ('dev-rhea', 'ios', 'bearer-access-token', ${`["${STORED_ID.prefix}chat"]`}, ${ISO}, '2026-12-18T12:00:00.000Z'),
                   ('dev-arjun', 'ios', 'bearer-access-token', ${`["${STORED_ID.prefix}chat"]`}, ${ISO}, '2026-12-18T12:00:00.000Z')`;
          yield* ctx.sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
              dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
            VALUES (${ctx.orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')
            ON CONFLICT (org_id) DO UPDATE SET time_zone = 'UTC', quiet_hours_json = '{}'`;
          yield* ctx.sql`UPDATE avalon_people SET time_zone = 'UTC' WHERE org_id = ${ctx.orgId}`;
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

          const notify = (notification: AvalonPushSender.AvalonPushNotification) =>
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
          const mention3 = yield* ctx.chats.send(ctx.zoya, {
            chatId: opened3.chat.chatId,
            body: "@Arjun can you check this?",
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

it.effect("REVIEW A: taken off a task with no project, still reads its chat", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const task = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: quiet task",
        owner: { _tag: "person", personId: zoyaId },
        clientRequestId: "rev-a-1",
      });
      const on = yield* OwnerWork.update([ctx.rhea], {
        orgId: ctx.orgId,
        key: task.key,
        rev: task.rev,
        alsoOn: [{ _tag: "person", personId: arjunId }],
      });
      const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
      if (opened._tag !== "chat") return assert.fail("expected chat");
      const chatId = opened.chat.chatId;
      yield* OwnerWork.update([ctx.rhea], {
        orgId: ctx.orgId,
        key: task.key,
        rev: on.rev,
        alsoOn: [],
      });
      const sheet = yield* Effect.flip(
        OwnerWork.get([ctx.arjun], { orgId: ctx.orgId, key: task.key }),
      );
      assert.strictEqual(sheet.reason, "not_found");
      yield* ctx.chats.send(ctx.zoya, {
        chatId,
        body: "Invented: posted after Arjun was taken off",
        clientMessageId: "rev-a-after",
      });
      const read = yield* Effect.exit(
        ctx.chats.history(ctx.arjun, { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 }),
      );
      assert.isTrue(
        read._tag === "Failure",
        "Arjun still reads the task chat after losing the task",
      );
    }),
  ),
);

it.effect(
  "REVIEW B: an agent whose person cannot see a private task joins and posts in its chat",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const zoyaAgentId = AvalonAgentId.make("zoya-helper");
        const threadId = ThreadId.make("zoya-helper-thread");
        yield* ctx.sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${zoyaAgentId}, ${ctx.orgId}, 'Zoya helper', 'lead', ${zoyaId}, ${ISO})`;
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: private pay review",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "rev-b-1",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          sensitive: true,
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        yield* ctx.chats.send(ctx.rhea, {
          chatId: opened.chat.chatId,
          body: "Invented: private figure",
          clientMessageId: "rev-b-msg",
        });
        const denied = yield* Effect.flip(
          OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: task.key }),
        );
        assert.strictEqual(denied.reason, "not_found");
        const agent: AgentIdentity = {
          _tag: "agent",
          orgId: ctx.orgId,
          agentId: zoyaAgentId,
          ownerPersonId: zoyaId,
          threadId,
        };
        const result = yield* Effect.exit(resolveTaskChatForAgent(agent, task.key, "post"));
        assert.isTrue(
          result._tag === "Failure",
          "an agent acting for Zoya joined the chat of a task Zoya cannot see",
        );
      }),
    ),
);

it.effect("REVIEW C: Discuss on a task between the owner and a co-owner", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const task = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: board pack",
        owner: { _tag: "person", personId: meeraId },
        clientRequestId: "rev-c-1",
      });
      const opened = yield* Effect.exit(discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key }));
      assert.isTrue(
        opened._tag === "Success",
        "Discuss fails when two owner-level people are on the task",
      );
    }),
  ),
);

it.effect("REVIEW D: migration lets someone who cannot see a private task read its comments", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const task = yield* OwnerWork.create([ctx.zoya], {
        orgId: ctx.orgId,
        title: "Invented: private follow-up",
        owner: { _tag: "person", personId: arjunId },
        clientRequestId: "rev-d-1",
      });
      const fresh = yield* OwnerWork.get([ctx.rhea], { orgId: ctx.orgId, key: task.key });
      yield* OwnerWork.update([ctx.rhea], {
        orgId: ctx.orgId,
        key: task.key,
        rev: fresh.rev,
        sensitive: true,
      });
      const denied = yield* Effect.flip(
        OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: task.key }),
      );
      assert.strictEqual(denied.reason, "not_found");
      yield* ctx.sql`INSERT INTO avalon_record_comments (
          org_id, comment_id, record_id, seq, author_kind, author_id, body,
          files_json, request_hash, created_at, removed_at
        ) VALUES (${ctx.orgId}, 'cmt_rev_d', ${task.recordId}, 1, 'person', ${arjunId},
          'Invented: private detail', '[]', 'hd', ${NOW - 5_000}, NULL)`;
      yield* migrateTaskCommentsToChats();
      const [chat] = yield* ctx.sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_chats
        WHERE task_record_id = ${task.recordId}`;
      const read = yield* Effect.exit(
        ctx.chats.history(ctx.zoya, {
          chatId: chat!.chatId as never,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        }),
      );
      assert.isTrue(read._tag === "Failure", "Zoya reads a private task's migrated comment");
    }),
  ),
);

it.effect("REVIEW E: migration makes a one-member group and marks old comments unread", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const own = yield* OwnerWork.create([ctx.zoya], {
        orgId: ctx.orgId,
        title: "Invented: my own reminder",
        owner: { _tag: "person", personId: zoyaId },
        clientRequestId: "rev-e-1",
      });
      const shared = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: shared job",
        owner: { _tag: "person", personId: zoyaId },
        clientRequestId: "rev-e-2",
      });
      yield* ctx.sql`INSERT INTO avalon_record_comments (
          org_id, comment_id, record_id, seq, author_kind, author_id, body,
          files_json, request_hash, created_at, removed_at
        ) VALUES (${ctx.orgId}, 'cmt_rev_e1', ${own.recordId}, 1, 'person', ${zoyaId},
          'Invented: note to self', '[]', 'he1', ${NOW - 900_000_000}, NULL),
          (${ctx.orgId}, 'cmt_rev_e2', ${shared.recordId}, 1, 'person', ${zoyaId},
          'Invented: old remark from last year', '[]', 'he2', ${NOW - 900_000_000}, NULL)`;
      yield* migrateTaskCommentsToChats();
      const members = yield* ctx.sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_chat_members m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        WHERE c.task_record_id = ${own.recordId} AND m.left_at IS NULL`;
      const list = yield* OwnerWork.list([ctx.rhea], { orgId: ctx.orgId, byMove: true });
      const row = list.records.find((r) => r.key === shared.key);
      const move = list.moves?.find((m) => m.key === shared.key);
      assert.strictEqual(
        members[0]?.n ?? 0,
        0,
        "one-person task must not become a one-member group",
      );
      assert.strictEqual(
        row?.discussion?.unread ?? 0,
        0,
        "migrated old comment must not be unread",
      );
      assert.notStrictEqual(
        move?.group,
        "needsYou",
        "migrated old comment must not lift into Waiting on you",
      );
    }),
  ),
);

it.effect(
  "REVIEW FIX 1: read-time gate blocks list, unreadTotal, send, push, and co-owner demotion",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: no-project visibility check",
          owner: { _tag: "person", personId: zoyaId },
          alsoOn: [{ _tag: "person", personId: arjunId }],
          clientRequestId: "fix1-1",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;

        // Simulate a stale active membership row (even bypassing sync) and drop Arjun from alsoOn.
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          alsoOn: [],
        });
        // Even if the membership row had stayed active (e.g. direct DB mutation), read-time gate blocks it.
        yield* ctx.sql`UPDATE avalon_chat_members SET left_at = NULL
          WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} AND person_id = ${arjunId}`;
        yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "Invented: secret after Arjun lost task",
          clientMessageId: "fix1-secret",
        });
        const histExit = yield* Effect.exit(
          ctx.chats.history(ctx.arjun, { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 }),
        );
        assert.isTrue(histExit._tag === "Failure");
        const sendExit = yield* Effect.exit(
          ctx.chats.send(ctx.arjun, { chatId, body: "Trying to reply", clientMessageId: "fix1-r" }),
        );
        assert.isTrue(sendExit._tag === "Failure");
        assert.strictEqual(yield* ctx.repo.unreadTotal({ orgId: ctx.orgId, personId: arjunId }), 0);
        const snap = yield* ctx.chats
          .subscribeChats([ctx.arjun], { orgId: ctx.orgId })
          .pipe(Stream.take(1), Stream.runCollect);
        const list = snap[0]?._tag === "snapshot" ? snap[0].chats : [];
        assert.isUndefined(list.find((c) => c.chatId === chatId));

        // Co-owner demoted to member loses access to a private task chat immediately.
        const privTask = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: owner-only board item",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "fix1-priv",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: privTask.key,
          rev: privTask.rev,
          sensitive: true,
        });
        const privOpen = yield* discuss([ctx.meera], { orgId: ctx.orgId, key: privTask.key });
        if (privOpen._tag !== "chat") return assert.fail("expected chat");
        const peopleSvc = yield* peopleForAccessChanges;
        yield* ctx.sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('owner-sess-1', ${ctx.orgId}, ${ctx.rhea.personId}, ${NOW})`;
        yield* peopleSvc.setAccess(
          {
            sessionId: AuthSessionId.make("owner-sess-1"),
            subject: "owner",
            method: "bearer-access-token",
            scopes: [AuthAvalonChatScope],
          },
          {
            orgId: ctx.orgId,
            personId: meeraId,
            access: "member",
          },
        );
        const meeraAfterDemote = yield* Effect.exit(
          ctx.chats.history(ctx.meera, {
            chatId: privOpen.chat.chatId,
            beforeSeq: Number.MAX_SAFE_INTEGER,
            limit: 20,
          }),
        );
        assert.isTrue(meeraAfterDemote._tag === "Failure");
      }),
    ),
);

it.effect(
  "REVIEW FIX 2: agent checks acting-for visibility (including shared turn) and gives uniform not_found",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const zoyaAgentId = AvalonAgentId.make("zoya-agent-2");
        const threadId = ThreadId.make("zoya-agent-2-thread");
        yield* ctx.sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${zoyaAgentId}, ${ctx.orgId}, 'Zoya helper 2', 'lead', ${zoyaId}, ${ISO})`;

        const priv = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: executive bonus",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "fix2-priv",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: priv.key,
          rev: priv.rev,
          sensitive: true,
        });
        const solo = yield* OwnerWork.create([ctx.zoya], {
          orgId: ctx.orgId,
          title: "Invented: solo zoya task",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "fix2-solo",
        });

        const zoyaAgent: AgentIdentity = {
          _tag: "agent",
          orgId: ctx.orgId,
          agentId: zoyaAgentId,
          ownerPersonId: zoyaId,
          threadId,
        };
        const missingErr = yield* Effect.flip(
          resolveTaskChatForAgent(zoyaAgent, AvalonRecordKey.make("W-9999"), "post"),
        );
        const hiddenErr = yield* Effect.flip(resolveTaskChatForAgent(zoyaAgent, priv.key, "post"));
        const hiddenReadErr = yield* Effect.flip(
          resolveTaskChatForAgent(zoyaAgent, priv.key, "read"),
        );
        const soloErr = yield* Effect.flip(resolveTaskChatForAgent(zoyaAgent, solo.key, "post"));
        assert.strictEqual(missingErr.reason, "not_found");
        assert.strictEqual(hiddenErr.reason, "not_found");
        assert.strictEqual(hiddenReadErr.reason, "not_found");
        assert.strictEqual(soloErr.reason, "not_found");

        // Company agent (owner = Rhea) woken in a shared turn with Zoya cannot read/post on Rhea+Arjun private task.
        const sharedWakeup = AvalonWakeupId.make("wake-shared-zoya");
        const [zoyaChat] = yield* ctx.sql<{ chatId: string }>`SELECT chat_id AS "chatId"
          FROM avalon_chats WHERE org_id = ${ctx.orgId} AND kind = 'direct'
            AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.chat_id = avalon_chats.chat_id AND m.person_id = ${zoyaId})
          LIMIT 1`;
        const wakeChatId = zoyaChat?.chatId ?? "zoya-shared-chat";
        if (zoyaChat === undefined) {
          yield* ctx.sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
            VALUES (${wakeChatId}, ${ctx.orgId}, 'team_group', 'Zoya room', 0, ${ISO})`;
          yield* ctx.sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, role, joined_at, principal_kind, person_id)
            VALUES (${ctx.orgId}, ${wakeChatId}, 'zoya-shared-m1', 'owner', ${ISO}, 'person', ${zoyaId})`;
        }
        yield* ctx.sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
          VALUES (${sharedWakeup}, ${ctx.orgId}, ${chief}, 'chief-thread', 'test', ${NOW}, 'running', '["ev-zoya-1"]', 'shared')`;
        yield* ctx.sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES ('ev-zoya-1', ${ctx.orgId}, ${chief}, 'chat.message', 'P0',
            ${JSON.stringify({ chatId: wakeChatId, provenance: { _tag: "human", personId: zoyaId } })},
            ${NOW}, ${NOW}, 'claimed', ${sharedWakeup})`;
        const sharedChief: AgentIdentity = {
          _tag: "agent",
          orgId: ctx.orgId,
          agentId: chief,
          ownerPersonId: ctx.rhea.personId,
          threadId: ThreadId.make("chief-thread"),
          wakeupId: sharedWakeup,
        };
        const sharedRefused = yield* Effect.flip(
          resolveTaskChatForAgent(sharedChief, priv.key, "post"),
        );
        assert.strictEqual(sharedRefused.reason, "not_found");
      }),
    ),
);

it.effect(
  "REVIEW FIX 3-5: comprehensive seeded migration (private project, sensitive, removed asker, solo deferred + carry-over, owner+co-owner, old comments 0 unread, idempotent)",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        // 1. Private project task where comment author (Zoya) was later removed from the project.
        const project = yield* OwnerClients.createProject([ctx.rhea], {
          orgId: ctx.orgId,
          name: "Invented Secret Project",
          clientRequestId: "mig-proj",
        });
        yield* OwnerClients.projectPeople([ctx.rhea], {
          orgId: ctx.orgId,
          key: project.key,
          add: [
            { _tag: "person", personId: arjunId },
            { _tag: "person", personId: zoyaId },
          ],
        });
        const privProjTask = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: private project deliverable",
          owner: { _tag: "person", personId: arjunId },
          project: project.key,
          clientRequestId: "mig-p1",
        });
        yield* OwnerClients.projectPeople([ctx.rhea], {
          orgId: ctx.orgId,
          key: project.key,
          remove: [{ _tag: "person", personId: zoyaId }],
        });

        // 2. Sensitive task where asker (Zoya) lost sight of it.
        const sensTask = yield* OwnerWork.create([ctx.zoya], {
          orgId: ctx.orgId,
          title: "Invented: sensitive audit",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "mig-s1",
        });
        const sensFresh = yield* OwnerWork.get([ctx.rhea], { orgId: ctx.orgId, key: sensTask.key });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: sensTask.key,
          rev: sensFresh.rev,
          sensitive: true,
        });

        // 3. Task whose asker (a removed teammate) left the company after commenting.
        const leaverId = AvalonPersonId.make("former-teammate");
        yield* ctx.sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, removed_at)
          VALUES (${leaverId}, ${ctx.orgId}, 'former', 'Former Mate', ${ISO}, 'member', NULL)`;
        const leaverTask = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: leaver handoff",
          owner: { _tag: "person", personId: zoyaId },
          alsoOn: [{ _tag: "person", personId: leaverId }],
          clientRequestId: "mig-l1",
        });
        yield* ctx.sql`UPDATE avalon_people SET removed_at = ${ISO} WHERE org_id = ${ctx.orgId} AND person_id = ${leaverId}`;

        // 4. One-commenter solo task (must NOT become a 1-member group; carries over on first Discuss with teammate).
        const soloTask = yield* OwnerWork.create([ctx.zoya], {
          orgId: ctx.orgId,
          title: "Invented: solo checklist",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "mig-solo",
        });

        // 5. Owner + co-owner task (must have exactly 1 chat owner).
        const topTask = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: owner and co-owner budget",
          owner: { _tag: "person", personId: meeraId },
          clientRequestId: "mig-top",
        });

        const tenDaysAgo = NOW - 10 * 86_400_000;
        yield* ctx.sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES
            (${ctx.orgId}, 'cmt_p1', ${privProjTask.recordId}, 1, 'person', ${zoyaId}, 'Invented: Zoya before project removal', '[]', 'hp1', ${tenDaysAgo}, NULL),
            (${ctx.orgId}, 'cmt_s1', ${sensTask.recordId}, 1, 'person', ${arjunId}, 'Invented: Arjun sensitive note', '[]', 'hs1', ${tenDaysAgo}, NULL),
            (${ctx.orgId}, 'cmt_l1', ${leaverTask.recordId}, 1, 'person', ${leaverId}, 'Invented: leaver handoff note', '[]', 'hl1', ${tenDaysAgo}, NULL),
            (${ctx.orgId}, 'cmt_solo1', ${soloTask.recordId}, 1, 'person', ${zoyaId}, 'Invented: solo deferred note', '[]', 'hsolo', ${tenDaysAgo}, NULL),
            (${ctx.orgId}, 'cmt_top1', ${topTask.recordId}, 1, 'person', ${meeraId}, 'Invented: Meera board note', '[]', 'htop', ${tenDaysAgo}, NULL)`;

        // Run migration once, then verify every access rule, role count, and 0 unread.
        yield* migrateTaskCommentsToChats();

        // 1. Private project task: Rhea & Arjun read Zoya's old comment; Zoya is left_at != null and CANNOT read.
        const [pChat] = yield* ctx.sql<{
          chatId: string;
        }>`SELECT chat_id AS "chatId" FROM avalon_chats WHERE task_record_id = ${privProjTask.recordId}`;
        assert.isDefined(pChat);
        const arjunReadsP = yield* ctx.chats.history(ctx.arjun, {
          chatId: pChat!.chatId as never,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.deepStrictEqual(
          arjunReadsP.messages.map((m) => m.body),
          ["Invented: Zoya before project removal"],
        );
        const zoyaReadsP = yield* Effect.exit(
          ctx.chats.history(ctx.zoya, {
            chatId: pChat!.chatId as never,
            beforeSeq: Number.MAX_SAFE_INTEGER,
            limit: 10,
          }),
        );
        assert.isTrue(zoyaReadsP._tag === "Failure");

        // 2. Sensitive task: Rhea & Arjun read; Zoya (asker) is NOT a member and CANNOT read.
        const [sChat] = yield* ctx.sql<{
          chatId: string;
        }>`SELECT chat_id AS "chatId" FROM avalon_chats WHERE task_record_id = ${sensTask.recordId}`;
        assert.isDefined(sChat);
        const zoyaReadsS = yield* Effect.exit(
          ctx.chats.history(ctx.zoya, {
            chatId: sChat!.chatId as never,
            beforeSeq: Number.MAX_SAFE_INTEGER,
            limit: 10,
          }),
        );
        assert.isTrue(zoyaReadsS._tag === "Failure");
        const rheaReadsS = yield* ctx.chats.history(ctx.rhea, {
          chatId: sChat!.chatId as never,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.deepStrictEqual(
          rheaReadsS.messages.map((m) => m.body),
          ["Invented: Arjun sensitive note"],
        );

        // 3. Leaver task: Rhea & Zoya read leaver's note; leaver has left_at != null.
        const [lChat] = yield* ctx.sql<{
          chatId: string;
        }>`SELECT chat_id AS "chatId" FROM avalon_chats WHERE task_record_id = ${leaverTask.recordId}`;
        assert.isDefined(lChat);
        const zoyaReadsL = yield* ctx.chats.history(ctx.zoya, {
          chatId: lChat!.chatId as never,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.deepStrictEqual(
          zoyaReadsL.messages.map((m) => m.body),
          ["Invented: leaver handoff note"],
        );
        const [leaverMember] = yield* ctx.sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
          FROM avalon_chat_members WHERE org_id = ${ctx.orgId} AND chat_id = ${lChat!.chatId} AND person_id = ${leaverId}`;
        assert.isNotNull(leaverMember?.leftAt);

        // 4. Solo task: NO chat created by migration; carries over cleanly when Zoya opens Discuss with Arjun!
        const soloChats =
          yield* ctx.sql`SELECT 1 FROM avalon_chats WHERE task_record_id = ${soloTask.recordId}`;
        assert.lengthOf(soloChats, 0);
        yield* OwnerWork.update([ctx.zoya], {
          orgId: ctx.orgId,
          key: soloTask.key,
          rev: soloTask.rev,
          alsoOn: [ctx.arjun],
        });
        const openedSolo = yield* discuss([ctx.zoya], {
          orgId: ctx.orgId,
          key: soloTask.key,
          withPersonId: arjunId,
        });
        if (openedSolo._tag !== "chat") return assert.fail("expected chat after picking teammate");
        assert.isTrue(openedSolo.created);
        const soloHist = yield* ctx.chats.history(ctx.arjun, {
          chatId: openedSolo.chat.chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 10,
        });
        assert.deepStrictEqual(
          soloHist.messages.map((m) => m.body),
          ["Invented: solo deferred note"],
        );

        // 5. Owner + co-owner task: exactly ONE owner role row, both Rhea & Meera read it.
        const [topChat] = yield* ctx.sql<{
          chatId: string;
        }>`SELECT chat_id AS "chatId" FROM avalon_chats WHERE task_record_id = ${topTask.recordId}`;
        assert.isDefined(topChat);
        const topOwners = yield* ctx.sql<{
          n: number;
        }>`SELECT COUNT(*) AS n FROM avalon_chat_members
          WHERE org_id = ${ctx.orgId} AND chat_id = ${topChat!.chatId} AND role = 'owner'`;
        assert.strictEqual(topOwners[0]?.n, 1);

        // 6. Old comments: ZERO unread across every viewer, NONE lifted into Waiting on you!
        for (const viewer of [ctx.rhea, ctx.meera, ctx.zoya, ctx.arjun]) {
          assert.strictEqual(
            yield* ctx.repo.unreadTotal({ orgId: ctx.orgId, personId: viewer.personId }),
            0,
          );
        }
        const rheaMoves = yield* OwnerWork.list([ctx.rhea], { orgId: ctx.orgId, byMove: true });
        for (const key of [privProjTask.key, sensTask.key, leaverTask.key, topTask.key]) {
          assert.notStrictEqual(rheaMoves.moves?.find((m) => m.key === key)?.group, "needsYou");
        }

        // 7. Idempotency: post a new live message, re-run migration — no duplicates, live message stays unread!
        yield* ctx.chats.send(ctx.meera, {
          chatId: topChat!.chatId as never,
          body: "Invented: live message after cutover",
          clientMessageId: "live-after-mig",
        });
        yield* migrateTaskCommentsToChats();
        const topHist = yield* ctx.chats.history(ctx.rhea, {
          chatId: topChat!.chatId as never,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        });
        assert.deepStrictEqual(
          topHist.messages.map((m) => m.body),
          ["Invented: Meera board note", "Invented: live message after cutover"],
        );
        assert.strictEqual(
          (yield* ctx.repo.unreadCounts({ orgId: ctx.orgId, personId: ctx.rhea.personId })).get(
            topChat!.chatId as never,
          ),
          1,
        );
      }),
    ),
);

it.effect(
  "REVIEW FIX 7-8: list rows omit members and cap lastMessage preview; send/markRead announce only the task record",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: slim preview check",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "fix78-1",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const longBody = `Line one\n\n${"Invented detail ".repeat(80)}`;
        const sent = yield* ctx.chats.send(ctx.zoya, {
          chatId: opened.chat.chatId,
          body: longBody,
          clientMessageId: "fix78-long",
        });
        yield* ctx.chats.markRead(ctx.rhea, { chatId: opened.chat.chatId, seq: sent.seq });

        // List row omits members and caps preview to a single line <= AVALON_TASK_DISCUSSION_PREVIEW_MAX.
        const list = yield* OwnerWork.list([ctx.rhea], { orgId: ctx.orgId });
        const row = list.records.find((r) => r.key === task.key);
        assert.isDefined(row?.discussion);
        assert.isUndefined(row?.discussion?.members);
        assert.isAtMost(
          row?.discussion?.lastMessage?.body.length ?? 999,
          AVALON_TASK_DISCUSSION_PREVIEW_MAX,
        );
        assert.notInclude(row?.discussion?.lastMessage?.body ?? "", "\n");

        // Detail screen includes members and caps preview <= AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX.
        const detail = yield* OwnerWork.get([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        assert.isDefined(detail.discussion?.members);
        assert.isAbove(detail.discussion?.members?.length ?? 0, 1);
        assert.isAtMost(
          detail.discussion?.lastMessage?.body.length ?? 999,
          AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX,
        );

        // Note: send & markRead use the AvalonWorkRefresh captured at AvalonChatService layer construction,
        // so verify AvalonWorkRefresh directly via records.changes tick (no whole-org GAP tick!).
        const changes = yield* Stream.toQueue(ctx.records.changes(ctx.orgId), {
          capacity: "unbounded",
        });
        yield* Queue.take(changes); // initial tick
        yield* ctx.chats.send(ctx.zoya, {
          chatId: opened.chat.chatId,
          body: "Targeted refresh ping",
          clientMessageId: "fix78-ping",
        });
        const tick = yield* Queue.take(changes);
        assert.strictEqual(tick.key, task.key);
        assert.strictEqual(tick.registerId, "work");
      }),
    ),
);

it.effect(
  "R2-1: an agent that joined while its person could see keeps reading after they lose sight",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const zoyaAgentId = AvalonAgentId.make("zoya-r2-agent");
        const threadId = ThreadId.make("zoya-r2-thread");
        yield* ctx.sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${zoyaAgentId}, ${ctx.orgId}, 'Zoya helper', 'lead', ${zoyaId}, ${ISO})`;
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: vendor shortlist",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "r2-1",
        });
        const on = yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          alsoOn: [{ _tag: "person", personId: zoyaId }],
        });
        const zoyaAgent: AgentIdentity = {
          _tag: "agent",
          orgId: ctx.orgId,
          agentId: zoyaAgentId,
          ownerPersonId: zoyaId,
          threadId,
          hostPosted: true,
        };
        yield* (yield* AvalonIdentity).registerAgentThread({
          orgId: ctx.orgId,
          agentId: zoyaAgentId,
          threadId,
        });
        const chatId = yield* resolveTaskChatForAgent(zoyaAgent, task.key, "post");
        const control = yield* Effect.exit(ctx.chats.read(zoyaAgent, { chatId: chatId! }));
        assert.strictEqual(control._tag, "Success");
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: on.rev,
          alsoOn: [],
        });
        const lost = yield* Effect.flip(
          OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: task.key }),
        );
        assert.strictEqual(lost.reason, "not_found");
        const byTask = yield* Effect.exit(resolveTaskChatForAgent(zoyaAgent, task.key, "read"));
        assert.strictEqual(byTask._tag, "Failure");
        yield* ctx.chats.send(ctx.rhea, {
          chatId: chatId!,
          body: "Invented: shortlist figure posted after Zoya was taken off",
          clientMessageId: "r2-1-after",
        });
        const read = yield* Effect.exit(ctx.chats.read(zoyaAgent, { chatId: chatId! }));
        assert.isTrue(read._tag === "Failure", "Zoya's agent still reads the task chat by chatId");
      }),
    ),
);

it.effect(
  "R2-3: a holder change through AvalonRecords.update (as the undo of an agent's change does) leaves the old holder in the chat with its files",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: rollout plan",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "r2-3-task",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;
        const rheaKey = yield* ctx.issueKey(ctx.rhea.personId);
        const sent = yield* TasksKeyChat.sendMessage(rheaKey.holder, {
          task: task.key,
          text: "Invented: rollout costs attached",
          files: [
            {
              name: "costs.txt",
              mimeType: "text/plain",
              dataBase64: Buffer.from("invented costs").toString("base64"),
            },
          ],
          requestId: "r2-3-file",
        });
        const fileId = sent.files![0]!.id;
        assert.isTrue(yield* ctx.chats.attachmentReadable([ctx.arjun], fileId));
        yield* ctx.records.update(
          ctx.orgId,
          { actor: { _tag: "person", personId: ctx.rhea.personId }, via: "owner" },
          task.key,
          { owner: { _tag: "person", personId: zoyaId } },
        );
        const lost = yield* Effect.flip(
          OwnerWork.get([ctx.arjun], { orgId: ctx.orgId, key: task.key }),
        );
        assert.strictEqual(lost.reason, "not_found");
        const history = yield* Effect.exit(
          ctx.chats.history(ctx.arjun, { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 }),
        );
        assert.strictEqual(history._tag, "Failure");
        const file = yield* ctx.chats.attachmentReadable([ctx.arjun], fileId);
        assert.isFalse(
          file,
          "Arjun still fetches the task chat's file after losing sight of the task",
        );
      }),
    ),
);

it.effect(
  "R2-4 (after the add decision): adding someone to a private task's chat puts them on the task, so the chat never holds someone who can't see it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const priv = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: private contract dispute",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "r2-4",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: priv.key,
          rev: priv.rev,
          sensitive: true,
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: priv.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const rheaKey = yield* ctx.issueKey(ctx.rhea.personId);
        const sent = yield* TasksKeyChat.sendMessage(rheaKey.holder, {
          task: priv.key,
          text: "Invented: settlement draft",
          files: [
            {
              name: "draft.txt",
              mimeType: "text/plain",
              dataBase64: Buffer.from("x").toString("base64"),
            },
          ],
          requestId: "r2-4-file",
        });
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId: opened.chat.chatId,
          principal: { _tag: "person", personId: zoyaId },
          showEarlier: true,
        });
        const seen = yield* OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: priv.key });
        assert.strictEqual(seen.key, priv.key);
        const history = yield* ctx.chats.history(ctx.zoya, {
          chatId: opened.chat.chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        });
        assert.isTrue(history.messages.some((m) => m.body.includes("settlement draft")));
        assert.isTrue(yield* ctx.chats.attachmentReadable([ctx.zoya], sent.files![0]!.id));
      }),
    ),
);

it.effect(
  "R2-5 (Fix 3): direct AvalonRecords.update syncs task chat members, title, and live chat.updated",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: undo holder swap",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "r2-5",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;

        yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "Invented: earlier note before undo",
          clientMessageId: "r2-5-msg",
        });

        const liveFiber = yield* ctx.chats.subscribe(ctx.rhea, { chatId }).pipe(
          Stream.filter(
            (ev): ev is Extract<typeof ev, { readonly _tag: "task" }> => ev._tag === "task",
          ),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkScoped,
        );
        yield* Effect.yieldNow;

        // Direct AvalonRecords.update (same path as questions/defaultTaken.ts undo of an agent change).
        yield* ctx.records.update(
          ctx.orgId,
          { actor: { _tag: "person", personId: ctx.rhea.personId }, via: "owner" },
          task.key,
          {
            title: "Invented: undo holder swap (renamed)",
            owner: { _tag: "person", personId: zoyaId },
          },
        );

        const members = yield* ctx.repo.listMembers({ orgId: ctx.orgId, chatId });
        const arjunRow = members.find(
          (m) => m.principal._tag === "person" && m.principal.personId === arjunId,
        );
        const zoyaRow = members.find(
          (m) => m.principal._tag === "person" && m.principal.personId === zoyaId,
        );
        assert.isDefined(arjunRow);
        assert.isNotNull(arjunRow!.leftAt, "Arjun should be removed when direct update hides task");
        assert.isDefined(zoyaRow);
        assert.isNull(zoyaRow!.leftAt, "Zoya should be auto-joined by direct AvalonRecords.update");

        const zoyaHistory = yield* ctx.chats.history(ctx.zoya, {
          chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        });
        assert.isTrue(
          zoyaHistory.messages.some((m) => m.body.includes("earlier note before undo")),
          "Zoya sees earlier messages after direct AvalonRecords.update joined her",
        );

        const updatedChat = yield* ctx.repo.getChat({ orgId: ctx.orgId, chatId });
        assert.strictEqual(
          Option.getOrThrow(updatedChat).title,
          "Invented: undo holder swap (renamed)",
        );

        const events = yield* Fiber.join(liveFiber);
        assert.strictEqual(events.length, 1);
        assert.strictEqual(events[0]!.task?.title, "Invented: undo holder swap (renamed)");
      }),
    ),
);

it.effect("R2-6 (Fix 4b): chat list snapshot batches task-chat visibility for 100 task chats", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const firstTask = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: perf task 1",
        owner: { _tag: "person", personId: zoyaId },
        clientRequestId: "perf-task-1",
      });
      const firstOpened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: firstTask.key });
      if (firstOpened._tag !== "chat") return assert.fail("expected chat");
      yield* ctx.sql.withTransaction(
        Effect.gen(function* () {
          for (let i = 2; i <= 100; i += 1) {
            const recordId = `rec_perf_${i}`;
            const chatId = `tc_perf_${i}`;
            yield* ctx.sql`INSERT INTO avalon_records (
                  org_id, record_id, register_id, key, origin_key, title, state, owner_kind, owner_id,
                  fields_json, created_at, updated_at, rev, created_by_kind, created_by_id, confirmed
                ) VALUES (
                  ${ctx.orgId}, ${recordId}, 'work', ${`W-${900 + i}`}, ${`perf-${i}`},
                  ${`Invented: perf task ${i}`}, 'open', 'person', ${zoyaId}, '{}',
                  ${NOW}, ${NOW}, 1, 'person', ${ctx.rhea.personId}, 1
                )`;
            yield* ctx.sql`INSERT INTO avalon_chats (
                  chat_id, org_id, kind, title, last_seq, created_at, task_record_id, shared_at, shared_from_seq
                ) VALUES (
                  ${chatId}, ${ctx.orgId}, 'team_group', ${`Invented: perf task ${i}`}, 0, ${ISO},
                  ${recordId}, ${NOW}, 1
                )`;
            yield* ctx.sql`INSERT INTO avalon_chat_members (
                  member_id, org_id, chat_id, principal_kind, person_id, role, joined_at
                ) VALUES
                  (${`m_perf_r_${i}`}, ${ctx.orgId}, ${chatId}, 'person', ${ctx.rhea.personId}, 'owner', ${ISO}),
                  (${`m_perf_z_${i}`}, ${ctx.orgId}, ${chatId}, 'person', ${zoyaId}, 'member', ${ISO})`;
          }
        }),
      );

      // Also seed 2 hidden/sensitive task chats with stale Zoya member rows to prove batching still gates them.
      yield* ctx.sql.withTransaction(
        Effect.gen(function* () {
          for (let i = 1; i <= 2; i += 1) {
            const recordId = `rec_perf_hidden_${i}`;
            const chatId = `tc_perf_hidden_${i}`;
            yield* ctx.sql`INSERT INTO avalon_records (
                  org_id, record_id, register_id, key, origin_key, title, state, owner_kind, owner_id,
                  fields_json, sensitive, created_at, updated_at, rev, created_by_kind, created_by_id, confirmed
                ) VALUES (
                  ${ctx.orgId}, ${recordId}, 'work', ${`W-${1100 + i}`}, ${`perf-hidden-${i}`},
                  ${`Invented: hidden perf task ${i}`}, 'open', 'person', ${ctx.rhea.personId}, '{}', 1,
                  ${NOW}, ${NOW}, 1, 'person', ${ctx.rhea.personId}, 1
                )`;
            yield* ctx.sql`INSERT INTO avalon_chats (
                  chat_id, org_id, kind, title, last_seq, created_at, task_record_id, shared_at, shared_from_seq
                ) VALUES (
                  ${chatId}, ${ctx.orgId}, 'team_group', ${`Invented: hidden perf task ${i}`}, 0, ${ISO},
                  ${recordId}, ${NOW}, 1
                )`;
            yield* ctx.sql`INSERT INTO avalon_chat_members (
                  member_id, org_id, chat_id, principal_kind, person_id, role, joined_at
                ) VALUES
                  (${`m_perf_hr_${i}`}, ${ctx.orgId}, ${chatId}, 'person', ${ctx.rhea.personId}, 'owner', ${ISO}),
                  (${`m_perf_hz_${i}`}, ${ctx.orgId}, ${chatId}, 'person', ${zoyaId}, 'member', ${ISO})`;
          }
        }),
      );

      let statements = 0;
      const transformer: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          statements += 1;
          return statement;
        });
      const first = yield* ctx.chats
        .subscribeChats([ctx.zoya], { orgId: ctx.orgId })
        .pipe(
          Stream.take(1),
          Stream.runCollect,
          Effect.provideService(Statement.CurrentTransformer, transformer),
        );
      const snap = first[0];
      assert.isDefined(snap);
      assert.strictEqual(snap!._tag, "snapshot");
      if (snap!._tag !== "snapshot") return;
      const taskChats = snap.chats.filter((c) => c.task !== undefined);
      assert.strictEqual(taskChats.length, 100);
      assert.isFalse(
        snap.chats.some((c) => c.chatId.startsWith("tc_perf_hidden_")),
        "batched visibility check must still hide inaccessible task chats",
      );
      assert.isBelow(
        statements,
        25,
        `expected batched snapshot queries < 25 for 100 task chats, got ${statements}`,
      );
    }),
  ),
);

it.effect(
  "R2-7 (Fix 4a): task-chat send/markRead ticks target only affected people and leave bystanders untouched",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: narrow work ticks",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "r2-7",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;

        const rheaStream = yield* makeWorkStream([ctx.rhea], { orgId: ctx.orgId });
        const meeraStream = yield* makeWorkStream([ctx.meera], { orgId: ctx.orgId });
        const zoyaStream = yield* makeWorkStream([ctx.zoya], { orgId: ctx.orgId });
        const seq0 = yield* ctx.records.seq(ctx.orgId);
        yield* rheaStream.start(seq0);
        yield* meeraStream.start(seq0);
        yield* zoyaStream.start(seq0);

        const tickQueue = yield* Queue.unbounded<Tick>();
        yield* ctx.records.changes(ctx.orgId).pipe(
          Stream.drop(1),
          Stream.runForEach((tick) => Queue.offer(tickQueue, tick)),
          Effect.forkScoped,
        );
        yield* Effect.yieldNow;

        // 1. Zoya sends a message -> only Rhea (other chat member) gets a tick; bystander Meera & sender Zoya do not.
        const msg1 = yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "Invented: ping Rhea",
          clientMessageId: "r2-7-m1",
        });
        const sendTick = yield* Queue.take(tickQueue);
        assert.strictEqual(sendTick.key, task.key);
        assert.lengthOf(rheaStream.pendingOf(sendTick), 1);
        assert.lengthOf(meeraStream.pendingOf(sendTick), 0);
        assert.lengthOf(zoyaStream.pendingOf(sendTick), 0);

        // 2. Rhea calls markRead -> only Rhea gets a tick; Zoya and Meera do not.
        yield* ctx.chats.markRead(ctx.rhea, { chatId, seq: msg1.seq });
        const readTick = yield* Queue.take(tickQueue);
        assert.strictEqual(readTick.key, task.key);
        assert.lengthOf(rheaStream.pendingOf(readTick), 1);
        assert.lengthOf(meeraStream.pendingOf(readTick), 0);
        assert.lengthOf(zoyaStream.pendingOf(readTick), 0);

        // 3. Rhea replies -> only Zoya gets a tick (no sqlite_sequence bump); Rhea and Meera do not.
        const msg2 = yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "Invented: reply to Zoya",
          clientMessageId: "r2-7-m2",
        });
        const replyTick = yield* Queue.take(tickQueue);
        assert.strictEqual(replyTick.key, task.key);
        assert.lengthOf(zoyaStream.pendingOf(replyTick), 1);
        assert.lengthOf(rheaStream.pendingOf(replyTick), 0);
        assert.lengthOf(meeraStream.pendingOf(replyTick), 0);

        // 4. Zoya calls markRead -> only Zoya gets a tick; repeating markRead at same seq emits nothing.
        yield* ctx.chats.markRead(ctx.zoya, { chatId, seq: msg2.seq });
        const zoyaReadTick = yield* Queue.take(tickQueue);
        assert.lengthOf(zoyaStream.pendingOf(zoyaReadTick), 1);
        assert.lengthOf(rheaStream.pendingOf(zoyaReadTick), 0);
        assert.lengthOf(meeraStream.pendingOf(zoyaReadTick), 0);

        yield* ctx.chats.markRead(ctx.zoya, { chatId, seq: msg2.seq });
        yield* Effect.yieldNow;
        assert.strictEqual(yield* Queue.size(tickQueue), 0, "no-op markRead must not emit a tick");

        // 5. Next real task update reaches bystander Meera cleanly with no gap/restart.
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          title: "Invented: narrow work ticks (updated)",
        });
        const editTick = yield* Queue.take(tickQueue);
        const meeraOut = yield* meeraStream.batch(meeraStream.pendingOf(editTick));
        assert.isFalse(
          meeraOut.some((ev) => ev._tag === "snapshot-required"),
          "skipping targeted ticks must not open a sequence gap for bystander owners",
        );
        assert.isTrue(meeraOut.some((ev) => ev._tag === "upsert" && ev.record.key === task.key));
      }),
    ),
);

it.effect(
  "R2-8 (Fix 5): waiting items obey task sight, archived task chat reopens via discuss, and K267 re-run preserves missing read marks",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        // 1. Suspected #6: waiting item on a private task chat is hidden from snapshot for a stale member.
        const priv = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: waiting item sight",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "r2-8-wait",
        });
        const privOpen = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: priv.key });
        if (privOpen._tag !== "chat") return assert.fail("expected chat");
        const privChatId = privOpen.chat.chatId;
        const privMsg = yield* ctx.chats.send(ctx.rhea, {
          chatId: privChatId,
          body: "Invented: secret question for Arjun",
          clientMessageId: "r2-8-wait-msg",
        });
        // Insert an open waiting item for Arjun on that task chat, verify Arjun sees it while he has sight,
        // then hide the task directly in SQL (leaving member & waiting rows intact to test the read-time gate).
        yield* ctx.sql`INSERT INTO avalon_waiting (
            waiting_id, org_id, person_id, chat_id, message_id, widget_id, reason, created_at
          ) VALUES (
            'wait_r2_8', ${ctx.orgId}, ${arjunId}, ${privChatId}, ${privMsg.messageId},
            NULL, 'question', ${ISO}
          )`;
        const arjunBeforeSnap = (yield* ctx.chats
          .subscribeChats([ctx.arjun], { orgId: ctx.orgId })
          .pipe(Stream.take(1), Stream.runCollect))[0];
        assert.isDefined(arjunBeforeSnap);
        assert.strictEqual(arjunBeforeSnap!._tag, "snapshot");
        if (arjunBeforeSnap!._tag === "snapshot") {
          assert.isTrue(
            arjunBeforeSnap.waiting.some((w) => w.waitingId === "wait_r2_8"),
            "waiting item should appear while Arjun still sees the task",
          );
        }
        yield* ctx.sql`UPDATE avalon_records SET owner_id = ${zoyaId}, sensitive = 1 WHERE org_id = ${ctx.orgId} AND record_id = ${priv.recordId}`;
        const arjunSnap = (yield* ctx.chats
          .subscribeChats([ctx.arjun], { orgId: ctx.orgId })
          .pipe(Stream.take(1), Stream.runCollect))[0];
        assert.isDefined(arjunSnap);
        assert.strictEqual(arjunSnap!._tag, "snapshot");
        if (arjunSnap!._tag === "snapshot") {
          assert.isFalse(
            arjunSnap.waiting.some((w) => w.waitingId === "wait_r2_8"),
            "waiting item on inaccessible task chat must be filtered out of snapshot",
          );
        }

        // 2. Suspected #7: deleting/archiving a task chat hides it, and discuss reopens it cleanly.
        const reopen = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: reopen archived task chat",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "r2-8-reopen",
        });
        const firstOpen = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: reopen.key });
        if (firstOpen._tag !== "chat") return assert.fail("expected chat");
        // Archived as a host before task chats refused delete could leave it.
        yield* ctx.sql`UPDATE avalon_chats SET archived_at = ${ISO}
          WHERE org_id = ${ctx.orgId} AND chat_id = ${firstOpen.chat.chatId}`;
        const whileArchived = yield* OwnerWork.get([ctx.rhea], {
          orgId: ctx.orgId,
          key: reopen.key,
        });
        assert.isNull(
          whileArchived.discussion?.chatId ?? null,
          "archived chat should not show as active",
        );
        const reopened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: reopen.key });
        if (reopened._tag !== "chat") return assert.fail("expected chat");
        assert.strictEqual(reopened.chat.chatId, firstOpen.chat.chatId);
        assert.isNull(reopened.chat.archivedAt, "discuss should unarchive an archived task chat");
        const afterReopen = yield* ctx.chats.send(ctx.zoya, {
          chatId: reopened.chat.chatId,
          body: "Invented: back in action",
          clientMessageId: "r2-8-reopen-msg",
        });
        assert.strictEqual(afterReopen.status, "posted");

        // 3. Low #8: second K267 migration run with insertedCount = 0 does not fabricate read marks.
        const migTask = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: k267 rerun read state",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "r2-8-k267",
        });
        yield* ctx.sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES (
            ${ctx.orgId}, 'cmt_r2_8', ${migTask.recordId}, 1, 'person', ${zoyaId},
            'Invented: migrated line', '[]', 'hr28', ${NOW - 10_000}, NULL
          )`;
        yield* migrateTaskCommentsToChats();
        const [migChat] = yield* ctx.sql<{ chatId: string }>`SELECT chat_id AS "chatId"
          FROM avalon_chats WHERE org_id = ${ctx.orgId} AND task_record_id = ${migTask.recordId}`;
        assert.isDefined(migChat);
        // Post a fresh live message and delete Zoya's read state to simulate a newly joined member with no read row.
        yield* ctx.chats.send(ctx.rhea, {
          chatId: migChat!.chatId as never,
          body: "Invented: fresh post-cutover message",
          clientMessageId: "r2-8-live",
        });
        yield* ctx.sql`DELETE FROM avalon_read_state WHERE org_id = ${ctx.orgId} AND chat_id = ${migChat!.chatId}`;
        // Re-running migration with zero new comments must NOT write read rows.
        yield* migrateTaskCommentsToChats();
        const readRows = yield* ctx.sql`SELECT 1 FROM avalon_read_state
          WHERE org_id = ${ctx.orgId} AND chat_id = ${migChat!.chatId}`;
        assert.lengthOf(readRows, 0, "no-op K267 re-run must not fabricate avalon_read_state rows");
      }),
    ),
);

it.effect(
  "R2-9 (groups merge): someone who cannot see a task cannot be named (@Name) into its task chat",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: mention sight gate",
          owner: { _tag: "person", personId: arjunId },
          alsoOn: [{ _tag: "person", personId: zoyaId }],
          clientRequestId: "r2-9",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        assert.strictEqual(opened.chat.defaultAnswerer, false);
        const chatId = opened.chat.chatId;

        // Add a member-owned agent belonging to Arjun while Arjun still sees the task.
        const arjunBot = AvalonAgentId.make("arjun-bot-r29");
        yield* ctx.sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${arjunBot}, ${ctx.orgId}, 'ArjunBot', 'lead', ${arjunId}, ${ISO})`;
        yield* ctx.sql`INSERT INTO avalon_chat_members (
            member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at
          ) VALUES ('m_arjun_bot_r29', ${ctx.orgId}, ${chatId}, 'agent', ${arjunBot}, 'member', ${ISO})`;

        // Hide the task from Arjun directly in SQL (leaving stale member rows intact).
        yield* ctx.sql`UPDATE avalon_records SET owner_id = ${zoyaId}, fields_json = '{}', sensitive = 1
          WHERE org_id = ${ctx.orgId} AND record_id = ${task.recordId}`;

        // Naming @Arjun or @ArjunBot must NOT match either stale member.
        const blocked = yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "@Arjun @ArjunBot please look at this",
          clientMessageId: "r2-9-blocked",
        });
        assert.deepStrictEqual(
          blocked.mentions,
          [],
          "someone who cannot see the task must not be named into its chat",
        );

        // Naming @Zoya (who still sees the task as holder) DOES match Zoya.
        const allowed = yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "@Zoya please look at this",
          clientMessageId: "r2-9-allowed",
        });
        const zoyaMember = (yield* ctx.repo.listMembers({ orgId: ctx.orgId, chatId })).find(
          (m) =>
            m.leftAt === null && m.principal._tag === "person" && m.principal.personId === zoyaId,
        )!;
        assert.deepStrictEqual(allowed.mentions, [zoyaMember.memberId]);
      }),
    ),
);

it.effect(
  "R2-10 (after the add decision): joining someone to a task's chat, with or without earlier messages, always leaves them able to see the task",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        for (const showEarlier of [undefined, false, true] as const) {
          const tag = `r2-10-${String(showEarlier)}`;
          const priv = yield* OwnerWork.create([ctx.rhea], {
            orgId: ctx.orgId,
            title: `Invented: join sight gate ${tag}`,
            owner: { _tag: "person", personId: arjunId },
            clientRequestId: tag,
          });
          yield* OwnerWork.update([ctx.rhea], {
            orgId: ctx.orgId,
            key: priv.key,
            rev: priv.rev,
            sensitive: true,
          });
          const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: priv.key });
          if (opened._tag !== "chat") return assert.fail("expected chat");
          yield* ctx.groups.addMember([ctx.rhea], {
            chatId: opened.chat.chatId,
            principal: { _tag: "person", personId: zoyaId },
            ...(showEarlier === undefined ? {} : { showEarlier }),
          });
          const members = yield* ctx.repo.listMembers({
            orgId: ctx.orgId,
            chatId: opened.chat.chatId,
          });
          assert.isTrue(
            members.some(
              (m) =>
                m.leftAt === null &&
                m.principal._tag === "person" &&
                m.principal.personId === zoyaId,
            ),
          );
          const seen = yield* Effect.exit(
            OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: priv.key }),
          );
          assert.strictEqual(seen._tag, "Success", `in the chat but can't see it (${tag})`);
        }
      }),
    ),
);

it.effect(
  "R2-11 (groups merge): someone who cannot see a task is not sent private notices or allowed stopAll on its chat",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const stop = yield* AvalonStop;
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: secret rollout budget",
          owner: { _tag: "person", personId: arjunId },
          alsoOn: [{ _tag: "person", personId: zoyaId }],
          clientRequestId: "r2-11",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId,
          principal: { _tag: "agent", agentId: chief },
        });
        // Grant both Arjun and Zoya reach to Chief so both could receive private notices in general.
        yield* ctx.sql`INSERT INTO avalon_lead_access (org_id, person_id, agent_id, granted_at, granted_by)
          VALUES (${ctx.orgId}, ${arjunId}, ${chief}, ${ISO}, ${ctx.rhea.personId}),
                 (${ctx.orgId}, ${zoyaId}, ${chief}, ${ISO}, ${ctx.rhea.personId})
          ON CONFLICT DO NOTHING`;

        // Both Arjun and Zoya ask @Chief of staff (queuing wake-ups in the task chat).
        const arjunAsk = yield* ctx.chats.send(ctx.arjun, {
          chatId,
          body: "@Chief of staff summarize the rollout budget",
          clientMessageId: "r2-11-arjun-ask",
        });
        const zoyaAsk = yield* ctx.chats.send(ctx.zoya, {
          chatId,
          body: "@Chief of staff summarize the timeline",
          clientMessageId: "r2-11-zoya-ask",
        });

        // Hide the task from Arjun directly in SQL (leaving his stale member row intact).
        yield* ctx.sql`UPDATE avalon_records SET owner_id = ${zoyaId}, fields_json = '{}', sensitive = 1
          WHERE org_id = ${ctx.orgId} AND record_id = ${task.recordId}`;

        // Arjun cannot call stopAll on a task chat he can no longer see.
        const stopDenied = yield* Effect.flip(stop.stopAll([ctx.arjun], { chatId }));
        assert.strictEqual(stopDenied._tag, "AvalonChatError");
        if (stopDenied._tag === "AvalonChatError")
          assert.strictEqual(stopDenied.reason, "not_found");

        // Rhea calls stopAll -> cancels both queued events and attempts private notices.
        const stopped = yield* stop.stopAll([ctx.rhea], { chatId });
        assert.strictEqual(stopped.cancelled, 2);

        // Arjun MUST NOT receive the private notice (no task title or excerpt leaked).
        const arjunNotices = yield* ctx.sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${ctx.orgId} AND message_id = ${`${STORED_ID.stopUnanswered}${arjunAsk.messageId}`}`;
        assert.lengthOf(
          arjunNotices,
          0,
          "someone who cannot see the task must not receive private notices from its chat",
        );

        // Zoya (who still sees the task as holder) DOES receive her private notice.
        const zoyaNotices = yield* ctx.sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${ctx.orgId} AND message_id = ${`${STORED_ID.stopUnanswered}${zoyaAsk.messageId}`}`;
        assert.lengthOf(
          zoyaNotices,
          1,
          "a teammate who still sees the task should still receive her Stop-all private notice",
        );
      }),
    ),
);

const turnIn = (
  ctx: Ctx,
  tag: string,
  chatId: string,
  personId: AvalonPersonId,
  messageId: string,
) =>
  Effect.gen(function* () {
    const wake = AvalonWakeupId.make(`wake-${tag}`);
    yield* ctx.sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
      VALUES (${wake}, ${ctx.orgId}, ${chief}, 'chief-thread', 'test', ${NOW}, 'running', ${JSON.stringify([`ev-${tag}`])}, NULL)`;
    yield* ctx.sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${`ev-${tag}`}, ${ctx.orgId}, ${chief}, 'chat.message', 'P0',
        ${JSON.stringify({ chatId, messageId, provenance: { _tag: "human", personId } })},
        ${NOW}, ${NOW}, 'claimed', ${wake})`;
    // As the runner stores it when it claims the wake-up.
    const audience = yield* turnAudience({ orgId: ctx.orgId, agentId: chief, wakeupId: wake });
    yield* ctx.sql`UPDATE avalon_wakeups SET audience = ${audience} WHERE wakeup_id = ${wake}`;
    return { wake, audience };
  });

it.effect.each([
  ["a member has left (R3-3)", true],
  ["control: no one has left", false],
] as const)(
  "R3-3: the agent named in an owner and co-owner task chat reads and answers there when %s",
  ([tag, leaves]) =>
    run((ctx) =>
      Effect.gen(function* () {
        const key = leaves ? "r3-3-left" : "r3-3-stays";
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: `Invented: ${tag}`,
          owner: { _tag: "person", personId: meeraId },
          clientRequestId: key,
        });
        const on = yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          alsoOn: [{ _tag: "person", personId: zoyaId }],
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId: opened.chat.chatId,
          principal: { _tag: "agent", agentId: chief },
        });
        if (leaves)
          yield* OwnerWork.update([ctx.rhea], {
            orgId: ctx.orgId,
            key: task.key,
            rev: on.rev,
            alsoOn: [],
          });
        const zoyaIn =
          yield* ctx.sql`SELECT 1 FROM avalon_chat_members WHERE chat_id = ${opened.chat.chatId}
          AND person_id = ${zoyaId} AND left_at IS NULL`;
        assert.lengthOf(zoyaIn, leaves ? 0 : 1);
        const sent = yield* ctx.chats.send(ctx.meera, {
          chatId: opened.chat.chatId,
          body: "Invented: @Chief what is left?",
          clientMessageId: `${key}-ask`,
        });
        const { wake, audience } = yield* turnIn(
          ctx,
          key,
          opened.chat.chatId,
          meeraId,
          sent.messageId,
        );
        assert.strictEqual(audience, "shared");
        const bridge = Option.getOrThrow(
          yield* (yield* AvalonIdentity).agentForWakeup({ orgId: ctx.orgId, wakeupId: wake }),
        );
        const read = yield* Effect.exit(ctx.chats.read(bridge, { chatId: opened.chat.chatId }));
        assert.strictEqual(read._tag, "Success");
        const post = yield* Effect.exit(
          ctx.chats.send(bridge, {
            chatId: opened.chat.chatId,
            body: "Invented: two steps left.",
            clientMessageId: `${key}-reply`,
          }),
        );
        // Past the sight check, the reply stops only at the floor this test never opened.
        assert.notInclude(JSON.stringify(post), "record not found");
      }),
    ),
);

const scopeOfChat = (ctx: Ctx, chatId: string) =>
  ctx.sql<{ scope: string | null }>`SELECT scope_id AS scope FROM avalon_chats
    WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`.pipe(Effect.map((rows) => rows[0]?.scope));

it.effect(
  "the owner speaking first in a shared task's discussion is answered for everyone who reads the task",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        yield* liveScopes(ctx.sql).syncMemberships(ctx.orgId);
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: repaint the stockroom",
          owner: { _tag: "person", personId: ctx.rhea.personId },
          clientRequestId: "owner-first",
        });
        yield* OwnerWork.share([ctx.rhea], { orgId: ctx.orgId, keys: [task.key], shared: true });
        // With a co-owner, so the task has a discussion: the two of them are all who are in it.
        const opened = yield* discuss([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          withPersonId: meeraId,
        });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const { chatId } = opened.chat;
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId,
          principal: { _tag: "agent", agentId: chief },
        });
        // Nobody below the owner level has opened it yet.
        assert.deepStrictEqual(
          yield* ctx.sql`SELECT person_id AS "personId" FROM avalon_chat_members
            WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} AND principal_kind = 'person'
              AND left_at IS NULL ORDER BY person_id`,
          [meeraId, ctx.rhea.personId].toSorted().map((personId) => ({ personId })),
        );
        assert.strictEqual(yield* scopeOfChat(ctx, chatId), AVALON_SCOPE_COMPANY);
        const sent = yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "Invented: @Chief what does the paint cost?",
          clientMessageId: "owner-first-ask",
        });
        const { wake, audience } = yield* turnIn(
          ctx,
          "owner-first",
          chatId,
          ctx.rhea.personId,
          sent.messageId,
        );
        assert.strictEqual(audience, "shared");
        const reach = yield* turnPeople({ orgId: ctx.orgId, agentId: chief, wakeupId: wake });
        assert.deepStrictEqual(reach?.people, [arjunId, zoyaId]);
        assert.deepStrictEqual(reach?.askers, []);
      }),
    ),
);

it.effect(
  "a chat is moved to another scope only when it is a group about no task, and one opened to others is theirs at once",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        yield* liveScopes(ctx.sql).syncMemberships(ctx.orgId);
        const people = yield* AvalonPeople.AvalonPeople.pipe(
          Effect.provide(
            AvalonPeople.layer.pipe(
              Layer.provide(
                Layer.mock(SessionStore)({ cookieName: "test", legacyCookieName: undefined }),
              ),
            ),
          ),
        );
        yield* ctx.sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('move-owner', ${ctx.orgId}, ${ctx.rhea.personId}, ${NOW})`;
        const session = {
          sessionId: AuthSessionId.make("move-owner"),
          subject: "owner",
          method: "bearer-access-token" as const,
          scopes: [AuthAvalonChatScope],
        };
        const move = (chatId: AvalonChatId) =>
          people.transferScope(session, {
            orgId: ctx.orgId,
            chatId,
            scopeId: AVALON_SCOPE_COMPANY,
          });

        // Her own chat with the agent stays hers alone.
        const direct = ctx.ownerAgentChat.chatId;
        const directScope = yield* scopeOfChat(ctx, direct);
        const kept = yield* Effect.flip(move(direct));
        assert.include(kept, { reason: "not_allowed" });
        assert.include(kept.message, "stays theirs");
        assert.strictEqual(yield* scopeOfChat(ctx, direct), directScope);

        // A task's discussion goes where its task does, never on its own.
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: renew the lease",
          owner: { _tag: "person", personId: ctx.rhea.personId },
          clientRequestId: "move-task",
        });
        const opened = yield* discuss([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          withPersonId: meeraId,
        });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        assert.strictEqual(yield* scopeOfChat(ctx, opened.chat.chatId), AVALON_SCOPE_OWNERS);
        assert.include(yield* Effect.flip(move(opened.chat.chatId)), { reason: "not_allowed" });
        assert.strictEqual(yield* scopeOfChat(ctx, opened.chat.chatId), AVALON_SCOPE_OWNERS);

        // A group of the owner, a co-owner and the agent: an owner-only turn is answering there.
        const group = yield* ctx.groups.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: board notes",
          agentIds: [chief],
          personIds: [meeraId],
        });
        const sent = yield* ctx.chats.send(ctx.rhea, {
          chatId: group.chatId,
          body: "Invented: @Chief what is the margin?",
          clientMessageId: "move-ask",
        });
        const { wake, audience } = yield* turnIn(
          ctx,
          "move",
          group.chatId,
          ctx.rhea.personId,
          sent.messageId,
        );
        const turn = { orgId: ctx.orgId, agentId: chief, wakeupId: wake };
        assert.strictEqual(audience, "owner_only");
        assert.isTrue(yield* ownerOnlyChat(turn, group.chatId));

        assert.deepStrictEqual(yield* move(group.chatId), {
          previousScopeId: AVALON_SCOPE_OWNERS,
          scopeId: AVALON_SCOPE_COMPANY,
          widened: true,
        });
        // The running turn was built for the owners alone: it finishes nowhere.
        assert.lengthOf(
          yield* ctx.sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${ctx.orgId}
            AND wakeup_id = ${wake} AND status = 'running' AND aborted_at IS NOT NULL`,
          1,
        );
        // Still only the owner and a co-owner in it, and already everyone's to read.
        assert.deepStrictEqual(
          yield* ctx.sql`SELECT person_id AS "personId" FROM avalon_chat_members
            WHERE org_id = ${ctx.orgId} AND chat_id = ${group.chatId}
              AND principal_kind = 'person' AND left_at IS NULL ORDER BY person_id`,
          [meeraId, ctx.rhea.personId].toSorted().map((personId) => ({ personId })),
        );
        assert.strictEqual(yield* turnAudience(turn), "shared");
        assert.isFalse(yield* ownerOnlyChat(turn, group.chatId));
      }),
    ),
);

it.effect(
  "a shared promise made on a deal kept private is the owners' from its first write, and so is its discussion",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const byOwner = {
          actor: { _tag: "person" as const, personId: ctx.rhea.personId },
          via: "owner" as const,
        };
        const client = yield* ctx.records.create(ctx.orgId, byOwner, {
          list: "clients",
          originKey: "quiet client",
          title: "Invented: quiet client",
          owner: { _tag: "person", personId: ctx.rhea.personId },
        });
        const quiet = yield* Deals.create([ctx.rhea], {
          orgId: ctx.orgId,
          party: client.row.key,
          title: "Invented quiet buyout",
          sensitive: true,
          clientRequestId: "quiet-deal",
        });
        const { row } = yield* ctx.records.create(ctx.orgId, byOwner, {
          originKey: "quiet promise",
          title: "Invented: send the buyout terms",
          owner: { _tag: "person", personId: ctx.rhea.personId },
          partyId: client.row.recordId,
          category: "obligation",
          team: true,
          links: [dealLink({ recordId: quiet.deal.recordId, key: quiet.deal.key })],
        });
        assert.deepStrictEqual(
          yield* ctx.sql`SELECT scope_id AS scope FROM avalon_records
            WHERE org_id = ${ctx.orgId} AND record_id = ${row.recordId}`,
          [{ scope: AVALON_SCOPE_OWNERS }],
        );
        const opened = yield* discuss([ctx.rhea], {
          orgId: ctx.orgId,
          key: row.key,
          withPersonId: meeraId,
        });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        assert.strictEqual(yield* scopeOfChat(ctx, opened.chat.chatId), AVALON_SCOPE_OWNERS);
      }),
    ),
);

const historyBodies = (ctx: Ctx, who: PersonIdentity, chatId: AvalonChatId) =>
  ctx.chats
    .history(who, { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 50 })
    .pipe(Effect.map((page) => page.messages.map((m) => m.body)));

it.effect.each([
  ["with earlier messages", true],
  ["without earlier messages", false],
] as const)(
  "FIX 3: the owner adds a teammate who can't see an ordinary task to its chat %s: they go on the task and in the chat",
  ([, showEarlier]) =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: `Invented: supplier audit ${String(showEarlier)}`,
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: `fix3-${String(showEarlier)}`,
        });
        assert.strictEqual(
          (yield* Effect.flip(OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: task.key })))
            .reason,
          "not_found",
        );
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        yield* ctx.chats.send(ctx.rhea, {
          chatId: opened.chat.chatId,
          body: "Invented: audit starts Monday",
          clientMessageId: `fix3-early-${String(showEarlier)}`,
        });
        const changesBefore = yield* ctx.sql`SELECT 1 FROM avalon_record_changes c
          JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
          WHERE r.key = ${task.key}`;
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId: opened.chat.chatId,
          principal: { _tag: "person", personId: zoyaId },
          showEarlier,
        });
        const seen = yield* OwnerWork.get([ctx.zoya], { orgId: ctx.orgId, key: task.key });
        assert.isTrue(
          JSON.stringify(seen).includes(zoyaId),
          "Zoya is on the task after being added to its chat",
        );
        const changesAfter = yield* ctx.sql`SELECT 1 FROM avalon_record_changes c
          JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
          WHERE r.key = ${task.key}`;
        assert.isAbove(changesAfter.length, changesBefore.length, "the task change is recorded");
        const bodies = yield* historyBodies(ctx, ctx.zoya, opened.chat.chatId);
        // Task chats share full shared task history with everyone put on the task.
        assert.isTrue(bodies.includes("Invented: audit starts Monday"));
        yield* ctx.chats.send(ctx.zoya, {
          chatId: opened.chat.chatId,
          body: "Invented: I can make Monday",
          clientMessageId: `fix3-zoya-${String(showEarlier)}`,
        });
      }),
    ),
);

it.effect(
  "FIX 3: a teammate on a private task who may not change its people can't bring someone into its discussion, and is told why",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const kaiId = AvalonPersonId.make("kai");
        yield* ctx.sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
          VALUES (${kaiId}, ${ctx.orgId}, 'kai', 'Kai', ${ISO}, 'member', 1)`;
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: private hiring plan",
          owner: { _tag: "person", personId: arjunId },
          alsoOn: [{ _tag: "person", personId: zoyaId }],
          clientRequestId: "fix3-private",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          sensitive: true,
        });
        const refused = yield* Effect.flip(
          discuss([ctx.zoya], { orgId: ctx.orgId, key: task.key, withPersonId: kaiId }),
        );
        assert.deepInclude(refused, {
          reason: "not_allowed",
          message: "This task is private. Ask Arjun to add them.",
        });
        const kai: PersonIdentity = { _tag: "person", orgId: ctx.orgId, personId: kaiId };
        assert.strictEqual(
          (yield* Effect.flip(OwnerWork.get([kai], { orgId: ctx.orgId, key: task.key }))).reason,
          "not_found",
        );
      }),
    ),
);

it.effect(
  "FIX 3: adding someone to the chat of a promise on a private deal is refused, saying so, and changes nothing",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const byOwner = {
          actor: { _tag: "person" as const, personId: ctx.rhea.personId },
          via: "owner" as const,
        };
        const make = (originKey: string, fields: object) =>
          ctx.records
            .create(ctx.orgId, byOwner, {
              originKey,
              title: `Invented: ${originKey}`,
              owner: { _tag: "person", personId: ctx.rhea.personId },
              ...fields,
            })
            .pipe(Effect.map(({ row }) => row));
        const client = yield* make("fix3 kilns", { list: "clients" });
        const deal = yield* Deals.create([ctx.rhea], {
          orgId: ctx.orgId,
          party: client.key,
          title: "Invented kiln order",
          clientRequestId: "fix3-deal",
        });
        const promise = yield* make("send the kiln plan", {
          owner: { _tag: "person", personId: meeraId },
          partyId: client.recordId,
          category: "obligation",
          links: [dealLink({ recordId: deal.deal.recordId, key: deal.deal.key })],
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: promise.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        yield* Deals.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: deal.deal.key,
          rev: deal.deal.rev,
          sensitive: true,
        });
        const refused = yield* Effect.flip(
          ctx.groups.addMember([ctx.rhea], {
            chatId: opened.chat.chatId,
            principal: { _tag: "person", personId: zoyaId },
            showEarlier: true,
          }),
        );
        assert.deepInclude(refused, {
          reason: "not_allowed",
          message: "This task is a promise on a private deal, so they can't see it or its chat.",
        });
        const members = yield* ctx.repo.listMembers({
          orgId: ctx.orgId,
          chatId: opened.chat.chatId,
        });
        assert.isFalse(
          members.some(
            (m) =>
              m.leftAt === null && m.principal._tag === "person" && m.principal.personId === zoyaId,
          ),
        );
        const after = yield* ctx.records.get(ctx.orgId, promise.key);
        assert.notInclude(after?.fieldsJson ?? "", zoyaId, "the task's people are unchanged");
      }),
    ),
);

it.effect("FIX 3: an agent that isn't the owner's can't join a task's chat", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const zoyaAgentId = AvalonAgentId.make("zoya-fix3-agent");
      yield* ctx.sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${zoyaAgentId}, ${ctx.orgId}, 'Zoya helper', 'lead', ${zoyaId}, ${ISO})`;
      const task = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: agent join",
        owner: { _tag: "person", personId: arjunId },
        clientRequestId: "fix3-agent",
      });
      const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
      if (opened._tag !== "chat") return assert.fail("expected chat");
      const refused = yield* Effect.exit(
        ctx.groups.addMember([ctx.rhea], {
          chatId: opened.chat.chatId,
          principal: { _tag: "agent", agentId: zoyaAgentId },
        }),
      );
      assert.strictEqual(refused._tag, "Failure");
      const members = yield* ctx.repo.listMembers({
        orgId: ctx.orgId,
        chatId: opened.chat.chatId,
      });
      assert.isFalse(
        members.some((m) => m.principal._tag === "agent" && m.principal.agentId === zoyaAgentId),
      );
    }),
  ),
);

it.effect(
  "4a/4b: nobody renames or deletes a task's chat, and its holder stays in it until handed over",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: kiln rota",
          owner: { _tag: "person", personId: zoyaId },
          alsoOn: [{ _tag: "person", personId: arjunId }],
          clientRequestId: "4ab-task",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const { chatId } = opened.chat;
        const refusal = (message: string) => ({ reason: "not_allowed", message });

        assert.deepInclude(
          yield* Effect.flip(ctx.groups.rename([ctx.rhea], { chatId, title: "Invented: other" })),
          refusal("A task's chat takes the task's name. Rename the task instead."),
        );
        assert.deepInclude(
          yield* Effect.flip(ctx.groups.remove([ctx.rhea], { chatId })),
          refusal("A task's chat lasts as long as the task does."),
        );
        const chat = yield* ctx.repo.getChat({ orgId: ctx.orgId, chatId });
        assert.strictEqual(Option.getOrThrow(chat).title, "Invented: kiln rota");
        assert.isNull(Option.getOrThrow(chat).archivedAt);

        const memberOf = (personId: AvalonPersonId) =>
          ctx.repo
            .listMembers({ orgId: ctx.orgId, chatId })
            .pipe(
              Effect.map((rows) =>
                rows.find(
                  (m) => m.principal._tag === "person" && m.principal.personId === personId,
                ),
              ),
            );
        const zoyaRow = yield* memberOf(zoyaId);
        assert.isDefined(zoyaRow);
        assert.deepInclude(
          yield* Effect.flip(
            ctx.groups.removeMember([ctx.rhea], { chatId, memberId: zoyaRow!.memberId }),
          ),
          refusal("They hold this task, so they stay in its chat. Hand the task over first."),
        );
        assert.isNull((yield* memberOf(zoyaId))?.leftAt);

        // Control: someone else on the task leaves the chat as in any group.
        const arjunRow = yield* memberOf(arjunId);
        assert.isDefined(arjunRow);
        yield* ctx.groups.removeMember([ctx.rhea], { chatId, memberId: arjunRow!.memberId });
        assert.isNotNull((yield* memberOf(arjunId))?.leftAt);
        // Control: an ordinary group still renames.
        const group = yield* ctx.groups.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: studio",
          agentIds: [],
          personIds: [zoyaId],
        });
        const renamed = yield* ctx.groups.rename([ctx.rhea], {
          chatId: group.chatId,
          title: "Invented: studio two",
        });
        assert.strictEqual(renamed.title, "Invented: studio two");
      }),
    ),
);

it.effect(
  "4d/4e: a task's chat carries its holder, its next step and a step count read from its steps",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: glaze test",
          owner: { _tag: "person", personId: zoyaId },
          alsoOn: [{ _tag: "person", personId: arjunId }],
          steps: ["Mix the glaze", "Fire a tile", "Photograph it"],
          clientRequestId: "4de-task",
        });
        yield* OwnerWork.tickStep([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          index: 0,
          title: "Mix the glaze",
          done: true,
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        assert.deepInclude(opened.chat.task, {
          steps: { done: 1, total: 3 },
          holderName: "Zoya",
          holder: { _tag: "person", personId: zoyaId },
          nextStep: "Fire a tile",
        });
        // Arjun sees the task, so his list row carries the same.
        const arjunSnap = yield* ctx.chats
          .subscribeChats([ctx.arjun], { orgId: ctx.orgId })
          .pipe(Stream.take(1), Stream.runCollect);
        const arjunRow =
          arjunSnap[0]?._tag === "snapshot"
            ? arjunSnap[0].chats.find((c) => c.chatId === opened.chat.chatId)
            : undefined;
        assert.deepInclude(arjunRow?.task, { holderName: "Zoya", nextStep: "Fire a tile" });

        // All ticked: no next step. A solo task's reference reads the same way.
        for (const [index, title] of [
          [1, "Fire a tile"],
          [2, "Photograph it"],
        ] as const)
          yield* OwnerWork.tickStep([ctx.rhea], {
            orgId: ctx.orgId,
            key: task.key,
            index,
            title,
            done: true,
          });
        const done = yield* ctx.repo.getChat({ orgId: ctx.orgId, chatId: opened.chat.chatId });
        assert.deepInclude(Option.getOrThrow(done).task, { steps: { done: 3, total: 3 } });
        assert.notProperty(Option.getOrThrow(done).task, "nextStep");
        const solo = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: solo errand",
          owner: { _tag: "person", personId: ctx.rhea.personId },
          steps: ["Post the parcel"],
          clientRequestId: "4de-solo",
        });
        const alone = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: solo.key });
        if (alone._tag !== "solo") return assert.fail("expected a solo task");
        assert.deepInclude(alone.task, {
          steps: { done: 0, total: 1 },
          nextStep: "Post the parcel",
        });

        // A teammate who can't see a task never gets its chat, so never its reference.
        const hidden = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: hidden glaze",
          owner: { _tag: "person", personId: zoyaId },
          steps: ["Secret step"],
          clientRequestId: "4de-hidden",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: hidden.key,
          rev: hidden.rev,
          sensitive: true,
        });
        const hiddenChat = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: hidden.key });
        if (hiddenChat._tag !== "chat") return assert.fail("expected chat");
        const arjunAgain = yield* ctx.chats
          .subscribeChats([ctx.arjun], { orgId: ctx.orgId })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.notInclude(JSON.stringify(arjunAgain), "Secret step");
      }),
    ),
);

const promiseChatWithZoya = (ctx: Ctx, tag: string) =>
  Effect.gen(function* () {
    const byOwner = {
      actor: { _tag: "person" as const, personId: ctx.rhea.personId },
      via: "owner" as const,
    };
    const make = (originKey: string, fields: object) =>
      ctx.records
        .create(ctx.orgId, byOwner, {
          originKey,
          title: `Invented: ${originKey}`,
          owner: { _tag: "person", personId: ctx.rhea.personId },
          ...fields,
        })
        .pipe(Effect.map(({ row }) => row));
    const client = yield* make(`${tag} client`, { list: "clients" });
    const deal = yield* Deals.create([ctx.rhea], {
      orgId: ctx.orgId,
      party: client.key,
      title: `Invented ${tag} order`,
      clientRequestId: `${tag}-deal`,
    });
    const promise = yield* make(`${tag} promise`, {
      owner: { _tag: "person", personId: zoyaId },
      partyId: client.recordId,
      category: "obligation",
      links: [dealLink({ recordId: deal.deal.recordId, key: deal.deal.key })],
    });
    const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: promise.key });
    if (opened._tag !== "chat") return yield* Effect.die("expected the promise's chat");
    yield* ctx.chats.send(ctx.rhea, {
      chatId: opened.chat.chatId,
      body: `Invented: ${tag} terms are agreed`,
      clientMessageId: `${tag}-terms`,
    });
    return { promise, chatId: opened.chat.chatId };
  });

const zoyaActiveIn = (ctx: Ctx, chatId: AvalonChatId) =>
  ctx.sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}
    AND person_id = ${zoyaId} AND left_at IS NULL`.pipe(Effect.map((rows) => rows.length > 0));

it.effect(
  "FIX 4: switching Deals off takes out of a promise's chat whoever no longer sees the promise",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { chatId } = yield* promiseChatWithZoya(ctx, "fix4-off");
        assert.isTrue(yield* zoyaActiveIn(ctx, chatId));
        const shell = yield* AvalonShell;
        const { rev } = yield* shell.get(ctx.orgId);
        yield* shell.set(ctx.orgId, ctx.rhea.personId, rev, [{ id: "deals", on: false }]);
        assert.isFalse(yield* zoyaActiveIn(ctx, chatId), "a row left behind by the switch");
      }),
    ),
);

it.effect(
  "FIX 4: a row left in a task's chat after its person lost sight quotes nothing from it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { chatId } = yield* promiseChatWithZoya(ctx, "fix4-quote");
        const [said] = yield* ctx.sql<{ messageId: string }>`SELECT message_id AS "messageId"
          FROM avalon_messages WHERE chat_id = ${chatId} AND body LIKE '%terms are agreed'`;
        const source = `${STORED_ID.prefix}chat:${chatId}:message:${said!.messageId}`;
        assert.strictEqual((yield* readableSources(ctx.orgId, zoyaId, [source])).size, 1);
        // As a switch made before this fix left it: hidden from her, her row still there.
        yield* ctx.sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
          VALUES (${ctx.orgId}, '[{"id":"deals","on":false}]', 1, ${ctx.rhea.personId}, ${NOW})
          ON CONFLICT (org_id) DO UPDATE SET shell_json = excluded.shell_json`;
        assert.isTrue(yield* zoyaActiveIn(ctx, chatId));
        assert.strictEqual(
          (yield* readableSources(ctx.orgId, zoyaId, [source])).size,
          0,
          "the stale row still quotes the promise's chat",
        );
      }),
    ),
);

it.effect(
  "REVIEW 2-1: someone who loses sight of a task hears only that its chat is gone, never its new title or step",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: kiln rota",
          owner: { _tag: "person", personId: zoyaId },
          alsoOn: [{ _tag: "person", personId: arjunId }],
          steps: ["Sweep the shelves"],
          clientRequestId: "r21-task",
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;

        const events = yield* Queue.unbounded<AvalonChatListEvent>();
        yield* ctx.chats.subscribeChats([ctx.arjun], { orgId: ctx.orgId }).pipe(
          Stream.runForEach((event) => Queue.offer(events, event)),
          Effect.forkScoped,
        );
        assert.strictEqual((yield* Queue.take(events))._tag, "snapshot");
        const open = yield* Stream.toQueue(ctx.chats.subscribe(ctx.arjun, { chatId }), {
          capacity: "unbounded",
        });
        yield* Queue.take(open);

        // Made private, taken off, retitled and given a new step in one change: Arjun loses sight.
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          sensitive: true,
          alsoOn: [],
          title: "Invented: SECRET layoff plan",
          steps: [{ title: "Invented: SECRET severance list", done: false }],
        });
        let gone: AvalonChatSummary | undefined;
        while (gone === undefined) {
          const event = yield* Queue.take(events);
          assert.notInclude(JSON.stringify(event), "SECRET");
          if (event._tag === "chat" && event.chat.chatId === chatId) gone = event.chat;
        }
        assert.isTrue(gone.members.every((member) => member.leftAt !== null));
        assert.isNull(gone.title);
        assert.notProperty(gone, "task");
        assert.isNull(gone.lastMessage);
        // His open chat hears only that he left, then ends.
        const seen = yield* Stream.runCollect(Stream.fromQueue(open).pipe(Stream.take(1)));
        assert.notInclude(JSON.stringify(seen), "SECRET");
        assert.deepInclude(seen[0], { _tag: "member" });
      }),
    ),
);

it.effect(
  "REVIEW 2-1: a co-owner lowered to member hears only that a private task's chat is gone",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: board pack",
          owner: { _tag: "person", personId: zoyaId },
          steps: ["Invented: draft the pack"],
          clientRequestId: "r21-demote",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          sensitive: true,
        });
        const opened = yield* discuss([ctx.meera], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const events = yield* Stream.toQueue(
          ctx.chats.subscribeChats([ctx.meera], { orgId: ctx.orgId }),
          { capacity: "unbounded" },
        );
        assert.strictEqual((yield* Queue.take(events))._tag, "snapshot");
        const people = yield* AvalonPeople.AvalonPeople.pipe(
          Effect.provide(
            AvalonPeople.layer.pipe(
              Layer.provide(
                Layer.mock(SessionStore)({ cookieName: "test", legacyCookieName: undefined }),
              ),
            ),
          ),
        );
        yield* ctx.sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('r21-owner', ${ctx.orgId}, ${ctx.rhea.personId}, ${NOW})`;
        yield* people.setAccess(
          {
            sessionId: AuthSessionId.make("r21-owner"),
            subject: "owner",
            method: "bearer-access-token",
            scopes: [AuthAvalonChatScope],
          },
          { orgId: ctx.orgId, personId: meeraId, access: "member" },
        );
        let gone: AvalonChatSummary | undefined;
        while (gone === undefined) {
          const event = yield* Queue.take(events);
          if (event._tag === "chat" && event.chat.chatId === opened.chat.chatId) gone = event.chat;
        }
        assert.isTrue(gone.members.every((member) => member.leftAt !== null));
        assert.isNull(gone.title);
        assert.notProperty(gone, "task");
      }),
    ),
);

it.effect("REVIEW 2-3: a task chat's roles follow the task, not who opened it", () =>
  run((ctx) =>
    Effect.gen(function* () {
      // Between two members only: nobody owner-level asked for it or is on it.
      const task = yield* OwnerWork.create([ctx.zoya], {
        orgId: ctx.orgId,
        title: "Invented: clay order",
        owner: { _tag: "person", personId: zoyaId },
        alsoOn: [{ _tag: "person", personId: arjunId }],
        clientRequestId: "r23-task",
      });
      // The holder opens it first: still a member like the rest.
      const opened = yield* discuss([ctx.zoya], { orgId: ctx.orgId, key: task.key });
      if (opened._tag !== "chat") return assert.fail("expected chat");
      const chatId = opened.chat.chatId;
      yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
      const roles = yield* ctx.sql<{ personId: string; role: string }>`SELECT
          person_id AS "personId", role FROM avalon_chat_members
        WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} ORDER BY person_id`;
      assert.deepStrictEqual(
        roles.map((row) => [row.personId, row.role]),
        [
          [arjunId, "member"],
          [ctx.rhea.personId, "owner"],
          [zoyaId, "member"],
        ],
      );
      const memberOf = (personId: string) =>
        ctx.sql<{
          memberId: AvalonMemberId;
        }>`SELECT member_id AS "memberId" FROM avalon_chat_members
          WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} AND person_id = ${personId}`.pipe(
          Effect.map((rows) => rows[0]!.memberId),
        );
      const zoyaMember = yield* memberOf(zoyaId);
      const holding = yield* Effect.flip(
        ctx.groups.removeMember([ctx.rhea], { chatId, memberId: zoyaMember }),
      );
      assert.include(holding.message, "They hold this task");

      // Handed over (shared, so Zoya still sees it): the old holder can go, the new one can't.
      yield* OwnerWork.share([ctx.rhea], { orgId: ctx.orgId, keys: [task.key], shared: true });
      yield* OwnerWork.assign([ctx.rhea], {
        orgId: ctx.orgId,
        key: task.key,
        to: { _tag: "person", personId: arjunId },
      });
      yield* ctx.groups.removeMember([ctx.rhea], { chatId, memberId: zoyaMember });
      assert.strictEqual(
        (yield* ctx.sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${ctx.orgId}
          AND chat_id = ${chatId} AND person_id = ${zoyaId} AND left_at IS NULL`).length,
        0,
      );
      const newHolder = yield* Effect.flip(
        ctx.groups.removeMember([ctx.rhea], { chatId, memberId: yield* memberOf(arjunId) }),
      );
      assert.include(newHolder.message, "They hold this task");
    }),
  ),
);

it.effect("REVIEW 2-4: undoing an import takes a discussed task's chat with it", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { row } = yield* ctx.records.create(
        ctx.orgId,
        { actor: { _tag: "person", personId: ctx.rhea.personId }, via: "import" },
        {
          list: "work",
          title: "Invented: imported glaze order",
          owner: { _tag: "person", personId: zoyaId },
          originKey: "import:r24:task:glaze",
        },
      );
      const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: row.key });
      if (opened._tag !== "chat") return assert.fail("expected chat");
      const chatId = opened.chat.chatId;
      yield* ctx.chats.send(ctx.zoya, {
        chatId,
        body: "Invented: glaze is mixed",
        clientMessageId: "r24-m1",
      });
      const events = yield* Stream.toQueue(
        ctx.chats.subscribeChats([ctx.zoya], { orgId: ctx.orgId }),
        { capacity: "unbounded" },
      );
      assert.strictEqual((yield* Queue.take(events))._tag, "snapshot");

      const imports = yield* AvalonImport;
      const undone = yield* imports.undo(ctx.orgId, ctx.rhea.personId, "r24", {
        apply: true,
        includeChanged: false,
      });
      assert.strictEqual(undone.applied, true);
      assert.isUndefined(yield* ctx.records.get(ctx.orgId, row.key));
      // Archived, nobody left in it, and Zoya's list hears it go.
      const [chat] = yield* ctx.sql<{ archivedAt: string | null }>`SELECT archived_at AS
        "archivedAt" FROM avalon_chats WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`;
      assert.isNotNull(chat?.archivedAt ?? null);
      assert.lengthOf(
        yield* ctx.sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${ctx.orgId}
          AND chat_id = ${chatId} AND left_at IS NULL`,
        0,
      );
      let gone = false;
      while (!gone) {
        const event = yield* Queue.take(events);
        gone =
          event._tag === "chat" &&
          event.chat.chatId === chatId &&
          event.chat.members.every((member) => member.leftAt !== null);
      }
      for (const who of [ctx.rhea, ctx.zoya]) {
        const snap = yield* ctx.chats
          .subscribeChats([who], { orgId: ctx.orgId })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.notInclude(JSON.stringify(snap), chatId);
      }
    }),
  ),
);

it.effect(
  "REVIEW 2-6: adding someone who already sees a task to its chat still puts them on it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: shelf labels",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "r26-task",
        });
        // Shared with the team: Arjun sees it without being on it.
        yield* OwnerWork.share([ctx.rhea], { orgId: ctx.orgId, keys: [task.key], shared: true });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const changes = ctx.sql<{ actorId: string }>`SELECT c.actor_id AS "actorId"
        FROM avalon_record_changes c JOIN avalon_records r
          ON r.org_id = c.org_id AND r.record_id = c.record_id
        WHERE r.org_id = ${ctx.orgId} AND r.key = ${task.key}`;
        const before = (yield* changes).length;
        for (const personId of [arjunId, meeraId])
          yield* ctx.groups.addMember([ctx.rhea], {
            chatId: opened.chat.chatId,
            principal: { _tag: "person", personId },
          });
        const after = yield* OwnerWork.get([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        assert.sameMembers(
          (after.alsoOn ?? []).map((one) => (one._tag === "person" ? one.personId : one.agentId)),
          [arjunId, meeraId],
        );
        const recorded = yield* changes;
        assert.lengthOf(recorded, before + 2);
        assert.deepStrictEqual(
          recorded.slice(before).map((one) => one.actorId),
          [ctx.rhea.personId, ctx.rhea.personId],
        );
        // Added again after leaving: already on it, so nothing more is recorded.
        const arjunMember = yield* ctx.sql<{ memberId: AvalonMemberId }>`SELECT member_id AS
        "memberId" FROM avalon_chat_members WHERE org_id = ${ctx.orgId}
        AND chat_id = ${opened.chat.chatId} AND person_id = ${arjunId}`;
        yield* ctx.groups.removeMember([ctx.rhea], {
          chatId: opened.chat.chatId,
          memberId: arjunMember[0]!.memberId,
        });
        yield* ctx.groups.addMember([ctx.rhea], {
          chatId: opened.chat.chatId,
          principal: { _tag: "person", personId: arjunId },
        });
        assert.lengthOf(yield* changes, before + 2);
      }),
    ),
);

it.effect(
  "in a task's chat an owner in it stops agents; with none in it, the holder; nobody outside it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const stop = yield* AvalonStop;
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: stall float",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "stop-task-1",
        });
        yield* OwnerWork.update([ctx.rhea], {
          orgId: ctx.orgId,
          key: task.key,
          rev: task.rev,
          alsoOn: [{ _tag: "person", personId: arjunId }],
        });
        const opened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: task.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;
        const may = (who: PersonIdentity) =>
          ctx.groups.members([who], { chatId }).pipe(Effect.map((read) => read.canStopAgents));
        const refusedBy = (who: PersonIdentity) =>
          stop.stopAll([who], { chatId }).pipe(
            Effect.flip,
            Effect.map((error) => (error as { readonly reason?: string }).reason),
          );
        assert.isTrue(yield* may(ctx.rhea));
        assert.isTrue(yield* may(ctx.zoya));
        assert.isTrue(yield* may(ctx.arjun));
        assert.deepStrictEqual(yield* stop.stopAll([ctx.zoya], { chatId }), {
          interrupted: 0,
          cancelled: 0,
        });
        assert.deepStrictEqual(yield* stop.stopAll([ctx.arjun], { chatId }), {
          interrupted: 0,
          cancelled: 0,
        });
        // Meera, a co-owner who isn't in it, is told nothing about it.
        assert.strictEqual(yield* refusedBy(ctx.meera), "not_found");

        // After Rhea leaves, active members Zoya and Arjun can still stop; Rhea cannot.
        yield* ctx.sql`UPDATE avalon_chat_members SET left_at = ${ISO}
          WHERE chat_id = ${chatId} AND person_id = ${ctx.rhea.personId}`;
        assert.isTrue(yield* may(ctx.zoya));
        assert.isTrue(yield* may(ctx.arjun));
        assert.deepStrictEqual(yield* stop.stopAll([ctx.arjun], { chatId }), {
          interrupted: 0,
          cancelled: 0,
        });
        assert.strictEqual(yield* refusedBy(ctx.rhea), "not_found");
      }),
    ),
);

// Files follows main's floor: a file sent in a task chat's owner-only stretch is a message
// attachment, never an item in the task's folder, and the floor keeps it from a later teammate.
it.effect(
  "a file the owner sent in a task chat before it was shared stays out of a later teammate's history, its download and the task's Files folder",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        // Zoya's task: she sees it, and its folder in Files.
        const task = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: launch budget",
          owner: { _tag: "person", personId: zoyaId },
          clientRequestId: "floor-files",
        });
        const recordId = task.recordId;
        const chatId = AvalonChatId.make("tc_floor_files");
        yield* ctx.sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at,
            task_record_id) VALUES (${chatId}, ${ctx.orgId}, 'team_group',
            'Invented: launch budget', 0, ${ISO}, ${recordId})`;
        yield* ctx.sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at) VALUES ('m_floor_r', ${ctx.orgId}, ${chatId}, 'person',
            ${ctx.rhea.personId}, 'owner', ${ISO})`;
        // The owner-only stretch: the owner sends a file.
        const early = yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "Invented: the salary sheet",
          clientMessageId: "floor-early",
        });
        // Its stored bytes don't matter here, only whose the message is (as `AvalonGroups.test.ts`).
        yield* ctx.sql`PRAGMA foreign_keys = OFF`;
        yield* ctx.sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
          VALUES (${`${STORED_ID.attachmentDash}floor-sheet`}, ${ctx.orgId}, ${chatId}, ${early.messageId})`;
        yield* ctx.sql`PRAGMA foreign_keys = ON`;
        // Shared from here on; Zoya, whose task it is, joins at the floor.
        const [chat] = yield* ctx.sql<{ seq: number }>`SELECT last_seq AS seq FROM avalon_chats
          WHERE chat_id = ${chatId}`;
        const floor = chat!.seq + 1;
        yield* ctx.sql`UPDATE avalon_chats SET shared_at = ${NOW}, shared_from_seq = ${floor}
          WHERE chat_id = ${chatId}`;
        yield* ctx.sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at, joined_seq) VALUES ('m_floor_z', ${ctx.orgId}, ${chatId},
            'person', ${zoyaId}, 'member', ${ISO}, ${floor})`;
        yield* ctx.chats.send(ctx.rhea, {
          chatId,
          body: "Invented: over to you",
          clientMessageId: "floor-late",
        });
        const bodies = (who: PersonIdentity) =>
          ctx.chats
            .history(who, { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 20 })
            .pipe(Effect.map((read) => read.messages.map((m) => m.body)));
        assert.deepStrictEqual(yield* bodies(ctx.zoya), ["Invented: over to you"]);
        assert.deepStrictEqual(yield* bodies(ctx.rhea), [
          "Invented: the salary sheet",
          "Invented: over to you",
        ]);
        // The file: the owner fetches it; Zoya, past the floor, does not.
        assert.isTrue(
          yield* ctx.chats.attachmentReadable([ctx.rhea], `${STORED_ID.attachmentDash}floor-sheet`),
        );
        assert.isFalse(
          yield* ctx.chats.attachmentReadable([ctx.zoya], `${STORED_ID.attachmentDash}floor-sheet`),
        );
        // Zoya sees her task's folder in Files, and nothing of that file in it or anywhere.
        const files = yield* AvalonFiles;
        const folder = yield* files.folderFor(ctx.orgId, `task:${recordId}`);
        for (const who of [ctx.zoya, ctx.rhea]) {
          const actor = { _tag: "person" as const, personId: who.personId, ownTap: true };
          const listed = yield* files.list(ctx.orgId, actor, { folderId: folder });
          assert.deepStrictEqual(
            listed.items,
            [],
            `${who.personId}: the folder holds no chat file`,
          );
          const found = yield* files.search(ctx.orgId, actor, "salary", 50);
          assert.deepStrictEqual(found.hits, [], `${who.personId}: no Files item for it`);
        }
      }),
    ),
);

it.effect("task chats share full history with task people from the task chat floor", () =>
  run((ctx) =>
    Effect.gen(function* () {
      // 1. Shared task chat: adding Arjun via groups.addMember (no showEarlier) or reassigning
      //    must still show earlier shared task messages in chat history and previews.
      const sharedTask = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: shared task history",
        owner: { _tag: "person", personId: zoyaId },
        clientRequestId: "j2-shared-1",
      });
      const sharedOpened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: sharedTask.key });
      if (sharedOpened._tag !== "chat") return assert.fail("expected chat");
      yield* ctx.chats.send(ctx.zoya, {
        chatId: sharedOpened.chat.chatId,
        body: "Invented: shared kickoff context",
        clientMessageId: "j2-shared-msg-1",
      });
      yield* ctx.groups.addMember([ctx.rhea], {
        chatId: sharedOpened.chat.chatId,
        principal: { _tag: "person", personId: arjunId },
      });
      const arjunHist = yield* ctx.chats.history([ctx.arjun], {
        chatId: sharedOpened.chat.chatId,
        beforeSeq: Number.MAX_SAFE_INTEGER,
        limit: 20,
      });
      assert.deepStrictEqual(
        arjunHist.messages.map((m) => m.body),
        ["Invented: shared kickoff context"],
      );
      const arjunDetail = yield* OwnerWork.get([ctx.arjun], {
        orgId: ctx.orgId,
        key: sharedTask.key,
      });
      assert.strictEqual(
        arjunDetail.discussion?.lastMessage?.body,
        "Invented: shared kickoff context",
      );

      // 2. A task chat whose start was written for owner level alone (K279 raises its
      //    `shared_from_seq` past it): teammates given the task read from that floor on.
      const ownerTask = yield* OwnerWork.create([ctx.rhea], {
        orgId: ctx.orgId,
        title: "Invented: owner-only then shared task",
        owner: { _tag: "person", personId: meeraId },
        clientRequestId: "j2-owner-1",
      });
      const ownerOpened = yield* discuss([ctx.rhea], { orgId: ctx.orgId, key: ownerTask.key });
      if (ownerOpened._tag !== "chat") return assert.fail("expected chat");
      yield* ctx.chats.send(ctx.rhea, {
        chatId: ownerOpened.chat.chatId,
        body: "Invented: owner-only margin note",
        clientMessageId: "j2-owner-msg-1",
      });
      yield* ctx.sql`UPDATE avalon_chats SET shared_from_seq = last_seq + 1
          WHERE org_id = ${ctx.orgId} AND chat_id = ${ownerOpened.chat.chatId}`;
      const updatedOwnerTask = yield* OwnerWork.assign([ctx.rhea], {
        orgId: ctx.orgId,
        key: ownerTask.key,
        rev: ownerTask.rev,
        to: { _tag: "person", personId: zoyaId },
      });
      const zoyaHist = yield* ctx.chats.history([ctx.zoya], {
        chatId: ownerOpened.chat.chatId,
        beforeSeq: Number.MAX_SAFE_INTEGER,
        limit: 20,
      });
      assert.deepStrictEqual(
        zoyaHist.messages.map((m) => m.body),
        [],
        "the owner-only stretch stays hidden from a teammate given the task",
      );
      const zoyaDetail = yield* OwnerWork.get([ctx.zoya], {
        orgId: ctx.orgId,
        key: ownerTask.key,
      });
      assert.isNull(zoyaDetail.discussion?.lastMessage ?? null);

      // Later messages are visible to another teammate given the task (Arjun); the owner-only
      // stretch stays hidden, and owner level still reads it all.
      yield* ctx.chats.send(ctx.zoya, {
        chatId: ownerOpened.chat.chatId,
        body: "Invented: shared work update",
        clientMessageId: "j2-shared-after-1",
      });
      yield* OwnerWork.update([ctx.rhea], {
        orgId: ctx.orgId,
        key: ownerTask.key,
        rev: updatedOwnerTask.rev,
        alsoOn: [{ _tag: "person", personId: arjunId }],
      });
      const arjunOwnerTaskHist = yield* ctx.chats.history([ctx.arjun], {
        chatId: ownerOpened.chat.chatId,
        beforeSeq: Number.MAX_SAFE_INTEGER,
        limit: 20,
      });
      assert.deepStrictEqual(
        arjunOwnerTaskHist.messages.map((m) => m.body),
        ["Invented: shared work update"],
      );
      const meeraHist = yield* ctx.chats.history([ctx.meera], {
        chatId: ownerOpened.chat.chatId,
        beforeSeq: Number.MAX_SAFE_INTEGER,
        limit: 20,
      });
      assert.deepStrictEqual(
        meeraHist.messages.map((m) => m.body),
        ["Invented: owner-only margin note", "Invented: shared work update"],
      );
    }),
  ),
);

// Review of the agent's file sends: a task's chat is read by everyone on the task, opened or
// not, so a file the agent sends there must already open for each of them, not only for whoever
// has opened Discuss so far.
it.effect(
  "an agent's file in a task's chat goes only if everyone who can open that chat later opens it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const project = yield* OwnerClients.createProject([ctx.rhea], {
          orgId: ctx.orgId,
          name: "Invented Clinic launch",
          clientRequestId: "send-file-proj",
        });
        yield* OwnerClients.projectPeople([ctx.rhea], {
          orgId: ctx.orgId,
          key: project.key,
          add: [
            { _tag: "person", personId: zoyaId },
            { _tag: "person", personId: arjunId },
          ],
        });
        const shared = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: booking page copy",
          owner: { _tag: "person", personId: arjunId },
          project: project.key,
          clientRequestId: "send-file-shared",
        });
        // Arjun's alone: Zoya can't see this task, so she opens nothing in its folder.
        const his = yield* OwnerWork.create([ctx.rhea], {
          orgId: ctx.orgId,
          title: "Invented: Arjun's pay review",
          owner: { _tag: "person", personId: arjunId },
          clientRequestId: "send-file-his",
        });
        const files = yield* AvalonFiles;
        const save = (task: string, name: string, text: string) =>
          Effect.gen(function* () {
            const parentId = yield* files.folderFor(ctx.orgId, `task:${task}`);
            return yield* files.saveForAgent(
              ctx.orgId,
              Effect.succeed({
                _tag: "agent" as const,
                agentId: chief,
                people: [ctx.rhea.personId],
                forPerson: ctx.rhea.personId,
                wakeupId: "send-file-save",
              }),
              { parentId, name },
              name,
              () => Effect.succeed(new TextEncoder().encode(text)),
            );
          });
        const brief = yield* save(shared.recordId, "Copy brief.txt", "Warmer, shorter lines.");
        const pay = yield* save(his.recordId, "Pay review.txt", "Invented figures.");

        // Only Arjun has opened Discuss; he asks the agent there.
        const opened = yield* discuss([ctx.arjun], { orgId: ctx.orgId, key: shared.key });
        if (opened._tag !== "chat") return assert.fail("expected chat");
        const chatId = opened.chat.chatId;
        assert.isUndefined(
          (yield* ctx.repo.listMembers(opened.chat)).find(
            (m) => m.principal._tag === "person" && m.principal.personId === zoyaId,
          ),
          "Zoya hasn't opened it",
        );
        const asked = yield* ctx.chats.send(ctx.arjun, {
          chatId,
          body: "Send the files here, please.",
          clientMessageId: "send-file-ask",
        });
        const wakeupId = AvalonWakeupId.make("send-file-wake");
        yield* ctx.sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
          VALUES (${wakeupId}, ${ctx.orgId}, ${chief}, ${ctx.chiefAgent.threadId}, 'test', ${NOW}, 'running', '["ev-send-file"]', 'shared')`;
        yield* ctx.sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES ('ev-send-file', ${ctx.orgId}, ${chief}, 'chat.message', 'P1',
            ${JSON.stringify({ chatId, messageId: asked.messageId })},
            ${NOW}, ${NOW}, 'claimed', ${wakeupId})`;
        const turn = { orgId: ctx.orgId, agentId: chief, wakeupId };
        const everyone = yield* chatPeople(ctx.orgId, chatId);
        assert.includeMembers(
          [...everyone],
          [arjunId, zoyaId, ctx.rhea.personId, meeraId],
          "everyone who can open the chat later",
        );
        const send = (id: string, n: number) =>
          sendFiles(
            turn,
            [id],
            everyone,
            (attachments) =>
              ctx.chats.notice({
                orgId: ctx.orgId,
                chatId,
                audience: "chat",
                messageId: AvalonMessageId.make(`send-file-${n}`),
                body: "Here it is.",
                attachments,
              }),
            (posted) => Effect.succeed(posted.message.attachments ?? []),
          );

        const refused = yield* Effect.flip(send(pay.id, 1));
        assert.strictEqual(
          refused.message,
          `Avalon Flow couldn't find ${pay.id} in Files. Nothing was sent.`,
        );
        const sent = yield* send(brief.id, 2);
        assert.deepStrictEqual(sent.names, ["Copy brief.txt"]);
        const [copy] = sent.kept;

        // Zoya opens Discuss later, reads the agent's message and opens its file.
        yield* discuss([ctx.zoya], { orgId: ctx.orgId, key: shared.key });
        const read = yield* ctx.chats.history(ctx.zoya, {
          chatId,
          beforeSeq: Number.MAX_SAFE_INTEGER,
          limit: 20,
        });
        assert.isTrue(read.messages.some((m) => m.attachments?.[0]?.id === copy));
        assert.deepStrictEqual(
          read.messages.filter((m) => m.body === "Here it is.").map((m) => m.messageId),
          ["send-file-2"],
          "the refused send posted nothing",
        );
        assert.isTrue(yield* ctx.chats.attachmentReadable([ctx.zoya], copy!));
      }),
    ),
);
