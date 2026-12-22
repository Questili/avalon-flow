import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  AvalonAgentId,
  AvalonPersonId,
  AvalonRecordKey,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { McpSchema, McpServer } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as McpSessions from "../../mcp/McpSessionRegistry.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import type { Services } from "../AvalonServer.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import * as OwnerWork from "../work/ownerWork.ts";
import { discuss } from "../work/taskDiscuss.ts";
import { PRIVATE_UNOPENED, SHARED_ELSEWHERE, TASK_CHAT_OUTSIDER } from "../lead/Audience.ts";
import { AvalonChatToolkit, handlers } from "./AvalonChatToolkit.ts";
import * as AvalonMcp from "./layer.ts";

// The company agent's own tool entry: the identity comes from the MCP caller, as in production.
const threadId = ThreadId.make("lead-thread");
const agentId = AvalonAgentId.make("lead");
const thread = {
  threadId,
  providerSessionId: "session",
  providerInstanceId: ProviderInstanceId.make("provider"),
};
const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "session",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread,
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const fakeRegistry = Layer.sync(McpSessions.McpSessionRegistry, () =>
  McpSessions.McpSessionRegistry.of({
    issue: () => Effect.die("unused"),
    resolve: () => Effect.undefined,
    touch: () => Effect.void,
    revokeProviderSession: () => Effect.void,
    revokeThread: () => Effect.void,
    revokeAll: Effect.void,
  }),
);
const layer = Layer.merge(
  McpHttpServer.toolkitRegistration(AvalonChatToolkit, handlers).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  ),
  AvalonMcp.registry(fakeRegistry),
).pipe(
  Layer.provideMerge(
    Avalon.layer.pipe(
      Layer.provide(avalonSecretsTest),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      Layer.provideMerge(environment),
    ),
  ),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) =>
        Effect.succeed({ ...liveThreadShell(id), providerInstanceId: thread.providerInstanceId }),
    }),
  ),
);
const call = (name: string, args: Record<string, unknown>) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    return yield* server
      .callTool({ name, arguments: args })
      .pipe(
        Effect.provideService(McpInvocationContext, scope),
        Effect.provideService(McpSchema.McpServerClient, client),
      );
  });
/** The error a tool call answered with, as the agent reads it; `undefined` when it succeeded. */
const answer = (result: McpSchema.CallToolResult) => {
  const text = result.content.find((item) => item.type === "text")?.text;
  return result.isError === true ? (JSON.parse(text ?? "null") as unknown) : undefined;
};
const ISO = "2026-11-18T12:00:00.000Z";
const zoyaId = AvalonPersonId.make("zoya");
const arjunId = AvalonPersonId.make("arjun");
const meeraId = AvalonPersonId.make("meera");
const priyaId = AvalonPersonId.make("priya");

const seed = Effect.gen(function* () {
  const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
  const identity = Context.get(services, AvalonIdentity);
  const chats = Context.get(services, AvalonChatService);
  yield* pairSession(AuthSessionId.make("owner"));
  const [rhea] = yield* identity.resolve({
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  });
  assert.isDefined(rhea);
  const { orgId } = rhea;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agentId}, ${orgId}, 'Chief', 'lead', ${rhea.personId}, ${ISO})`;
  yield* identity.registerAgentThread({ orgId, agentId, threadId });
  const ownerChat = yield* chats.createDirect(rhea, { orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Chief', 'L1', 0, '{}', '[]', ${ownerChat.chatId})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
    VALUES (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
           (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1),
           (${meeraId}, ${orgId}, 'meera', 'Meera', ${ISO}, 'co_owner', 1),
           (${priyaId}, ${orgId}, 'priya', 'Priya', ${ISO}, 'co_owner', 1)`;
  const zoya: PersonIdentity = { _tag: "person", orgId, personId: zoyaId };
  const work = <A, E, R extends Services>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideContext(services));
  const task = (
    title: string,
    holder: AvalonPersonId,
    also: ReadonlyArray<AvalonPersonId> = [],
    by: PersonIdentity = rhea,
  ) =>
    work(
      Effect.gen(function* () {
        const made = yield* OwnerWork.create([by], {
          orgId,
          title,
          owner: { _tag: "person", personId: holder },
          clientRequestId: title,
        });
        if (also.length === 0) return made;
        return yield* OwnerWork.update([rhea], {
          orgId,
          key: made.key,
          rev: made.rev,
          alsoOn: also.map((personId) => ({ _tag: "person" as const, personId })),
        });
      }),
    );
  const makePrivate = (made: { key: AvalonRecordKey; rev: number }) =>
    work(OwnerWork.update([rhea], { orgId, key: made.key, rev: made.rev, sensitive: true }));
  /** A turn Zoya starts, in her own chat with the company agent. */
  const zoyaTurn = Effect.gen(function* () {
    const direct = yield* chats.createDirect(zoya, { orgId, agentId });
    const asked = yield* chats.send(zoya, {
      chatId: direct.chatId,
      body: "Invented: what is on my plate?",
      clientMessageId: "zoya-asks",
    });
    yield* startAgentWakeup({ orgId, agentId, threadId, message: asked });
  });
  const taskChats = (key: AvalonRecordKey) =>
    sql<{ chatId: string; agentIn: number }>`SELECT c.chat_id AS "chatId",
        (SELECT COUNT(*) FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'agent' AND m.agent_id = ${agentId} AND m.left_at IS NULL) AS "agentIn"
      FROM avalon_chats c JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.task_record_id
      WHERE c.org_id = ${orgId} AND r.key = ${key}`;
  /** A turn the owner starts, in her own chat with the company agent: owner-only. */
  const ownerTurn = Effect.gen(function* () {
    const asked = yield* chats.send(rhea, {
      chatId: ownerChat.chatId,
      body: "Invented: tell the team.",
      clientMessageId: "rhea-asks",
    });
    yield* startAgentWakeup({ orgId, agentId, threadId, message: asked });
  });
  /** A turn Meera (a co-owner) starts, in her own chat with the company agent. */
  const meeraTurn = Effect.gen(function* () {
    const meera: PersonIdentity = { _tag: "person", orgId, personId: meeraId };
    const direct = yield* chats.createDirect(meera, { orgId, agentId });
    const asked = yield* chats.send(meera, {
      chatId: direct.chatId,
      body: "Invented: post the update.",
      clientMessageId: "meera-asks",
    });
    yield* startAgentWakeup({ orgId, agentId, threadId, message: asked });
  });
  /** Every hub event from now on, read up to a marker the owner posts in her own chat. */
  let markers = 0;
  const watch = Effect.gen(function* () {
    const hub = Context.get(services, AvalonChatHub);
    const events = yield* Stream.toQueue(yield* hub.subscribeAll, { capacity: "unbounded" });
    return Effect.gen(function* () {
      const marker = yield* chats.send(rhea, {
        chatId: ownerChat.chatId,
        body: "Invented: marker.",
        clientMessageId: `marker-${++markers}`,
      });
      const seen: Array<AvalonChatHubEvent> = [];
      for (let read = 0; read < 100; read++) {
        const event = yield* Queue.take(events);
        if (event.type === "message.posted" && event.message.messageId === marker.messageId)
          return seen;
        seen.push(event);
      }
      return yield* Effect.die("the marker never arrived");
    });
  });
  const messageCount = sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
    WHERE org_id = ${orgId}`.pipe(Effect.map(([row]) => row?.n ?? 0));
  return {
    orgId,
    rhea,
    zoya,
    sql,
    chats,
    work,
    task,
    makePrivate,
    zoyaTurn,
    ownerTurn,
    meeraTurn,
    watch,
    messageCount,
    taskChats,
  };
});

it.effect(
  "R3-1: on a turn a member started, the company agent's task tools find a private task as missing, and open, join and announce nothing",
  () =>
    Effect.gen(function* () {
      const ctx = yield* seed;
      const hidden = yield* ctx.makePrivate(yield* ctx.task("Invented: bonus plan", arjunId));
      const solo = yield* ctx.task("Invented: Zoya's own errand", zoyaId);
      // Zoya alone on it, as when she asked for it herself.
      yield* ctx.sql`UPDATE avalon_records SET asked_by_person_id = ${zoyaId}, created_by_id = ${zoyaId},
          assigned_by_person_id = NULL WHERE org_id = ${ctx.orgId} AND key = ${solo.key}`;
      const shared = yield* ctx.task("Invented: vendor list", zoyaId, [arjunId]);
      yield* ctx.zoyaTurn;

      const missingKey = "W-9999";
      const shapeOf = (key: string, result: McpSchema.CallToolResult) =>
        String(JSON.stringify(answer(result) ?? result)).replaceAll(key, "<key>");
      const missing = {
        read: shapeOf(missingKey, yield* call("avalon_chat_read", { task: missingKey })),
        post: shapeOf(
          missingKey,
          yield* call("avalon_chat_post", {
            task: missingKey,
            body: "Invented: noted.",
            intent: "evidence",
          }),
        ),
      };
      assert.deepStrictEqual(JSON.parse(missing.read.replaceAll("<key>", missingKey)), {
        _tag: "AvalonChatError",
        reason: "not_found",
        message: `No entry ${missingKey} in Work.`,
      });
      for (const [name, key] of [
        ["hidden", hidden.key],
        ["one-person", solo.key],
      ] as const) {
        assert.strictEqual(
          shapeOf(key, yield* call("avalon_chat_read", { task: key })),
          missing.read,
          `${name} read`,
        );
        assert.strictEqual(
          shapeOf(
            key,
            yield* call("avalon_chat_post", {
              task: key,
              body: "Invented: noted.",
              intent: "evidence",
            }),
          ),
          missing.post,
          `${name} post`,
        );
      }
      // Nothing was made, joined or announced for the private task.
      assert.deepStrictEqual(yield* ctx.taskChats(hidden.key), []);
      // Control: a task Zoya sees, not yet discussed, reads as an empty chat.
      const control = yield* call("avalon_chat_read", { task: shared.key });
      assert.isUndefined(answer(control));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "R2-2 (through the tool entry): the company agent, already in a private task's chat, can't reach it on a turn a member started",
  () =>
    Effect.gen(function* () {
      const ctx = yield* seed;
      const hidden = yield* ctx.makePrivate(yield* ctx.task("Invented: salary review", arjunId));
      const opened = yield* ctx.work(discuss([ctx.rhea], { orgId: ctx.orgId, key: hidden.key }));
      if (opened._tag !== "chat") return assert.fail("expected the task's chat");
      yield* ctx.sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('r2-2-chief', ${ctx.orgId}, ${opened.chat.chatId}, 'agent', ${agentId}, 'member', ${ISO})`;
      yield* ctx.chats.send(ctx.rhea, {
        chatId: opened.chat.chatId,
        body: "Invented: the raise is 14%",
        clientMessageId: "r2-2-msg",
      });
      yield* ctx.zoyaTurn;
      const byTask = answer(yield* call("avalon_chat_read", { task: hidden.key }));
      assert.deepStrictEqual(byTask, {
        _tag: "AvalonChatError",
        reason: "not_found",
        message: `No entry ${hidden.key} in Work.`,
      });
      const byChat = yield* call("avalon_chat_read", { chatId: opened.chat.chatId });
      assert.isTrue(byChat.isError === true);
      assert.notInclude(JSON.stringify(byChat), "14%");
      const posted = answer(
        yield* call("avalon_chat_post", {
          task: hidden.key,
          body: "Invented: noted.",
          intent: "evidence",
        }),
      );
      assert.deepStrictEqual(posted, byTask);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "control: on the owner's own turn the company agent reads a private task's chat by task",
  () =>
    Effect.gen(function* () {
      const ctx = yield* seed;
      const hidden = yield* ctx.makePrivate(yield* ctx.task("Invented: board pack", arjunId));
      const opened = yield* ctx.work(discuss([ctx.rhea], { orgId: ctx.orgId, key: hidden.key }));
      if (opened._tag !== "chat") return assert.fail("expected the task's chat");
      yield* ctx.chats.send(ctx.rhea, {
        chatId: opened.chat.chatId,
        body: "Invented: pack goes out Friday",
        clientMessageId: "own-turn-msg",
      });
      yield* ctx.sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('own-turn-chief', ${ctx.orgId}, ${opened.chat.chatId}, 'agent', ${agentId}, 'member', ${ISO})`;
      const [ownerChat] = yield* ctx.sql<{ chatId: string }>`SELECT chat_id AS "chatId"
        FROM avalon_chats WHERE org_id = ${ctx.orgId} AND kind = 'direct' ORDER BY created_at LIMIT 1`;
      const asked = yield* ctx.chats.send(ctx.rhea, {
        chatId: ownerChat!.chatId as never,
        body: "Invented: what did we say about the board pack?",
        clientMessageId: "own-turn-ask",
      });
      yield* startAgentWakeup({ orgId: ctx.orgId, agentId, threadId, message: asked });
      const read = yield* call("avalon_chat_read", { task: hidden.key });
      assert.isUndefined(answer(read));
      assert.include(JSON.stringify(read), "pack goes out Friday");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "P4-2: a refused task post opens, joins, announces and sends nothing, on a shared turn and on an owner-only one",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const ctx = yield* seed;
        const post = (key: AvalonRecordKey) =>
          call("avalon_chat_post", { task: key, body: "Invented: noted.", intent: "evidence" });
        const leftNothing = Effect.fn("leftNothing")(function* (
          key: AvalonRecordKey,
          before: number,
          events: ReadonlyArray<AvalonChatHubEvent>,
        ) {
          assert.deepStrictEqual(yield* ctx.taskChats(key), []);
          const [members] = yield* ctx.sql<{ n: number }>`SELECT COUNT(*) AS n
            FROM avalon_chat_members WHERE org_id = ${ctx.orgId} AND chat_id LIKE 'task-chat-%'`;
          assert.strictEqual(members?.n, 0);
          assert.deepStrictEqual(
            events.map((event) => event.type),
            [],
          );
          // Only the marker: no alert, so no unread and no push for anyone.
          assert.strictEqual(yield* ctx.messageCount, before + 1);
        });

        // A: Zoya's shared turn, a task she and Arjun see, never discussed.
        const shared = yield* ctx.task("Invented: vendor list", zoyaId, [arjunId]);
        yield* ctx.zoyaTurn;
        let before = yield* ctx.messageCount;
        let drained = yield* ctx.watch;
        assert.deepStrictEqual(answer(yield* post(shared.key)), {
          _tag: "AvalonChatError",
          reason: "not_allowed",
          message: SHARED_ELSEWHERE,
        });
        yield* leftNothing(shared.key, before, yield* drained);

        // B: the owner's own turn, a task she and Arjun see, never discussed.
        const team = yield* ctx.task("Invented: stock count", arjunId);
        yield* ctx.ownerTurn;
        before = yield* ctx.messageCount;
        drained = yield* ctx.watch;
        assert.deepStrictEqual(answer(yield* post(team.key)), {
          _tag: "AvalonChatError",
          reason: "not_allowed",
          message: PRIVATE_UNOPENED,
        });
        yield* leftNothing(team.key, before, yield* drained);

        // C: task chats stay always shared, even when only owner-level people are on the task,
        // so an owner-only DM turn refuses and leaves no chat behind.
        const owners = yield* ctx.task("Invented: board seats", meeraId);
        before = yield* ctx.messageCount;
        drained = yield* ctx.watch;
        assert.deepStrictEqual(answer(yield* post(owners.key)), {
          _tag: "AvalonChatError",
          reason: "not_allowed",
          message: PRIVATE_UNOPENED,
        });
        yield* leftNothing(owners.key, before, yield* drained);

        // Control: a shared turn running in the task's own chat posts there.
        const opened = yield* ctx.work(discuss([ctx.rhea], { orgId: ctx.orgId, key: owners.key }));
        if (opened._tag !== "chat") return assert.fail("expected the task's chat");
        const asked = yield* ctx.chats.send(ctx.rhea, {
          chatId: opened.chat.chatId,
          body: "Invented: post the note here.",
          clientMessageId: "owners-task-ask",
        });
        yield* startAgentWakeup({ orgId: ctx.orgId, agentId, threadId, message: asked });
        drained = yield* ctx.watch;
        assert.isUndefined(answer(yield* post(owners.key)));
        assert.deepStrictEqual(yield* ctx.taskChats(owners.key), [
          { chatId: opened.chat.chatId, agentIn: 1 },
        ]);
        assert.includeMembers(
          (yield* drained).map((event) => event.type),
          ["member.updated", "message.posted"],
        );
      }),
    ).pipe(Effect.provide(layer)),
);

it.effect("a shared assignment can open and post only to the task that woke the agent", () =>
  Effect.gen(function* () {
    const ctx = yield* seed;
    const task = yield* ctx.task("Invented: route plan", zoyaId, [arjunId]);
    const other = yield* ctx.task("Invented: budget", zoyaId, [arjunId]);
    const { chatId } = yield* ctx.chats.createDirect(ctx.zoya, { orgId: ctx.orgId, agentId });
    yield* startAgentWakeup({
      orgId: ctx.orgId,
      agentId,
      threadId,
      event: (base) => ({
        ...base,
        _tag: "record.changed",
        reason: "assigned",
        seq: 1,
        provenance: { _tag: "system" },
        chatId,
        origin: { agentId, chatId, personId: zoyaId },
        recordId: task.recordId,
        key: task.key,
      }),
    });
    const post = (key: AvalonRecordKey) =>
      call("avalon_chat_post", {
        task: key,
        body: "Invented: the route is ready.",
        intent: "evidence",
      });
    assert.include(answer(yield* post(other.key)), { reason: "not_allowed" });
    assert.deepStrictEqual(yield* ctx.taskChats(other.key), []);
    assert.isUndefined(answer(yield* post(task.key)));
    const [opened] = yield* ctx.taskChats(task.key);
    assert.strictEqual(opened?.agentIn, 1);
    const sent = yield* ctx.sql`SELECT body FROM avalon_messages WHERE org_id = ${ctx.orgId}
      AND chat_id = ${opened!.chatId} AND author_agent_id = ${agentId}`;
    assert.deepStrictEqual(sent, [{ body: "Invented: the route is ready." }]);
  }).pipe(Effect.provide(layer)),
);

it.effect("P4-3: a co-owner's own turn posts into no task chat she isn't in, opened or not", () =>
  Effect.gen(function* () {
    const ctx = yield* seed;
    const post = (key: AvalonRecordKey) =>
      call("avalon_chat_post", { task: key, body: "Invented: noted.", intent: "evidence" });
    const discussed = yield* ctx.task("Invented: Priya's raise", priyaId);
    const opened = yield* ctx.work(discuss([ctx.rhea], { orgId: ctx.orgId, key: discussed.key }));
    if (opened._tag !== "chat") return assert.fail("expected the task's chat");
    const undiscussed = yield* ctx.task("Invented: Priya's car", priyaId);
    const hers = yield* ctx.task("Invented: Meera's board pack", meeraId);
    yield* ctx.meeraTurn;
    const refused = {
      _tag: "AvalonChatError",
      reason: "not_allowed",
      message: TASK_CHAT_OUTSIDER,
    };
    assert.deepStrictEqual(answer(yield* post(discussed.key)), refused);
    assert.deepStrictEqual(answer(yield* post(undiscussed.key)), refused);
    assert.deepStrictEqual(yield* ctx.taskChats(undiscussed.key), []);
    const [sent] = yield* ctx.sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
        WHERE org_id = ${ctx.orgId} AND chat_id = ${opened.chat.chatId} AND author_kind = 'agent'`;
    assert.strictEqual(sent?.n, 0);
    // Task chats stay always shared, so a private DM turn does not open or post into hers either.
    assert.deepStrictEqual(answer(yield* post(hers.key)), {
      _tag: "AvalonChatError",
      reason: "not_allowed",
      message: PRIVATE_UNOPENED,
    });
    assert.deepStrictEqual(yield* ctx.taskChats(hers.key), []);
  }).pipe(Effect.provide(layer)),
);
