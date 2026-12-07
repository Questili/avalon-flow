import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  KinAgentId,
  KinPersonId,
  KinRecordKey,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { McpSchema, McpServer } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as McpSessions from "../../mcp/McpSessionRegistry.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { KinChatService } from "../chat/KinChatService.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import * as Kin from "../layer.ts";
import type { Services } from "../KinServer.ts";
import { kinSecretsTest } from "../lead/layer.testkit.ts";
import * as OwnerWork from "../work/ownerWork.ts";
import { discuss } from "../work/taskDiscuss.ts";
import { KinChatToolkit, handlers } from "./KinChatToolkit.ts";
import * as KinMcp from "./layer.ts";

// The company agent's own tool entry: the identity comes from the MCP caller, as in production.
const threadId = ThreadId.make("lead-thread");
const agentId = KinAgentId.make("lead");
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
  McpHttpServer.toolkitRegistration(KinChatToolkit, handlers).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  ),
  KinMcp.registry(fakeRegistry),
).pipe(
  Layer.provideMerge(
    Kin.layer.pipe(
      Layer.provide(kinSecretsTest),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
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
const zoyaId = KinPersonId.make("zoya");
const arjunId = KinPersonId.make("arjun");

const seed = Effect.gen(function* () {
  const services = Option.getOrThrow((yield* Kin.KinServer).services);
  const identity = Context.get(services, KinIdentity);
  const chats = Context.get(services, KinChatService);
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
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agentId}, ${orgId}, 'Chief', 'lead', ${rhea.personId}, ${ISO})`;
  yield* identity.registerAgentThread({ orgId, agentId, threadId });
  const ownerChat = yield* chats.createDirect(rhea, { orgId, agentId });
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Chief', 'L1', 0, '{}', '[]', ${ownerChat.chatId})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
    VALUES (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
           (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1)`;
  const zoya: PersonIdentity = { _tag: "person", orgId, personId: zoyaId };
  const work = <A, E, R extends Services>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideContext(services));
  const task = (
    title: string,
    holder: KinPersonId,
    also: ReadonlyArray<KinPersonId> = [],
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
  const makePrivate = (made: { key: KinRecordKey; rev: number }) =>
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
  const taskChats = (key: KinRecordKey) =>
    sql<{ chatId: string; agentIn: number }>`SELECT c.chat_id AS "chatId",
        (SELECT COUNT(*) FROM kin_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'agent' AND m.agent_id = ${agentId} AND m.left_at IS NULL) AS "agentIn"
      FROM kin_chats c JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.task_record_id
      WHERE c.org_id = ${orgId} AND r.key = ${key}`;
  return { orgId, rhea, zoya, sql, chats, work, task, makePrivate, zoyaTurn, taskChats };
});

it.effect(
  "R3-1: on a turn a member started, the company agent's task tools find a private task as missing, and open, join and announce nothing",
  () =>
    Effect.gen(function* () {
      const ctx = yield* seed;
      const hidden = yield* ctx.makePrivate(yield* ctx.task("Invented: bonus plan", arjunId));
      const solo = yield* ctx.task("Invented: Zoya's own errand", zoyaId);
      // Zoya alone on it, as when she asked for it herself.
      yield* ctx.sql`UPDATE kin_records SET asked_by_person_id = ${zoyaId}, created_by_id = ${zoyaId},
          assigned_by_person_id = NULL WHERE org_id = ${ctx.orgId} AND key = ${solo.key}`;
      const shared = yield* ctx.task("Invented: vendor list", zoyaId, [arjunId]);
      yield* ctx.zoyaTurn;

      const missingKey = "W-9999";
      const shapeOf = (key: string, result: McpSchema.CallToolResult) =>
        String(JSON.stringify(answer(result) ?? result)).replaceAll(key, "<key>");
      const missing = {
        read: shapeOf(missingKey, yield* call("kin_chat_read", { task: missingKey })),
        post: shapeOf(
          missingKey,
          yield* call("kin_chat_post", {
            task: missingKey,
            body: "Invented: noted.",
            intent: "evidence",
          }),
        ),
      };
      assert.deepStrictEqual(JSON.parse(missing.read.replaceAll("<key>", missingKey)), {
        _tag: "KinChatError",
        reason: "not_found",
        message: `No entry ${missingKey} in Work.`,
      });
      for (const [name, key] of [
        ["hidden", hidden.key],
        ["one-person", solo.key],
      ] as const) {
        assert.strictEqual(
          shapeOf(key, yield* call("kin_chat_read", { task: key })),
          missing.read,
          `${name} read`,
        );
        assert.strictEqual(
          shapeOf(
            key,
            yield* call("kin_chat_post", {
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
      const control = yield* call("kin_chat_read", { task: shared.key });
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
      yield* ctx.sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('r2-2-chief', ${ctx.orgId}, ${opened.chat.chatId}, 'agent', ${agentId}, 'member', ${ISO})`;
      yield* ctx.chats.send(ctx.rhea, {
        chatId: opened.chat.chatId,
        body: "Invented: the raise is 14%",
        clientMessageId: "r2-2-msg",
      });
      yield* ctx.zoyaTurn;
      const byTask = answer(yield* call("kin_chat_read", { task: hidden.key }));
      assert.deepStrictEqual(byTask, {
        _tag: "KinChatError",
        reason: "not_found",
        message: `No entry ${hidden.key} in Work.`,
      });
      const byChat = yield* call("kin_chat_read", { chatId: opened.chat.chatId });
      assert.isTrue(byChat.isError === true);
      assert.notInclude(JSON.stringify(byChat), "14%");
      const posted = answer(
        yield* call("kin_chat_post", {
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
      yield* ctx.sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('own-turn-chief', ${ctx.orgId}, ${opened.chat.chatId}, 'agent', ${agentId}, 'member', ${ISO})`;
      const [ownerChat] = yield* ctx.sql<{ chatId: string }>`SELECT chat_id AS "chatId"
        FROM kin_chats WHERE org_id = ${ctx.orgId} AND kind = 'direct' ORDER BY created_at LIMIT 1`;
      const asked = yield* ctx.chats.send(ctx.rhea, {
        chatId: ownerChat!.chatId as never,
        body: "Invented: what did we say about the board pack?",
        clientMessageId: "own-turn-ask",
      });
      yield* startAgentWakeup({ orgId: ctx.orgId, agentId, threadId, message: asked });
      const read = yield* call("kin_chat_read", { task: hidden.key });
      assert.isUndefined(answer(read));
      assert.include(JSON.stringify(read), "pack goes out Friday");
    }).pipe(Effect.provide(layer)),
);
