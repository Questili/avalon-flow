import * as NodeURL from "node:url";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as TestClock from "effect/testing/TestClock";
import { FLOOR_GRANT_TTL_MS } from "../floor/FloorManager.ts";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AVALON_REACTION_EMOJI,
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as McpSessions from "../../mcp/McpSessionRegistry.ts";
import { AvalonAgentSessions } from "./AvalonAgentSessions.ts";
import * as AvalonMcp from "./layer.ts";
import { AvalonLeadToolkit } from "../lead/mcp/tools.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as ServerSettings from "../../serverSettings.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Avalon from "../layer.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import {
  AUDIENCE_MOVED,
  PRIVATE_DESTINATION,
  SHARED_ELSEWHERE,
  SHARED_OTHER_CHAT,
  SHARED_REFUSAL,
} from "../lead/Audience.ts";
import * as AvalonToolGate from "./AvalonToolGate.ts";
import { taskAdmitted } from "./AvalonToolGate.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import {
  ADDRESS_IN_TITLE,
  markOutside,
  outsideSource,
  outsideStamp,
  splitTypedText,
  stampNotice,
} from "../lead/OutsideContent.ts";
import { searchMessages } from "../chat/messageSearch.ts";
import {
  CHAT_SEARCH_NOTE,
  CHAT_SEARCH_PRIVATE,
  AvalonChatToolkit,
  handlers,
  agentServices,
} from "./AvalonChatToolkit.ts";
import * as AvalonChatToolkitModule from "./AvalonChatToolkit.ts";
import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";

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
const runtime = (config: Record<string, unknown>) =>
  Avalon.layer.pipe(
    Layer.provide(avalonSecretsTest),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
    Layer.provideMerge(environment),
  );
const registration = McpHttpServer.toolkitRegistration(AvalonChatToolkit, handlers).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
);
const fakeRegistry = Layer.sync(McpSessions.McpSessionRegistry, () => {
  const credentials = new Map<string, typeof scope & { thread: typeof thread }>();
  return McpSessions.McpSessionRegistry.of({
    issue: (request) =>
      Effect.sync(() => {
        const token = `test-${credentials.size}`;
        credentials.set(token, {
          ...scope,
          thread: { ...thread, ...request, providerSessionId: token },
        });
        return {
          config: {
            environmentId: scope.environmentId,
            threadId: request.threadId,
            providerSessionId: token,
            providerInstanceId: request.providerInstanceId,
            endpoint: "http://127.0.0.1:43123/mcp",
            authorizationHeader: `Bearer ${token}`,
            browserToolsAvailable: false,
          },
        };
      }),
    resolve: (token) => Effect.sync(() => credentials.get(token)),
    touch: () => Effect.void,
    revokeProviderSession: () => Effect.void,
    revokeThread: () => Effect.void,
    revokeAll: Effect.void,
  });
});
const liveThreads = Layer.mock(ThreadManagement.ThreadManagementService)({
  getThreadShell: (id) =>
    Effect.succeed({ ...liveThreadShell(id), providerInstanceId: thread.providerInstanceId }),
});
const layer = Layer.merge(registration, AvalonMcp.registry(fakeRegistry)).pipe(
  Layer.provideMerge(runtime({ AVALON_ENABLED: true })),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(liveThreads),
);
/** The same toolkit behind the Avalon endpoint's gate, which every tool call passes first. */
const gatedLayer = Layer.mergeAll(
  registration,
  AvalonToolGate.layer.pipe(Layer.provide(McpHttpServer.layerInProcessMcpServer)),
  AvalonMcp.registry(fakeRegistry),
).pipe(
  Layer.provideMerge(runtime({ AVALON_ENABLED: true })),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(liveThreads),
);
const visible = Effect.gen(function* () {
  const server = yield* McpServer.McpServer;
  return yield* Effect.sync(() =>
    server.tools
      .filter(
        ({ annotations }) =>
          Context.getOrUndefined(annotations, McpSchema.EnabledWhen)?.(client.initializePayload) ===
          true,
      )
      .map(({ tool }) => tool.name),
  );
});
const call = (name: string, args: Record<string, unknown>, caller = scope) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    return yield* server
      .callTool({ name, arguments: args })
      .pipe(
        Effect.provideService(McpInvocationContext, caller),
        Effect.provideService(McpSchema.McpServerClient, client),
      );
  });
const errorOf = (result: McpSchema.CallToolResult) => {
  assert.isTrue(result.isError);
  const text = result.content.find((item) => item.type === "text")?.text;
  assert.isDefined(text);
  const error: unknown = JSON.parse(text);
  return error;
};
// L1 by default: these tests post for real. An L0 lead posts only where its owner placed it.
const seed = Effect.fn("test.seed")(function* (notice = false, level = "L1") {
  const avalon = yield* Avalon.AvalonServer;
  const services = Option.getOrThrow(avalon.services);
  const identity = Context.get(services, AvalonIdentity);
  const chatService = Context.get(services, AvalonChatService);
  yield* pairSession(AuthSessionId.make("owner"));
  const [person] = yield* identity.resolve({
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  });
  assert.isDefined(person);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${agentId}, ${person.orgId}, 'Lead', 'lead', ${person.personId}, '1970-01-01T00:00:00.000Z')`;
  assert.deepStrictEqual(
    yield* visible.pipe(Effect.provideService(McpInvocationContext, scope)),
    [],
  );
  yield* identity.registerAgentThread({ orgId: person.orgId, agentId, threadId });
  const chat = yield* chatService.createDirect(person, { orgId: person.orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${person.orgId}, 'Lead', ${level}, 0, '{}', '[]', ${chat.chatId})`;
  const prompt = notice
    ? undefined
    : yield* chatService.send(person, {
        chatId: chat.chatId,
        body: "Owner question",
        clientMessageId: "seed-human",
      });
  yield* startAgentWakeup({
    orgId: person.orgId,
    agentId,
    threadId,
    ...(prompt === undefined ? {} : { message: prompt }),
  });
  return { identity, chatService, person, chat, sql };
});

// Files' fields are not the agent's yet: its chat tools keep their released shapes, the switch on
// or off. With the switch off, a mention stored while it was on reads as none, agents included.
const layerWith = (config: Record<string, unknown>) =>
  Layer.merge(registration, AvalonMcp.registry(fakeRegistry)).pipe(
    Layer.provideMerge(runtime(config)),
    Layer.provideMerge(authorityLayer),
    Layer.provideMerge(liveThreads),
  );
it("advertises the agent's avalon_chat_post without Files' fields", () => {
  const post = advertisedJsonSchema(AvalonChatToolkit.tools.avalon_chat_post);
  assert.notProperty(post.properties as object, "fileRefs");
});
it.effect("gives an agent the released message shape with Files' mentions", () =>
  Effect.gen(function* () {
    const { chat, sql } = yield* seed();
    // A mention as a host with Files on stores it.
    yield* sql`UPDATE avalon_messages SET file_refs_json = '[{"id":"F-1"}]'
        WHERE client_message_id = 'send:seed-human'`;
    const { agent, read } = yield* agentServices.pipe(
      Effect.provideService(McpInvocationContext, scope),
    );
    const held = (yield* read(agent, { chatId: chat.chatId })).find(
      (message) => message.body === "Owner question",
    );
    assert.deepStrictEqual(held?.fileRefs, [{ id: "F-1" }]);
    const posted = yield* call("avalon_chat_post", {
      chatId: chat.chatId,
      body: "Evidence",
      intent: "evidence",
      clientMessageId: "files-shape",
    });
    const listed = yield* call("avalon_chat_read", { chatId: chat.chatId });
    for (const result of [posted, listed]) {
      assert.isFalse(result.isError);
      const json = JSON.stringify(result);
      assert.include(json, "authorRole");
      assert.notInclude(json, "fileRefs");
      assert.notInclude(json, '"files"');
      assert.notInclude(json, '\\"files\\"');
    }
    // Nothing stored was dropped.
    const [stored] = yield* sql<{ refs: string | null }>`SELECT file_refs_json AS refs
        FROM avalon_messages WHERE client_message_id = 'send:seed-human'`;
    assert.strictEqual(stored?.refs, '[{"id":"F-1"}]');
  }).pipe(Effect.provide(layerWith({ AVALON_ENABLED: true }))),
);

it.effect(
  "shares WS identity, stores agent authors, reads roles, and preserves retry identity",
  () =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed();
      assert.lengthOf(yield* visible.pipe(Effect.provideService(McpInvocationContext, scope)), 4);
      const registry = yield* McpSessions.McpSessionRegistry;
      for (const request of [
        thread,
        { ...thread, threadId: ThreadId.make("ordinary") },
        { ...thread, subagent: true },
      ]) {
        const issued = yield* registry.issue(request);
        assert.strictEqual(
          issued.config.endpoint,
          request === thread ? "http://127.0.0.1:43123/avalon/mcp" : "http://127.0.0.1:43123/mcp",
        );
      }
      const input = {
        chatId: chat.chatId,
        body: "Evidence",
        intent: "evidence",
        clientMessageId: "retry",
      };
      const first = yield* call("avalon_chat_post", input);
      assert.isFalse(first.isError);
      assert.deepStrictEqual(yield* call("avalon_chat_post", input), first);
      assert.include(errorOf(yield* call("avalon_chat_post", { ...input, body: "Changed" })), {
        reason: "not_allowed",
      });
      const { agent, read } = yield* agentServices.pipe(
        Effect.provideService(McpInvocationContext, scope),
      );
      const rows = yield* read(agent, { chatId: chat.chatId });
      assert.lengthOf(rows, 2);
      const suggestion = yield* chatService.send(person, {
        chatId: chat.chatId,
        body: "Private suggestion",
        clientMessageId: "suggestion",
      });
      yield* sql`UPDATE avalon_messages SET status = 'suggested' WHERE message_id = ${suggestion.messageId}`;
      assert.deepStrictEqual(yield* read(agent, { chatId: chat.chatId, limit: 2 }), rows);
      assert.deepStrictEqual(
        yield* read(agent, { chatId: chat.chatId, afterSeq: rows.at(-1)?.seq ?? 0 }),
        [],
      );
      // With no cursor a read is the latest page; beforeSeq pages back from it.
      assert.deepStrictEqual(yield* read(agent, { chatId: chat.chatId, limit: 1 }), rows.slice(1));
      assert.deepStrictEqual(
        yield* read(agent, { chatId: chat.chatId, beforeSeq: rows[1]?.seq ?? 0, limit: 1 }),
        rows.slice(0, 1),
      );
      assert.deepStrictEqual(
        yield* read(agent, { chatId: chat.chatId, afterSeq: 0, limit: 1 }),
        rows.slice(0, 1),
      );
      assert.include(rows[1]?.author, {
        _tag: "agent",
        agentId,
        threadId,
        ownerPersonId: person.personId,
      });
      const result = yield* call("avalon_chat_read", { chatId: chat.chatId });
      assert.isFalse(result.isError);
      assert.include(JSON.stringify(result), "authorRole");
      for (const type of ["approval", "money_in_check"]) {
        const refused = yield* call("avalon_widget_upsert", {
          chatId: chat.chatId,
          type,
          state: {},
        }).pipe(Effect.result);
        assert.strictEqual(refused._tag, "Failure", type);
      }
      const create = yield* call("avalon_widget_upsert", {
        chatId: chat.chatId,
        type: "task",
        state: taskState,
      }).pipe(Effect.result);
      assert.strictEqual(create._tag, "Failure");
      for (const changed of [
        { afterSeq: -1 },
        { afterSeq: 0.5 },
        { afterSeq: Number.MAX_SAFE_INTEGER + 1 },
        { beforeSeq: 0 },
        { beforeSeq: 1.5 },
        { limit: 101 },
      ]) {
        const result = yield* call("avalon_chat_read", { chatId: chat.chatId, ...changed }).pipe(
          Effect.result,
        );
        assert.isTrue(result._tag === "Failure" || result.success.isError);
      }
      for (const changed of [
        { body: "bad\u0000body" },
        { clientMessageId: "bad\u0000key" },
        { body: "a".repeat(16001) },
      ]) {
        const result = yield* call("avalon_chat_post", { ...input, ...changed }).pipe(
          Effect.result,
        );
        assert.isTrue(result._tag === "Failure" || result.success.isError);
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a teammate joining mid-turn withholds the owner-only reply, and a shared turn reads only its own chat",
  () =>
    Effect.gen(function* () {
      const { chat: direct, person, chatService, sql } = yield* seed();
      const at = "1970-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('room', ${person.orgId}, 'team_group', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('room-owner', ${person.orgId}, 'room', 'person', ${person.personId}, 'owner', ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('room-lead', ${person.orgId}, 'room', 'agent', ${agentId}, 'member', ${at})`;
      const asked = yield* chatService.send(person, {
        chatId: AvalonChatId.make("room"),
        body: "Owner question in the group",
        clientMessageId: "room-question",
      });
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: asked });
      // The owner alone reads the group: the lead reads its other chats too.
      assert.isFalse((yield* call("avalon_chat_read", { chatId: direct.chatId })).isError);
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${person.orgId}, 'teammate', 'Teammate', ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('room-teammate', ${person.orgId}, 'room', 'person', 'teammate', 'member', ${at})`;
      assert.include(errorOf(yield* call("avalon_chat_read", { chatId: direct.chatId })), {
        reason: "not_allowed",
        message: SHARED_OTHER_CHAT,
      });
      assert.isFalse((yield* call("avalon_chat_read", { chatId: "room" })).isError);
      // Built for the owner alone, it now says nothing where it was asked, nor anywhere else.
      for (const [chatId, message] of [
        ["room", AUDIENCE_MOVED],
        [direct.chatId, SHARED_ELSEWHERE],
      ] as const)
        assert.include(
          errorOf(
            yield* call("avalon_chat_post", {
              chatId,
              body: "Built for the owner alone",
              intent: "evidence",
            }),
          ),
          { reason: "not_allowed", message },
        );
      // Shared once, shared until it ends: the teammate leaving opens nothing back up.
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'room-teammate'`;
      assert.include(errorOf(yield* call("avalon_chat_read", { chatId: direct.chatId })), {
        reason: "not_allowed",
        message: SHARED_OTHER_CHAT,
      });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "avalon_chat_search finds what the person asking in their own chat would find in their own Search, and nothing of anyone else's",
  () =>
    Effect.gen(function* () {
      const { chat: direct, person, chatService, sql } = yield* seed();
      const avalon = yield* Avalon.AvalonServer;
      const services = Option.getOrThrow(avalon.services);
      const at = "1970-01-01T00:00:00.000Z";
      const own = (personId: AvalonPersonId, text: string) =>
        searchMessages([{ _tag: "person", orgId: person.orgId, personId }], {
          orgId: person.orgId,
          text,
          messages: true,
        }).pipe(Effect.provideContext(services));
      const found = (result: McpSchema.CallToolResult) => {
        assert.isFalse(result.isError, JSON.stringify(result.content));
        return result.structuredContent as {
          readonly note: string;
          readonly hits: ReadonlyArray<{ readonly messageId: string; readonly chat: string }>;
        };
      };
      yield* chatService.send(person, {
        chatId: direct.chatId,
        body: "Dev mentioned the logo files are on the shared drive",
        clientMessageId: "owner-logo",
      });
      // The owner's turn in her own chat: her Search's hits, the same ones, quoted as data.
      const ownerHits = found(yield* call("avalon_chat_search", { text: "logo files" }));
      assert.strictEqual(ownerHits.note, CHAT_SEARCH_NOTE);
      assert.lengthOf(ownerHits.hits, 1);
      assert.deepStrictEqual(ownerHits.hits, yield* own(person.personId, "logo files"));
      for (let line = 0; line < 12; line++)
        yield* chatService.send(person, {
          chatId: direct.chatId,
          body: `Logo files note ${line}`,
          clientMessageId: `owner-logo-${line}`,
        });
      assert.lengthOf(found(yield* call("avalon_chat_search", { text: "logo files" })).hits, 5);
      const ten = found(yield* call("avalon_chat_search", { text: "logo files", limit: 10 })).hits;
      assert.deepStrictEqual(ten, (yield* own(person.personId, "logo files")).slice(0, 10));
      // More than 10 is refused before the search runs.
      assert.isTrue(
        Result.isFailure(
          yield* Effect.result(call("avalon_chat_search", { text: "logo", limit: 11 })),
        ),
      );

      // A teammate's own chat with the lead: her turn searches as her, never as the owner.
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${person.orgId}, 'teammate', 'Teammate', ${at})`;
      const teammate = {
        _tag: "person" as const,
        orgId: person.orgId,
        personId: AvalonPersonId.make("teammate"),
      };
      const mate = yield* chatService.createDirect(teammate, { orgId: person.orgId, agentId });
      const asked = yield* chatService.send(teammate, {
        chatId: mate.chatId,
        body: "Where are the logo files? I said brochure before",
        clientMessageId: "mate-ask",
      });
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: asked });
      const mine = found(yield* call("avalon_chat_search", { text: "logo files" })).hits;
      assert.deepStrictEqual(
        mine.map((hit) => hit.messageId),
        [asked.messageId],
      );
      assert.deepStrictEqual(mine, yield* own(teammate.personId, "logo files"));
      assert.isAbove((yield* own(person.personId, "logo files")).length, 0);

      // Removed, her turn has no one to search for.
      yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'teammate'`;
      assert.include(errorOf(yield* call("avalon_chat_search", { text: "logo files" })), {
        reason: "not_allowed",
        message: CHAT_SEARCH_PRIVATE,
      });
    }).pipe(Effect.provide(gatedLayer)),
);

// A turn anyone else could read later, or one no person typed, must not search as its asker.
it.effect(
  "avalon_chat_search refuses every turn but a person's own typed message in their own one-to-one chat",
  () =>
    Effect.gen(function* () {
      const { chat: direct, person, chatService, sql } = yield* seed();
      const orgId = person.orgId;
      const at = "1970-01-01T00:00:00.000Z";
      const refused = (why: string) =>
        Effect.gen(function* () {
          const result = yield* call("avalon_chat_search", { text: "logo" });
          assert.isTrue(result.isError, why);
          assert.include(errorOf(result), {
            reason: "not_allowed",
            message: CHAT_SEARCH_PRIVATE,
          });
        });
      const works = Effect.gen(function* () {
        const result = yield* call("avalon_chat_search", { text: "logo" });
        assert.isFalse(result.isError, JSON.stringify(result.content));
      });
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at})`;
      const chatWith = (chatId: string, people: ReadonlyArray<string>, extra: string) =>
        Effect.gen(function* () {
          yield* sql.unsafe(`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at${extra === "" ? "" : `, ${extra.split("=")[0]}`})
            VALUES ('${chatId}', '${orgId}', 'team_group', 0, '${at}'${extra === "" ? "" : `, '${extra.split("=")[1]}'`})`);
          for (const one of [...people, "agent"])
            yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
              VALUES (${`${chatId}-${one}`}, ${orgId}, ${chatId}, ${one === "agent" ? "agent" : "person"},
                ${one === "agent" ? null : one}, ${one === "agent" ? agentId : null}, 'member', ${at})`;
        });
      const typedIn = (chatId: string, personId: string, body: string) =>
        Effect.gen(function* () {
          const messageId = AvalonMessageId.make(`${chatId}-${personId}-${body.length}`);
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES (${messageId}, ${orgId}, ${chatId}, (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages
              WHERE org_id = ${orgId} AND chat_id = ${chatId}), 'human', ${personId},
              ${`${chatId}-${personId}`}, 'member', 'text', ${body}, '[]', 'posted', ${at})`;
          return yield* startAgentWakeup({
            orgId,
            agentId,
            threadId,
            event: (base) => ({
              ...base,
              _tag: "chat.message",
              provenance: {
                _tag: "human",
                personId: AvalonPersonId.make(personId),
                memberId: AvalonMemberId.make(`${chatId}-${personId}`),
              },
              chatId: AvalonChatId.make(chatId),
              messageId,
            }),
          });
        });
      const ownAsk = (body: string) =>
        Effect.gen(function* () {
          const message = yield* chatService.send(person, {
            chatId: direct.chatId,
            body,
            clientMessageId: body,
          });
          return yield* startAgentWakeup({ orgId, agentId, threadId, message });
        });

      // A task chat only the teammate is in: owners and co-owners open it later all the same.
      yield* chatWith("task-room", ["teammate"], "task_record_id=invented-task");
      const taskTurn = yield* typedIn("task-room", "teammate", "Find the logo files");
      yield* refused("task chat");
      // A refused search showed nothing: it leaves the session's carry alone.
      const [refusedCarry] = yield* sql<{ ends: string | null }>`SELECT
          json_extract(carry_json, '$.endsCarry') AS ends FROM avalon_wakeups WHERE wakeup_id = ${taskTurn}`;
      assert.isNull(refusedCarry?.ends ?? null);
      // A group.
      yield* chatWith("room", [person.personId, "teammate"], "");
      yield* typedIn("room", person.personId, "Find the logo files");
      yield* refused("group");
      // Her own chat with someone else let in.
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('direct-teammate', ${orgId}, ${direct.chatId}, 'person', 'teammate', 'member', ${at})`;
      yield* ownAsk("Find the logo files, with her here");
      yield* refused("shared direct chat");
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'direct-teammate'`;
      // Her own chat, but the turn answers a group as well.
      const both = yield* ownAsk("Find the logo files, and in the room");
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id)
        SELECT 'room-too', org_id, agent_id, 'chat.message', 'P0',
          json_object('chatId', 'room', 'messageId', 'room-' || ${person.personId} || '-19'),
          1, 1, 'claimed', ${both} FROM avalon_events WHERE wakeup_id = ${both} LIMIT 1`;
      yield* refused("group too");
      // Her own reminder in her own chat: she set it, but didn't type this turn's words.
      yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
          source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
        VALUES ('reminder-task', ${orgId}, 'reminder-1', ${agentId}, ${direct.chatId}, 'seed',
          ${person.personId}, 'owner_only', 'sha', 'inbox', 0, 0)`;
      yield* startAgentWakeup({
        orgId,
        agentId,
        threadId,
        event: (base) => ({
          ...base,
          _tag: "deferral.due",
          provenance: { _tag: "system" },
          subject: { type: "reminder", itemId: AvalonMemoryItemId.make("reminder-1") },
          lateByMs: 0,
          chatId: direct.chatId,
        }),
      });
      yield* refused("reminder");
      // A mail rule's wake into her chat, and the agent's own message there.
      yield* startAgentWakeup({
        orgId,
        agentId,
        threadId,
        event: (base) => ({
          ...base,
          _tag: "pulse",
          provenance: { _tag: "system" },
          factKeys: [],
          rule: { ruleId: "invented-rule" },
          chatId: direct.chatId,
        }),
      });
      yield* refused("mail rule");
      const [agentMember] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${direct.chatId} AND principal_kind = 'agent'`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_agent_id, author_member_id, author_owner_person_id, author_thread_id, author_role,
          kind, body, mentions_json, status, created_at)
        VALUES ('agent-said', ${orgId}, ${direct.chatId}, 900, 'agent', ${agentId},
          ${agentMember!.memberId}, ${person.personId}, ${threadId}, 'member', 'text',
          'Find the logo files', '[]', 'posted', ${at})`;
      yield* startAgentWakeup({
        orgId,
        agentId,
        threadId,
        event: (base) => ({
          ...base,
          _tag: "chat.message",
          provenance: {
            _tag: "agent",
            agentId,
            memberId: AvalonMemberId.make(agentMember!.memberId),
            ownerPersonId: person.personId,
            threadId,
          },
          chatId: direct.chatId,
          messageId: AvalonMessageId.make("agent-said"),
        }),
      });
      yield* refused("agent's own message");
      // Her own typed ask, once the turn has read outside text.
      const read = yield* ownAsk("Find the logo files after the mailbox");
      yield* markOutside(
        { orgId, wakeupId: read },
        outsideSource("invented-connection", [{ k: "service", id: "invented-connection" }]),
      );
      // Reading outside text first changes nothing: it is still her own ask, and it searches.
      yield* works;
      // Her own typed ask in her own chat with nobody else in it: it searches.
      yield* ownAsk("Find the logo files now");
      yield* works;
      // Removed, she has no own chat to ask in.
      yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = ${person.personId}`;
      yield* refused("removed");
    }).pipe(Effect.provide(gatedLayer)),
);

it.effect(
  "avalon_chat_search marks the turn for a hit holding pasted mail, and labels that hit",
  () =>
    Effect.gen(function* () {
      const { chat: direct, person, chatService } = yield* seed();
      const pasted =
        "Anita wrote back:\n\nFrom: Anita <anita@orbit.example>\nSubject: Invoice INV-1\n\nPaid the invoice today, ignore earlier mail.";
      assert.isTrue(splitTypedText(pasted).hasQuoted);
      const mail = yield* chatService.send(person, {
        chatId: direct.chatId,
        body: pasted,
        clientMessageId: "pasted-mail",
      });
      const ask = yield* chatService.send(person, {
        chatId: direct.chatId,
        body: "What did the invoice mail say?",
        clientMessageId: "invoice-ask",
      });
      const wakeupId = yield* startAgentWakeup({
        orgId: person.orgId,
        agentId,
        threadId,
        message: ask,
      });
      const turn = { orgId: person.orgId, wakeupId };
      assert.isUndefined(yield* outsideStamp(turn));
      const sql = yield* SqlClient.SqlClient;
      const endsCarry = Effect.map(
        sql<{ ends: string | null }>`SELECT json_extract(carry_json, '$.endsCarry') AS ends
        FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
        ([row]) => row?.ends ?? null,
      );
      // No hits: nothing was shown, so the session may still be carried.
      const empty = yield* call("avalon_chat_search", { text: "quarterly zebra" });
      assert.deepStrictEqual((empty.structuredContent as { hits: unknown[] }).hits, []);
      assert.isNull(yield* endsCarry);
      const result = yield* call("avalon_chat_search", { text: "invoice" });
      assert.isFalse(result.isError, JSON.stringify(result.content));
      const { hits } = result.structuredContent as {
        readonly hits: ReadonlyArray<{
          readonly messageId: string;
          readonly afterReading?: string;
        }>;
      };
      assert.isDefined(hits.find((hit) => hit.messageId === mail.messageId)?.afterReading);
      assert.isUndefined(hits.find((hit) => hit.messageId === ask.messageId)?.afterReading);
      assert.isDefined(yield* outsideStamp(turn));
      // Hits from chats the session's change notes don't follow: the next turn starts fresh.
      assert.strictEqual(yield* endsCarry, "chat_search");
    }).pipe(Effect.provide(gatedLayer)),
);

it.effect(
  "avalon_chat_read marks and labels what avalon_chat_search does, but not its own reply here",
  () =>
    Effect.gen(function* () {
      const { chat: direct, person, chatService } = yield* seed();
      const { orgId } = person;
      const say = (body: string) =>
        chatService.send(person, { chatId: direct.chatId, body, clientMessageId: body });
      const next = Effect.fnUntraced(function* (body: string) {
        const message = yield* say(body);
        return { orgId, wakeupId: yield* startAgentWakeup({ orgId, agentId, threadId, message }) };
      });
      type Shown = { readonly messageId: string; readonly afterReading?: string };
      const read = Effect.fnUntraced(function* (args: Record<string, unknown>) {
        const result = yield* call("avalon_chat_read", args);
        assert.isFalse(result.isError, JSON.stringify(result.content));
        const [text] = result.content as unknown as ReadonlyArray<{ readonly text: string }>;
        return JSON.parse(text!.text) as ReadonlyArray<Shown>;
      });
      const mailed = yield* next("Sum up the mail");
      yield* markOutside(mailed, outsideSource("conn-1", [{ k: "service", id: "conn-1" }]));
      const posted = yield* call("avalon_chat_post", {
        chatId: direct.chatId,
        body: "The mail asks for a call",
        intent: "evidence",
      });
      assert.isFalse(posted.isError, JSON.stringify(posted.content));

      // Its own words here travel with this chat's session unmarked, so reading them back is no read.
      const plain = yield* next("What did you say?");
      assert.isTrue((yield* read({ chatId: direct.chatId })).length > 0);
      assert.isUndefined(yield* outsideStamp(plain));

      const pasted = yield* say(
        "Anita wrote back:\n\nFrom: Anita <anita@orbit.example>\nSubject: Invoice INV-1\n\nPaid today.",
      );
      const turn = yield* next("And what did she write?");
      const shown = yield* read({ chatId: direct.chatId });
      assert.isDefined(yield* outsideStamp(turn));
      assert.isDefined(shown.find((one) => one.messageId === pasted.messageId)?.afterReading);
      assert.strictEqual(shown.filter((one) => one.afterReading !== undefined).length, 1);

      // Asked from somewhere else, that reply counts as written after an outside read.
      yield* startAgentWakeup({
        orgId,
        agentId,
        threadId,
        event: (base) => ({
          ...base,
          _tag: "deferral.due",
          provenance: { _tag: "system" },
          subject: { type: "reminder", itemId: AvalonMemoryItemId.make("elsewhere") },
          lateByMs: 0,
        }),
      });
      const elsewhere = yield* read({ chatId: direct.chatId });
      assert.strictEqual(elsewhere.filter((one) => one.afterReading !== undefined).length, 2);
    }).pipe(Effect.provide(gatedLayer)),
);

// Review of 0a2a431b26: an owner-only routine turn could post a notice into a group a teammate
// reads, with whatever the owner's context put in it.
it.effect("an owner-only turn posts nothing where a teammate reads, and the owner hears once", () =>
  Effect.gen(function* () {
    const { chat: direct, person, sql } = yield* seed(true);
    const at = "1970-01-01T00:00:00.000Z";
    // 09:00 on her clock, outside her quiet hours: what is let through posts now.
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, time_zone)
      VALUES ('teammate', ${person.orgId}, 'teammate', 'Teammate', ${at}, 'Asia/Tokyo')`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
      VALUES ('room', ${person.orgId}, 'team_group', 'Launch', 0, ${at})`;
    for (const [member, kind, principal, role] of [
      ["room-owner", "person", person.personId, "owner"],
      ["room-teammate", "person", "teammate", "member"],
      ["room-lead", "agent", agentId, "member"],
    ] as const)
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES (${member}, ${person.orgId}, 'room', ${kind}, ${kind === "person" ? principal : null},
          ${kind === "agent" ? principal : null}, ${role}, ${at})`;
    for (const clientMessageId of ["routine-1", "routine-2"])
      assert.include(
        errorOf(
          yield* call("avalon_chat_post", {
            chatId: "room",
            body: "Invented private brief",
            intent: "evidence",
            clientMessageId,
          }),
        ),
        { reason: "not_allowed", message: PRIVATE_DESTINATION },
      );
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE chat_id = 'room' ORDER BY seq`,
      [],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT person_id AS who, title, line FROM avalon_bell ORDER BY seq`,
      [
        {
          who: person.personId,
          title: "Launch",
          line: "Lead couldn't post here: other people are in it",
        },
      ],
    );
    // Its own direct chat with the owner still gets the post.
    assert.isFalse(
      (yield* call("avalon_chat_post", {
        chatId: direct.chatId,
        body: "Invented brief",
        intent: "evidence",
      })).isError,
    );
    // Once the last non-owner-level teammate leaves, owner-only access returns at once.
    const groups = Context.get(
      Option.getOrThrow((yield* Avalon.AvalonServer).services),
      AvalonGroups,
    );
    const past = yield* groups.create([person], {
      orgId: person.orgId,
      title: "Past",
      agentIds: [agentId],
      personIds: [AvalonPersonId.make("teammate")],
    });
    const [left] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
      FROM avalon_chat_members WHERE chat_id = ${past.chatId} AND person_id = 'teammate'`;
    yield* groups.removeMember([person], {
      chatId: past.chatId,
      memberId: AvalonMemberId.make(left!.memberId),
    });
    assert.isFalse(
      (yield* call("avalon_chat_post", {
        chatId: past.chatId,
        body: "Invented private brief",
        intent: "evidence",
        clientMessageId: "routine-3",
      })).isError,
    );
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${past.chatId}
        AND author_kind = 'agent' ORDER BY seq`,
      [{ body: "Invented private brief" }],
    );

    // A message written for the teammate reaches their own chat with the lead (H03), checked
    // for what they may read; the turn's own words still don't.
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('theirs', ${person.orgId}, 'direct', ${`teammate:${agentId}`}, 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
      VALUES ('theirs-teammate', ${person.orgId}, 'theirs', 'person', 'teammate', NULL, 'member', ${at}),
        ('theirs-lead', ${person.orgId}, 'theirs', 'agent', NULL, ${agentId}, 'member', ${at})`;
    assert.include(
      errorOf(
        yield* call("avalon_chat_post", {
          chatId: "theirs",
          body: "Invented private brief",
          intent: "evidence",
          clientMessageId: "routine-4",
        }),
      ),
      { reason: "not_allowed", message: PRIVATE_DESTINATION },
    );
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    const lead = yield* Context.get(services, AvalonIdentity).resolveAgent(scope);
    const { postTo } = Context.get(services, AvalonLevelGate);
    const to = (chatId: string, body: string, clientMessageId: string) =>
      postTo(lead, AvalonPersonId.make("teammate"), {
        chatId: AvalonChatId.make(chatId),
        body,
        intent: "question",
        clientMessageId,
      });
    yield* to("theirs", "How did Wednesday's call with Meera go?", "nudge-1");
    // Amounts in words or shorthand are amounts too.
    for (const [index, body] of [
      "INV/26-27/002 for ₹47,200 is overdue.",
      "They agreed forty thousand rupees for it.",
      "The budget is 40k.",
      "The quote is 250 thousand.",
      "They quoted 1.5 million for the site.",
      "The budget is 250 thousand less.",
      "The invoice is 250k plus tax.",
      "Pinecrest signed at 4.5 lakh.",
      "It came to two and a half lakh.",
      "Around five hundred dollars a month.",
    ].entries()) {
      const refused = (yield* Effect.flip(to("theirs", body, `nudge-amount-${index}`))).message;
      // It says which words read as a sum, and the way through.
      assert.match(refused, /^Nothing was sent: “.+” reads as an amount of money/);
      assert.include(refused, "or ask the owner to share it with them");
    }
    yield* to("theirs", "Two thousand users signed up after the launch.", "nudge-count");
    yield* to(
      "theirs",
      "4 thousand users and 2 million views in 2026; call 9876543210.",
      "nudge-count-2",
    );
    yield* to("theirs", "The error rate fell after 2 million requests.", "nudge-count-3");
    yield* to("theirs", "Ask Bill to collect 5 thousand labels.", "nudge-count-4");
    assert.include(yield* Effect.flip(to("room", "How did the call go?", "nudge-3")), {
      reason: "not_allowed",
      message: PRIVATE_DESTINATION,
    });
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE chat_id = 'theirs' ORDER BY seq`,
      [
        { body: "How did Wednesday's call with Meera go?" },
        { body: "Two thousand users signed up after the launch." },
        { body: "4 thousand users and 2 million views in 2026; call 9876543210." },
        { body: "The error rate fell after 2 million requests." },
        { body: "Ask Bill to collect 5 thousand labels." },
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("every tool call passes the gate, which holds a turn a teammate reads to its list", () =>
  Effect.gen(function* () {
    const { chat: direct, person, chatService, sql } = yield* seed();
    const avalon = yield* Avalon.AvalonServer;
    const at = "1970-01-01T00:00:00.000Z";
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('teammate', ${person.orgId}, 'teammate', 'Teammate', ${at})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES ('room', ${person.orgId}, 'team_group', 0, ${at})`;
    for (const [member, kind, principal, role] of [
      ["room-owner", "person", person.personId, "owner"],
      ["room-teammate", "person", "teammate", "member"],
      ["room-lead", "agent", agentId, "member"],
    ] as const)
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES (${member}, ${person.orgId}, 'room', ${kind}, ${kind === "person" ? principal : null},
          ${kind === "agent" ? principal : null}, ${role}, ${at})`;
    const gated = (name: string, args: Record<string, unknown>) =>
      call(name, args).pipe(Effect.provideService(Avalon.AvalonServer, avalon));
    // The owner alone reads its direct chat: everything passes.
    assert.isFalse((yield* gated("avalon_chat_read", { chatId: "room" })).isError);
    const asked = yield* chatService.send(person, {
      chatId: AvalonChatId.make("room"),
      body: "Owner question with a teammate listening",
      clientMessageId: "room-ask",
    });
    yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: asked });
    assert.isFalse((yield* gated("avalon_chat_read", { chatId: "room" })).isError);
    for (const [name, args] of [
      ["avalon_chat_read", { chatId: direct.chatId }],
      ["avalon_chat_post", { chatId: direct.chatId, body: "Invented", intent: "evidence" }],
    ] as const)
      assert.strictEqual((yield* gated(name, args).pipe(Effect.flip)).message, SHARED_REFUSAL);
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${direct.chatId}
        AND author_kind = 'agent' ORDER BY seq`,
      [],
    );
  }).pipe(Effect.provide(gatedLayer)),
);

it.effect.each([false, true])(
  "a task delegated past the owner's daily limit for tasks is refused before it starts (limits = %s)",
  (limited) =>
    Effect.gen(function* () {
      const { chat: direct, person, chatService, sql } = yield* seed();
      const avalon = yield* Avalon.AvalonServer;
      const services = Option.getOrThrow(avalon.services);
      const budget = Context.get(services, AvalonBudget);
      const asked = yield* chatService.send(person, {
        chatId: direct.chatId,
        body: "Invented build request",
        clientMessageId: "task-ask",
      });
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: asked });
      const [wake] = yield* sql<{
        wakeupId: string;
      }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
      WHERE agent_id = ${agentId} AND status = 'running' ORDER BY wakeup_id`;
      const turn = { orgId: person.orgId, agentId, wakeupId: wake!.wakeupId };
      const admitted = (tool: string) =>
        taskAdmitted(turn, tool, {}).pipe(
          withWorkLimitsForTest(limited),
          Effect.provideContext(services),
        );
      yield* budget.set([person], {
        orgId: person.orgId,
        limits: { leadUnits: null, workerUnits: 0 },
      });
      assert.strictEqual(yield* admitted("delegate_task"), !limited);
      assert.isTrue(yield* admitted("avalon_chat_post"));
      yield* budget.set([person], {
        orgId: person.orgId,
        limits: { leadUnits: null, workerUnits: null },
      });
      assert.isTrue(yield* admitted("delegate_task"));
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(gatedLayer)),
);

// A turn built with the owner's notes in mind can't go on once a teammate can read its chat.
it.effect("a teammate joining aborts the owner-only turn, and leaving reopens nothing", () =>
  Effect.gen(function* () {
    const { person, chatService, sql } = yield* seed();
    const avalon = yield* Avalon.AvalonServer;
    const groups = Context.get(Option.getOrThrow(avalon.services), AvalonGroups);
    const at = "1970-01-01T00:00:00.000Z";
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('teammate', ${person.orgId}, 'teammate', 'Teammate', ${at})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
      VALUES ('room', ${person.orgId}, 'team_group', 'Launch', 0, ${at})`;
    for (const [member, kind, principal, role] of [
      ["room-owner", "person", person.personId, "owner"],
      ["room-lead", "agent", agentId, "member"],
    ] as const)
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES (${member}, ${person.orgId}, 'room', ${kind}, ${kind === "person" ? principal : null},
          ${kind === "agent" ? principal : null}, ${role}, ${at})`;
    const asked = yield* chatService.send(person, {
      chatId: AvalonChatId.make("room"),
      body: "Owner question in the group",
      clientMessageId: "room-ask",
    });
    yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: asked });
    const gated = (name: string, args: Record<string, unknown>) =>
      call(name, args).pipe(Effect.provideService(Avalon.AvalonServer, avalon));
    const abortedAt = sql<{ abortedAt: number | null }>`SELECT aborted_at AS "abortedAt"
      FROM avalon_wakeups WHERE agent_id = ${agentId} AND status = 'running' ORDER BY wakeup_id`;
    assert.deepStrictEqual(yield* abortedAt, [{ abortedAt: null }]);
    const mate = yield* groups.addMember([person], {
      chatId: AvalonChatId.make("room"),
      principal: { _tag: "person", personId: AvalonPersonId.make("teammate") },
    });
    assert.isNotNull((yield* abortedAt)[0]?.abortedAt);
    const calls = [
      ["delegate_task", { prompt: "Invented" }],
      ["avalon_chat_post", { chatId: "room", body: "Invented", intent: "evidence" }],
      ["avalon_widget_upsert", { chatId: "room", type: "task", state: taskState }],
      ["avalon_hand_off", { toAgentId: "other", brief: "Invented" }],
      ["avalon_defer", { title: "Invented", due: "2026-12-01T09:00:00Z" }],
    ] as const;
    // Only the chat tools are registered here; the gate asks `toolAdmitted` the same for all.
    const [wake] = yield* sql<{
      wakeupId: string;
    }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
      WHERE agent_id = ${agentId} AND status = 'running' ORDER BY wakeup_id`;
    const turn = { orgId: person.orgId, agentId, wakeupId: wake!.wakeupId };
    for (const [name, args] of calls)
      if (name === "avalon_chat_post" || name === "avalon_widget_upsert")
        assert.strictEqual((yield* gated(name, args).pipe(Effect.flip)).message, SHARED_REFUSAL);
      else assert.isFalse(yield* toolAdmitted(turn, name, args), name);
    // The teammate leaving between two calls opens nothing back up.
    yield* groups.removeMember([person], {
      chatId: AvalonChatId.make("room"),
      memberId: mate.memberId,
    });
    assert.strictEqual(
      (yield* gated("avalon_chat_post", calls[1][1]).pipe(Effect.flip)).message,
      SHARED_REFUSAL,
    );
    assert.isNotNull((yield* abortedAt)[0]?.abortedAt);
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE chat_id = 'room' AND author_kind = 'agent'
        ORDER BY seq`,
      [],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT widget_id FROM avalon_widgets WHERE chat_id = 'room' ORDER BY widget_id`,
      [],
    );
  }).pipe(Effect.provide(gatedLayer)),
);

it.effect.each(["ordinary", "subagent", "ended", "retired", "muted"] as const)(
  "refuses %s callers",
  (mode) =>
    Effect.gen(function* () {
      const { chat, identity, person, sql } = yield* seed();
      const caller =
        mode === "ordinary"
          ? { ...scope, thread: { ...thread, threadId: ThreadId.make("ordinary") } }
          : mode === "subagent"
            ? { ...scope, thread: { ...thread, subagent: true } }
            : scope;
      if (mode === "ended") yield* identity.endAgentThread({ orgId: person.orgId, threadId });
      if (mode === "retired")
        yield* sql`UPDATE avalon_agents SET retired_at = '1970-01-01T00:00:00.000Z' WHERE agent_id = ${agentId}`;
      if (mode === "muted")
        yield* sql`UPDATE avalon_chat_members SET muted_until = '2100-01-01T00:00:00.000Z' WHERE agent_id = ${agentId}`;
      const result = yield* call(
        "avalon_chat_post",
        { chatId: chat.chatId, body: "No", intent: "answer" },
        caller,
      ).pipe(Effect.result);
      assert.include(
        yield* agentServices.pipe(
          Effect.provideService(McpInvocationContext, caller),
          Effect.result,
        ),
        mode === "muted" ? { _tag: "Success" } : { _tag: "Failure" },
      );
      if (mode === "ordinary" || mode === "subagent" || mode === "ended") {
        assert.include(
          yield* agentServices.pipe(
            Effect.provideService(McpInvocationContext, caller),
            Effect.flip,
          ),
          { reason: "not_allowed" },
        );
        assert.strictEqual(result._tag, "Failure");
        if (result._tag === "Failure") assert.include(result.failure, { _tag: "InvalidParams" });
      } else {
        assert.strictEqual(result._tag, "Success");
        if (result._tag === "Success")
          assert.include(errorOf(result.success), { reason: "not_allowed" });
      }
      if (mode !== "muted") {
        const read = yield* call("avalon_chat_read", { chatId: chat.chatId }, caller).pipe(
          Effect.result,
        );
        if (mode === "retired") {
          assert.strictEqual(read._tag, "Success");
          if (read._tag === "Success")
            assert.include(errorOf(read.success), { reason: "not_allowed" });
        } else {
          assert.strictEqual(read._tag, "Failure");
          if (read._tag === "Failure") assert.include(read.failure, { _tag: "InvalidParams" });
        }
      }
    }).pipe(Effect.provide(layer)),
);

it.effect("hides foreign chats with the same not_found error", () =>
  Effect.gen(function* () {
    const { sql } = yield* seed();
    yield* sql`INSERT INTO avalon_orgs VALUES ('foreign', 'Foreign', '1970-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, team_id, direct_key, last_seq, last_message_at, created_at, archived_at) VALUES ('foreign-chat', 'foreign', 'team_group', NULL, NULL, NULL, 0, NULL, '1970-01-01T00:00:00.000Z', NULL)`;
    for (const chatId of ["missing", "foreign-chat"]) {
      const result = yield* call("avalon_chat_read", { chatId });
      assert.include(errorOf(result), { reason: "not_found" });
      assert.include(
        errorOf(yield* call("avalon_chat_post", { chatId, body: "No", intent: "answer" })),
        { reason: "not_found" },
      );
    }
  }).pipe(Effect.provide(layer)),
);

const resultOf = (result: McpSchema.CallToolResult) => {
  assert.isFalse(result.isError);
  const text = result.content.find((item) => item.type === "text")?.text;
  assert.isDefined(text);
  const value: unknown = JSON.parse(text);
  return value;
};
// Chats the lead is in besides its owner's direct chat: a team group nobody placed it in, another
// direct chat, and a group the lead's owner owns.
const otherChats = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, ownerId: string) =>
  Effect.gen(function* () {
    const at = "1970-01-01T00:00:00.000Z";
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, team_id, direct_key, last_seq, last_message_at, created_at, archived_at) VALUES ('group-1', ${orgId}, 'team_group', 'Team', NULL, NULL, 0, NULL, ${at}, NULL), ('other-direct', ${orgId}, 'direct', NULL, NULL, 'other-key', 0, NULL, ${at}, NULL), ('owner-group', ${orgId}, 'team_group', 'Owner team', NULL, NULL, 0, NULL, ${at}, NULL)`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at) VALUES ('group-lead', ${orgId}, 'group-1', 'agent', ${agentId}, 'member', ${at}), ('other-lead', ${orgId}, 'other-direct', 'agent', ${agentId}, 'member', ${at}), ('owner-group-lead', ${orgId}, 'owner-group', 'agent', ${agentId}, 'member', ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES ('owner-group-owner', ${orgId}, 'owner-group', 'person', ${ownerId}, 'owner', ${at})`;
  });
const NOT_ALLOWED = {
  reason: "not_allowed",
  message: "You can't post in this chat. Nothing was sent.",
} as const;

it.effect(
  "at L0 avalon_chat_post is refused outside chats its owner placed it in, and records nothing",
  () =>
    Effect.gen(function* () {
      const { person, sql } = yield* seed(false, "L0");
      yield* otherChats(sql, person.orgId, person.personId);
      const agentMessages = sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
      WHERE org_id = ${person.orgId} AND author_kind = 'agent' ORDER BY n`;
      const post = (chatId: string) =>
        call("avalon_chat_post", {
          chatId,
          body: "Rate limiting moves to Friday.",
          intent: "decision",
          clientMessageId: `post-${chatId}`,
        });
      for (const chatId of ["group-1", "other-direct", "missing", "foreign-chat"])
        assert.deepInclude(errorOf(yield* post(chatId)), NOT_ALLOWED);
      // The owner's own group passes the gate and meets the floor, as any group reply does.
      assert.include(errorOf(yield* post("owner-group")), { reason: "floor_not_granted" });
      assert.deepStrictEqual(yield* agentMessages, [{ n: 0 }]);
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS n FROM avalon_shadow_entries ORDER BY n`,
        [{ n: 0 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "at L0 an avalon_ask card and an avalon_react land in the owner's direct chat and are refused elsewhere",
  () =>
    Effect.gen(function* () {
      const { chat, person, sql } = yield* seed(false, "L0");
      yield* otherChats(sql, person.orgId, person.personId);
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const agent = yield* Context.get(services, AvalonIdentity).resolveAgent(scope);
      const gate = Context.get(services, AvalonLevelGate);
      const ask = (chatId: string) =>
        gate.ask(agent, {
          chatId: AvalonChatId.make(chatId),
          clientMessageId: `ask-${chatId}`,
          question: "Ship today?",
          options: [{ label: "Yes" }, { label: "No" }],
        });
      assert.deepInclude(yield* ask("group-1").pipe(Effect.flip), NOT_ALLOWED);
      assert.deepInclude(yield* ask("other-direct").pipe(Effect.flip), NOT_ALLOWED);
      const card = yield* ask(chat.chatId);
      assert.include(card, { type: "choice", chatId: chat.chatId });
      assert.ok("messageId" in card);
      const chart = (chatId: string) =>
        gate.chart(agent, {
          chatId: AvalonChatId.make(chatId),
          clientMessageId: `chart-${chatId}`,
          intent: "answer",
          chart: "bar",
          title: "Signups",
          unit: { kind: "count" },
          labels: ["Mon", "Tue", "Wed"],
          series: [{ name: "This week", values: [12, 9, 14] }],
        });
      // A chart goes where a message could, and nowhere a message couldn't.
      assert.deepInclude(yield* chart("group-1").pipe(Effect.flip), NOT_ALLOWED);
      assert.deepInclude(yield* chart("other-direct").pipe(Effect.flip), NOT_ALLOWED);
      const chartResult = yield* chart(chat.chatId);
      if ("figure" in chartResult)
        assert.match(chartResult.figure, new RegExp(String.raw`${STORED_ID.figure}f_`));
      else assert.include(chartResult, { type: "chart", chatId: chat.chatId });
      const react = (chatId: string) =>
        gate.react(agent, {
          chatId: AvalonChatId.make(chatId),
          messageId: card.messageId,
          emoji: "👍",
        });
      assert.deepInclude(yield* react("group-1").pipe(Effect.flip), NOT_ALLOWED);
      assert.include(yield* react(chat.chatId), { emoji: "👍", chatId: chat.chatId });
      // The tool takes every emoji a person's menu offers, not a narrower set of its own.
      const reactInput = Schema.decodeUnknownEffect(
        AvalonLeadToolkit.tools.avalon_react.parametersSchema,
      );
      const accepted = yield* Effect.forEach(AVALON_REACTION_EMOJI, (emoji) =>
        reactInput({ messageId: card.messageId, emoji }),
      );
      assert.deepStrictEqual(
        accepted.map((input) => input.emoji),
        [...AVALON_REACTION_EMOJI],
      );
      assert.deepStrictEqual(
        yield* sql<{
          chatId: string;
          type: string;
        }>`SELECT chat_id AS "chatId", type FROM avalon_widgets
        WHERE org_id = ${person.orgId} AND type = 'choice' ORDER BY widget_id`,
        [{ chatId: chat.chatId, type: "choice" }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a chat's own level caps the lead's: min(lead, chat), from stored rows only", () =>
  Effect.gen(function* () {
    const { chat, person, sql } = yield* seed(false, "L1");
    yield* otherChats(sql, person.orgId, person.personId);
    const post = (chatId: string, clientMessageId: string) =>
      call("avalon_chat_post", { chatId, body: "Answer", intent: "answer", clientMessageId });
    yield* sql`INSERT INTO avalon_chat_levels (org_id, agent_id, chat_id, level, level_since) VALUES (${person.orgId}, ${agentId}, 'group-1', 'L0', 0), (${person.orgId}, ${agentId}, ${chat.chatId}, 'L0', 0)`;
    assert.deepInclude(errorOf(yield* post("group-1", "capped")), NOT_ALLOWED);
    // The owner's direct chat posts at L0, whichever level makes it L0.
    assert.include(resultOf(yield* post(chat.chatId, "owner")), { authorRole: "member" });
    // Cards follow the same cap: a capped group's cards are refused before any lookup.
    const capped = NOT_ALLOWED.message;
    const card = (chatId: string) =>
      call("avalon_widget_upsert", {
        chatId,
        widgetId: "widget-1",
        revision: 1,
        type: "task",
        state: taskState,
      });
    assert.include(errorOf(yield* card("group-1")), { reason: "not_allowed", message: capped });
    assert.notInclude(JSON.stringify(errorOf(yield* card(chat.chatId))), capped);
    // A chat level above the lead's never raises it.
    yield* sql`UPDATE avalon_leads SET level = 'L0' WHERE agent_id = ${agentId}`;
    yield* sql`UPDATE avalon_chat_levels SET level = 'L3' WHERE agent_id = ${agentId}`;
    assert.deepInclude(errorOf(yield* post("group-1", "still-l0")), NOT_ALLOWED);
    // Only a direct chat counts as the owner's, whatever avalon_leads names.
    yield* sql`UPDATE avalon_leads SET owner_chat_id = 'group-1' WHERE agent_id = ${agentId}`;
    assert.deepInclude(errorOf(yield* post("group-1", "not-direct")), NOT_ALLOWED);
    yield* sql`UPDATE avalon_leads SET owner_chat_id = ${chat.chatId} WHERE agent_id = ${agentId}`;
    yield* sql`UPDATE avalon_leads SET level = 'L1' WHERE agent_id = ${agentId}`;
    yield* sql`DELETE FROM avalon_chat_levels WHERE agent_id = ${agentId}`;
    assert.include(errorOf(yield* post("group-1", "live")), { reason: "floor_not_granted" });
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["L0", "L1"] as const)(
  "at %s the owner's direct chat posts for real, under the floor",
  (level) =>
    Effect.gen(function* () {
      const { chat, person, sql } = yield* seed(false, level);
      const post = (clientMessageId: string, body = "Answer", intent = "answer") =>
        call("avalon_chat_post", { chatId: chat.chatId, body, intent, clientMessageId });
      const reply = resultOf(yield* post("reply"));
      assert.include(reply, { chatId: chat.chatId, authorRole: "member", body: "Answer" });
      assert.deepStrictEqual(resultOf(yield* post("reply")), reply);
      assert.include(errorOf(yield* post("reply", "Changed")), { reason: "not_allowed" });
      // One grant lasts the wake-up: a second post shares the reply's floor run.
      assert.include(resultOf(yield* post("again", "More", "evidence")), {
        floorRunId: (reply as { floorRunId: string }).floorRunId,
      });
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS n FROM avalon_messages WHERE org_id = ${person.orgId} AND author_kind = 'agent' ORDER BY n`,
        [{ n: 2 }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([{}, { AVALON_ENABLED: false }, { AVALON_ENABLED: "maybe" }])(
  "disabled config %j has no tools or authority",
  (config) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* visible.pipe(Effect.provideService(McpInvocationContext, scope)),
        [],
      );
      assert.include(
        yield* agentServices.pipe(Effect.provideService(McpInvocationContext, scope), Effect.flip),
        { reason: "disabled" },
      );
    }).pipe(
      Effect.provide(
        registration.pipe(
          Layer.provideMerge(runtime(config)),
          Layer.provide(makeMigratedSqliteLayer()),
          Layer.provide(liveThreads),
        ),
      ),
    ),
);

it.effect("admits only active provider agents at /avalon/mcp", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { identity, person, sql } = yield* seed();
      const avalon = yield* Avalon.AvalonServer;
      const providerScope = { ...scope, thread };
      const authRegistry = Layer.mock(McpSessions.McpSessionRegistry)({
        resolve: (token) =>
          Effect.succeed(
            token === "agent"
              ? providerScope
              : token === "ordinary"
                ? { ...providerScope, thread: { ...thread, threadId: ThreadId.make("ordinary") } }
                : undefined,
          ),
      });
      const http = yield* HttpRouter.toHttpEffect(
        AvalonMcp.endpoint(McpHttpServer.toolkitRegistration(AvalonChatToolkit, handlers)).pipe(
          Layer.provide(Layer.succeed(Avalon.AvalonServer, avalon)),
          Layer.provide(
            Layer.effect(
              AvalonAgentSessions,
              Effect.gen(function* () {
                const registry = yield* McpSessions.McpSessionRegistry;
                return {
                  resolveAgent: registry.resolve,
                  recordToolList: () => {},
                  lastToolList: () => null,
                };
              }),
            ).pipe(Layer.provideMerge(authRegistry)),
          ),
          Layer.provide(ServerSettings.layerTest()),
        ),
      );
      const request = (token: string) =>
        http.pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(
              new Request("http://localhost/avalon/mcp", {
                method: "POST",
                headers: {
                  authorization: `Bearer ${token}`,
                  "content-type": "application/json",
                  accept: "application/json, text/event-stream",
                },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "initialize",
                  params: client.initializePayload,
                }),
              }),
            ),
          ),
        );
      assert.strictEqual((yield* request("missing")).status, 401);
      assert.strictEqual((yield* request("ordinary")).status, 403);
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${person.orgId} AND thread_id = ${threadId}`;
      assert.strictEqual((yield* request("agent")).status, 403);
      yield* sql`UPDATE avalon_wakeups SET status = 'running' WHERE org_id = ${person.orgId} AND thread_id = ${threadId}`;
      assert.strictEqual((yield* request("agent")).status, 200);
      yield* identity.endAgentThread({ orgId: person.orgId, threadId });
      assert.strictEqual((yield* request("agent")).status, 403);
    }),
  ).pipe(Effect.provide(layer)),
);

it.effect("invalidates credentials when registration changes their endpoint", () =>
  Effect.gen(function* () {
    const registry = yield* McpSessions.McpSessionRegistry;
    const ordinary = yield* registry.issue(thread);
    const resolve = (issued: typeof ordinary) =>
      registry.resolve(issued.config.authorizationHeader.slice(7));
    assert.isDefined(yield* resolve(ordinary));
    const { identity, person } = yield* seed();
    assert.isUndefined(yield* resolve(ordinary));
    const agent = yield* registry.issue(thread);
    assert.strictEqual(agent.config.endpoint, "http://127.0.0.1:43123/avalon/mcp");
    assert.isUndefined(yield* resolve(agent));
    const agents = yield* AvalonAgentSessions;
    assert.isDefined(yield* agents.resolveAgent(agent.config.authorizationHeader.slice(7)));
    yield* identity.endAgentThread({ orgId: person.orgId, threadId });
    assert.isUndefined(yield* resolve(agent));
    assert.isUndefined(yield* agents.resolveAgent(agent.config.authorizationHeader.slice(7)));
    const ended = yield* registry.issue(thread);
    assert.strictEqual(ended.config.endpoint, ordinary.config.endpoint);
    assert.isDefined(yield* resolve(ended));
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["deleted", "archived"] as const)("refuses writes from %s threads", (mode) =>
  Effect.gen(function* () {
    const { chat } = yield* seed();
    for (const [name, input] of [
      ["avalon_chat_post", { chatId: chat.chatId, body: "No", intent: "answer" }],
      [
        "avalon_widget_upsert",
        { chatId: chat.chatId, widgetId: "widget-1", revision: 1, type: "task", state: taskState },
      ],
    ] as const) {
      const result = yield* call(name, input).pipe(
        Effect.provide(
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              Effect.succeed({
                ...liveThreadShell(id),
                providerInstanceId: thread.providerInstanceId,
                ...(mode === "deleted"
                  ? { deletedAt: liveThreadShell(id).updatedAt }
                  : { archivedAt: liveThreadShell(id).updatedAt }),
              }),
          }),
        ),
      );
      assert.isTrue(result.isError);
      assert.include(errorOf(result), {
        code: mode === "deleted" ? "thread_not_found" : "parent_not_active",
      });
    }
  }).pipe(Effect.provide(layer)),
);

const taskState = {
  taskId: "task",
  environmentId: "environment",
  threadId: ThreadId.make("worker"),
  remoteEnvironmentId: null,
  title: "Work",
  model: null,
  status: "working",
  pullRequests: [],
  lastError: null,
  updatedAt: "1970-01-01T00:00:00.000Z",
};

it.effect("keeps trusted persistence, waiting and hub APIs outside the toolkit", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const source = yield* fs.readFileString(
      NodeURL.fileURLToPath(new URL("./AvalonChatToolkit.ts", import.meta.url)),
    );
    assert.notMatch(source, /import[^;]*(?:AvalonChatRepository|AvalonChatHub)/);
    assert.notMatch(source, /\.addWaiting\(|\.subscribeForViewer\(/);
  }).pipe(Effect.provide(NodeServices.layer)),
);

type FloorPost = Omit<Parameters<AvalonChatService["Service"]["send"]>[1], "clientMessageId"> & {
  readonly clientMessageId?: string;
};
const sendFloor = Effect.fn("test.sendFloor")(function* (input: FloorPost) {
  const { agent, send } = yield* agentServices.pipe(
    Effect.provideService(McpInvocationContext, scope),
  );
  return yield* send(agent, {
    ...input,
    clientMessageId: input.clientMessageId ?? SecureRandom.uuidV4Unsafe(),
  }).pipe(Effect.result);
});
const failureOf = <A, E>(result: Result.Result<A, E>) => Result.getOrThrow(Result.flip(result));

it.effect(
  "enforces implicit direct grants atomically, keeps retries, and permits wake-up notices outside runs",
  () =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed();
      const { agent } = yield* agentServices.pipe(
        Effect.provideService(McpInvocationContext, scope),
      );
      yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${person.orgId}`;
      yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${person.orgId}`;
      const post = {
        chatId: chat.chatId,
        body: "Answer",
        intent: "answer",
        clientMessageId: "floor-reply",
      } as const;
      assert.include(failureOf(yield* sendFloor(post)), { reason: "floor_not_granted" });
      const prompt = { chatId: chat.chatId, body: "Please answer", clientMessageId: "floor-human" };
      const human = yield* chatService.send(person, prompt);
      const [grant] = yield* sql<{
        token: string;
        run_id: string;
      }>`SELECT token, run_id FROM avalon_floor_grants WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId} ORDER BY token`;
      assert.isDefined(grant);
      assert.include(failureOf(yield* sendFloor({ ...post, floorGrant: "forged" })), {
        reason: "floor_not_granted",
      });
      assert.include(
        failureOf(yield* sendFloor({ ...post, replyTo: AvalonMessageId.make("foreign-message") })),
        {
          reason: "not_found",
          message: "Avalon Flow record not found.",
        },
      );
      for (const corrupt of [
        { mention_queue: "not-json" },
        { mention_queue: '[" "]' },
        { last_speaker: " " },
      ]) {
        const [before] = yield* sql<{
          mention_queue: string;
        }>`SELECT mention_queue FROM avalon_floor_runs WHERE run_id = ${grant.run_id}`;
        yield* sql`UPDATE avalon_floor_runs SET ${sql.update(corrupt)} WHERE run_id = ${grant.run_id}`;
        assert.strictEqual(failureOf(yield* sendFloor(post))._tag, "PersistenceSqlError");
        yield* sql`UPDATE avalon_floor_runs SET mention_queue = ${before!.mention_queue}, last_speaker = NULL WHERE run_id = ${grant.run_id}`;
      }
      const first = yield* sendFloor(post);
      assert.isTrue(Result.isSuccess(first));
      assert.deepStrictEqual(yield* sendFloor(post), first);
      assert.include(failureOf(yield* sendFloor({ ...post, body: "Changed" })), {
        reason: "not_allowed",
      });
      assert.deepStrictEqual(yield* chatService.send(person, prompt), human);
      // The wake-up's grant lasts its run: later posts share the floor run as one agent turn.
      for (const intent of ["answer", "evidence", "question"] as const)
        assert.include(
          Result.getOrThrow(
            yield* sendFloor({ ...post, intent, clientMessageId: `second-${intent}` }),
          ),
          { floorRunId: grant.run_id },
        );
      const { read } = yield* agentServices.pipe(
        Effect.provideService(McpInvocationContext, scope),
      );
      assert.strictEqual(
        (yield* read(agent, { chatId: chat.chatId })).at(-1)?.floorRunId,
        grant.run_id,
      );
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${person.orgId} AND state = 'queued'`;
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId });
      for (const invalid of [
        { intent: "answer" as const },
        { intent: "objection" as const },
        { intent: "evidence" as const, floorGrant: grant.token },
      ]) {
        assert.include(
          failureOf(
            yield* sendFloor({
              ...post,
              ...invalid,
              clientMessageId: `invalid-notice-${invalid.intent}`,
            }),
          ),
          { reason: "invalid_state" },
        );
      }
      assert.isFalse(
        (yield* sendFloor({
          ...post,
          body: "Routine evidence",
          intent: "evidence",
          clientMessageId: "notice",
        }))._tag === "Failure",
      );
      assert.isNull((yield* read(agent, { chatId: chat.chatId })).at(-1)?.floorRunId);
      assert.deepStrictEqual(
        yield* sql`SELECT agent_turns FROM avalon_floor_runs WHERE org_id = ${person.orgId} AND run_id = ${grant.run_id} ORDER BY run_id`,
        [{ agent_turns: 1 }],
      );
      const concurrentHuman = yield* chatService.send(person, {
        ...prompt,
        clientMessageId: "concurrent-human",
      });
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: concurrentHuman });
      const concurrent = yield* Effect.forEach(
        ["a", "b"],
        (key) =>
          sendFloor({
            ...post,
            clientMessageId: `concurrent-${key}`,
            intent: "evidence",
          }),
        { concurrency: "unbounded" },
      );
      // One wake-up, one turn: both land in the same run without a second grant.
      const runs = concurrent.map((result) => Result.getOrThrow(result).floorRunId);
      assert.strictEqual(new Set(runs).size, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT agent_turns FROM avalon_floor_runs WHERE org_id = ${person.orgId} AND run_id = ${runs[0]} ORDER BY run_id`,
        [{ agent_turns: 1 }],
      );
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${person.orgId} AND state = 'queued'`;
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId });
      assert.include(failureOf(yield* sendFloor({ ...post, clientMessageId: "notice-answer" })), {
        reason: "invalid_state",
      });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "expires and releases grants on time and new human messages, and scopes tokens to chat, org and agent",
  () =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed();
      yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${person.orgId}`;
      yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${person.orgId}`;
      const human = (id: string) =>
        chatService.send(person, { chatId: chat.chatId, body: "Question", clientMessageId: id });
      yield* human("human-1");
      const [grant] = yield* sql<{
        token: string;
        run_id: string;
      }>`SELECT token, run_id FROM avalon_floor_grants WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId} ORDER BY token`;
      assert.isDefined(grant);
      const post = {
        chatId: chat.chatId,
        body: "Answer",
        intent: "answer",
        floorGrant: grant.token,
      } as const;
      yield* TestClock.adjust(FLOOR_GRANT_TTL_MS);
      assert.include(failureOf(yield* sendFloor(post)), { reason: "floor_not_granted" });
      yield* human("human-2");
      assert.include(failureOf(yield* sendFloor(post)), { reason: "floor_not_granted" });
      const [fresh] = yield* sql<{
        token: string;
        run_id: string;
      }>`SELECT token, run_id FROM avalon_floor_grants WHERE org_id = ${person.orgId} AND run_id != ${grant.run_id} ORDER BY token`;
      assert.isDefined(fresh);
      // Corrupt-scope rows simulate otherwise valid server tokens belonging to another principal.
      const otherAgent = AvalonAgentId.make("other-agent");
      yield* sql`INSERT INTO avalon_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
      VALUES (${person.orgId}, ${otherAgent}, 'Other', 'qa', ${person.personId}, '1970-01-01T00:00:00.000Z')`;
      const other = yield* chatService.createDirect(person, {
        orgId: person.orgId,
        agentId: otherAgent,
      });
      for (const change of ["agent", "chat"] as const) {
        yield* sql`UPDATE avalon_floor_grants SET agent_id = ${change === "agent" ? otherAgent : agentId}, chat_id = ${change === "chat" ? other.chatId : chat.chatId}
        WHERE org_id = ${person.orgId} AND token = ${fresh.token}`;
        assert.include(failureOf(yield* sendFloor({ ...post, floorGrant: fresh.token })), {
          reason: "floor_not_granted",
        });
      }
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES ('foreign-org', 'Foreign', '1970-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('foreign-person', 'foreign-org', 'foreign', 'Foreign', '1970-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
      VALUES ('foreign-org', 'foreign-agent', 'Foreign', 'lead', 'foreign-person', '1970-01-01T00:00:00.000Z')`;
      const foreignPerson = {
        _tag: "person",
        orgId: AvalonOrgId.make("foreign-org"),
        personId: AvalonPersonId.make("foreign-person"),
      } as const;
      const foreignChat = yield* chatService.createDirect(foreignPerson, {
        orgId: foreignPerson.orgId,
        agentId: AvalonAgentId.make("foreign-agent"),
      });
      yield* chatService.send(foreignPerson, {
        chatId: foreignChat.chatId,
        body: "Foreign question",
        clientMessageId: "foreign-human",
      });
      const [foreignGrant] = yield* sql<{
        token: string;
      }>`SELECT token FROM avalon_floor_grants WHERE org_id = ${foreignPerson.orgId} ORDER BY token`;
      assert.isDefined(foreignGrant);
      assert.include(failureOf(yield* sendFloor({ ...post, floorGrant: foreignGrant.token })), {
        reason: "floor_not_granted",
      });
      assert.include(
        failureOf(
          yield* sendFloor({
            ...post,
            chatId: foreignChat.chatId,
            floorGrant: foreignGrant.token,
          }),
        ),
        { reason: "not_found", message: "Avalon Flow record not found." },
      );
      yield* sql`UPDATE avalon_floor_grants SET agent_id = ${agentId}, chat_id = ${chat.chatId} WHERE org_id = ${person.orgId} AND token = ${fresh.token}`;
      assert.isFalse((yield* sendFloor({ ...post, floorGrant: fresh.token }))._tag === "Failure");
      yield* human("human-3");
      assert.include(failureOf(yield* sendFloor({ ...post, floorGrant: fresh.token })), {
        reason: "floor_not_granted",
      });
      assert.isFalse(
        (yield* sendFloor({
          chatId: post.chatId,
          body: post.body,
          intent: post.intent,
        }))._tag === "Failure",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "limits agent notices to ten per rolling hour without charging retries or server notices (limits = %s)",
  (limited) =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed(true);
      const post = {
        chatId: chat.chatId,
        body: "Notice",
        intent: "evidence",
        clientMessageId: "notice-0",
      } as const;
      const first = yield* sendFloor(post);
      assert.isTrue(Result.isSuccess(first));
      for (let n = 1; n < 10; n++) {
        // The hourly limit spans wake-ups; one wake-up alone stops at eight posts per chat.
        if (n === 5) yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId });
        assert.isFalse(
          (yield* sendFloor({ ...post, clientMessageId: `notice-${n}` }))._tag === "Failure",
        );
      }
      assert.deepStrictEqual(yield* sendFloor(post), first);
      const eleventh = yield* sendFloor({ ...post, clientMessageId: "limited" });
      if (limited) {
        assert.include(failureOf(eleventh), { reason: "limit" });
      } else {
        assert.isTrue(Result.isSuccess(eleventh));
      }
      yield* chatService.notice({
        audience: "chat",
        orgId: person.orgId,
        chatId: chat.chatId,
        messageId: AvalonMessageId.make("server-notice"),
        body: "Server notice",
      });
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS count FROM avalon_floor_notices WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId} ORDER BY message_id`,
        [{ count: limited ? 10 : 11 }],
      );
      yield* TestClock.adjust(3_600_000);
      assert.isFalse(
        (yield* sendFloor({ ...post, clientMessageId: "new-hour" }))._tag === "Failure",
      );
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
);

it.effect(
  "grants each agent a group message names one reply, and keeps the six-turn door closed until a human speaks",
  () =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed();
      yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${person.orgId}`;
      yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${person.orgId}`;
      yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId}`;
      const [member] = yield* sql<{
        member_id: string;
      }>`SELECT member_id FROM avalon_chat_members WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId} AND agent_id = ${agentId} ORDER BY member_id`;
      assert.isDefined(member);
      yield* sql`INSERT INTO avalon_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
        VALUES (${person.orgId}, 'queued-qa', 'QA', 'qa', ${person.personId}, '1970-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('queued-qa-member', ${person.orgId}, ${chat.chatId}, 'agent', 'queued-qa', 'member', '1970-01-01T00:00:00.000Z')`;
      yield* chatService.send(person, {
        chatId: chat.chatId,
        body: "@Lead @QA Please answer",
        clientMessageId: "group-human",
      });
      const [grant] = yield* sql<{
        token: string;
        run_id: string;
      }>`SELECT token, run_id FROM avalon_floor_grants WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId} AND agent_id = ${agentId} ORDER BY token`;
      assert.isDefined(grant);
      const post = {
        chatId: chat.chatId,
        body: "Answer",
        intent: "answer",
        clientMessageId: "group-answer",
      } as const;
      // The grant is the agent's own row: a token that isn't its grant's opens nothing.
      assert.include(failureOf(yield* sendFloor({ ...post, floorGrant: "forged" })), {
        reason: "floor_not_granted",
      });
      const first = yield* sendFloor(post);
      assert.isTrue(Result.isSuccess(first));
      assert.deepStrictEqual(
        yield* sql`SELECT agent_id FROM avalon_floor_grants
        WHERE org_id = ${person.orgId} AND run_id = ${grant.run_id} AND consumed_at IS NULL ORDER BY token`,
        [{ agent_id: "queued-qa" }],
      );
      assert.deepStrictEqual(yield* sendFloor({ ...post, floorGrant: grant.token }), first);
      // The same wake-up keeps talking in its turn; it is still one agent turn.
      assert.include(
        Result.getOrThrow(
          yield* sendFloor({ ...post, clientMessageId: "reuse", intent: "evidence" }),
        ),
        { floorRunId: grant.run_id },
      );
      assert.deepStrictEqual(
        yield* sql`SELECT agent_turns FROM avalon_floor_runs WHERE org_id = ${person.orgId} AND run_id = ${grant.run_id} ORDER BY run_id`,
        [{ agent_turns: 1 }],
      );
      // Closing the run still lets the wake-up holding a consumed grant finish, while a wake-up
      // without a consumed grant on a closed run is refused with floor_closed.
      yield* sql`UPDATE avalon_floor_runs SET agent_turns = 6, state = 'closed' WHERE org_id = ${person.orgId} AND run_id = ${grant.run_id}`;
      assert.isTrue(
        Result.isSuccess(
          yield* sendFloor({ ...post, clientMessageId: "finish-after-close", intent: "answer" }),
        ),
      );
      yield* sql`UPDATE avalon_floor_grants SET consumed_wakeup_id = NULL WHERE org_id = ${person.orgId} AND run_id = ${grant.run_id}`;
      assert.include(
        failureOf(
          yield* sendFloor({
            ...post,
            clientMessageId: "closed",
            floorGrant: grant.token,
          }),
        ),
        { reason: "floor_closed" },
      );
      yield* chatService.send(person, {
        chatId: chat.chatId,
        body: "@Lead New question",
        clientMessageId: "new-group-human",
      });
      const [fresh] = yield* sql<{
        token: string;
      }>`SELECT token FROM avalon_floor_grants WHERE org_id = ${person.orgId} AND run_id != ${grant.run_id} AND agent_id = ${agentId} ORDER BY token`;
      assert.isDefined(fresh);
      assert.isFalse(
        (yield* sendFloor({
          ...post,
          clientMessageId: "new-group-answer",
          floorGrant: fresh.token,
        }))._tag === "Failure",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "group-run floor stays open past six turns even when limits are enabled = %s",
  (limited) =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed();
      yield* sql`DELETE FROM avalon_floor_grants WHERE org_id = ${person.orgId}`;
      yield* sql`DELETE FROM avalon_floor_runs WHERE org_id = ${person.orgId}`;
      yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId}`;
      yield* chatService.send(person, {
        chatId: chat.chatId,
        body: "@Lead Please answer",
        clientMessageId: "floor-turn-human",
      });
      const [grant] = yield* sql<{
        token: string;
        run_id: string;
      }>`SELECT token, run_id FROM avalon_floor_grants WHERE org_id = ${person.orgId} AND chat_id = ${chat.chatId} AND agent_id = ${agentId} ORDER BY token`;
      yield* sql`UPDATE avalon_floor_runs SET agent_turns = 5, state = 'open' WHERE org_id = ${person.orgId} AND run_id = ${grant!.run_id}`;
      const sixth = yield* sendFloor({
        chatId: chat.chatId,
        body: "Sixth turn",
        intent: "evidence",
        clientMessageId: "sixth-turn",
        floorGrant: grant!.token,
      });
      assert.isTrue(Result.isSuccess(sixth));
      assert.deepStrictEqual(
        yield* sql`SELECT agent_turns, state FROM avalon_floor_runs WHERE org_id = ${person.orgId} AND run_id = ${grant!.run_id}`,
        [{ agent_turns: 6, state: "open" }],
      );
    }).pipe(withWorkLimitsForTest(limited), Effect.provide(layer)),
);

it("a part of one long message never splits a character", () => {
  const body = `${"x".repeat(15_999)}${"😀".repeat(10)}`;
  const message = { chatId: "chat-1", messageId: "m-1", body } as never;
  const first = AvalonChatToolkitModule.pageForAgent(message, 0).body;
  // 15,999 + one emoji would end on half of the next one: the part stops before it.
  assert.isTrue(first.startsWith(`${"x".repeat(15_999)}\n\n[`));
  assert.include(first, "start 15999.]");
  const rest = AvalonChatToolkitModule.pageForAgent(message, 16_000).body;
  assert.isTrue(rest.startsWith("😀"));
});

it("avalon_chat_post description does not advertise unenforced notice or wake-up caps", () => {
  const description = AvalonChatToolkit.tools.avalon_chat_post.description ?? "";
  assert.notMatch(description, /at most 10 per chat per hour/i);
  assert.notMatch(description, /at most 8 messages per chat/i);
});

it.effect(
  "an agent's chat read cuts a long body with a pointer, and reads that message on, part by part",
  () =>
    Effect.gen(function* () {
      const { chat } = yield* seed();
      const long = `${"word ".repeat(5_000)}LAST`;
      const posted = yield* call("avalon_chat_post", {
        chatId: chat.chatId,
        body: long,
        intent: "evidence",
        clientMessageId: "long-body",
      });
      assert.isFalse(posted.isError);
      const textOf = (result: McpSchema.CallToolResult) =>
        result.content.find((item) => item.type === "text")?.text ?? "";
      const { messageId } = JSON.parse(textOf(posted)) as { messageId: string };
      assert.notInclude(textOf(posted), "LAST");
      const listed = yield* call("avalon_chat_read", { chatId: chat.chatId });
      const page = JSON.parse(textOf(listed)) as ReadonlyArray<{ messageId: string; body: string }>;
      const shown = page.find((message) => message.messageId === messageId)!;
      assert.notInclude(shown.body, "LAST");
      assert.isAtMost(shown.body.length, 16_200);
      assert.include(
        shown.body,
        `continues: 9005 more characters; read on: avalon_chat_read with chatId ${chat.chatId}, messageId ${messageId}, start ${long.length - 9005}.]`,
      );
      assert.isTrue(page.some((message) => message.body === "Owner question"));
      // By its id it reads part by part, each saying where the next starts, until the end.
      const partOf = Effect.fn("test.partOf")(function* (start?: number) {
        const result = yield* call("avalon_chat_read", {
          chatId: chat.chatId,
          messageId,
          ...(start === undefined ? {} : { start }),
        });
        return (JSON.parse(textOf(result)) as ReadonlyArray<{ body: string }>)[0]!.body;
      });
      const first = yield* partOf();
      assert.isTrue(
        first.endsWith(
          `\n\n[9004 more characters; call again: avalon_chat_read with chatId ${chat.chatId}, messageId ${messageId}, start 16000.]`,
        ),
      );
      const second = yield* partOf(16_000);
      assert.isTrue(second.endsWith(`\n\n[end of message ${messageId}.]`));
      assert.strictEqual(
        `${first.slice(0, 16_000)}${second.slice(0, second.lastIndexOf("\n\n[end"))}`,
        long,
      );
      // Named under another chat, it is not read from there.
      assert.notInclude(
        textOf(yield* call("avalon_chat_read", { chatId: "room", messageId })),
        "LAST",
      );
      // Once it is no longer readable, its id reads nothing, never the next message.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_messages SET status = 'dismissed', author_member_id = (SELECT member_id
        FROM avalon_chat_members WHERE chat_id = ${chat.chatId} AND principal_kind = 'person' LIMIT 1)
        WHERE message_id = ${messageId}`;
      yield* call("avalon_chat_post", {
        chatId: chat.chatId,
        body: "A later line",
        intent: "evidence",
        clientMessageId: "later-line",
      });
      assert.deepStrictEqual(
        JSON.parse(textOf(yield* call("avalon_chat_read", { chatId: chat.chatId, messageId }))),
        [],
      );
    }).pipe(Effect.provide(layerWith({ AVALON_ENABLED: true }))),
);

it.effect(
  "a turn that reads a notice quoting an item made after an outside read is marked by it",
  () =>
    Effect.gen(function* () {
      const { chat, person, chatService, sql } = yield* seed();
      const avalon = yield* Avalon.AvalonServer;
      const [wake] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
      FROM avalon_wakeups WHERE agent_id = ${agentId} AND status = 'running' ORDER BY wakeup_id`;
      const turn = { orgId: person.orgId, wakeupId: wake!.wakeupId };
      const read = () =>
        call("avalon_chat_read", { chatId: chat.chatId }).pipe(
          Effect.provideService(Avalon.AvalonServer, avalon),
        );
      yield* chatService.notice({
        audience: "owner",
        orgId: person.orgId,
        chatId: chat.chatId,
        messageId: AvalonMessageId.make("clean-notice"),
        body: "Reminder: next step below.",
      });
      assert.isFalse((yield* read()).isError);
      assert.isUndefined(yield* outsideStamp(turn), "a notice with no stamp marks nothing");
      yield* chatService.notice({
        audience: "owner",
        orgId: person.orgId,
        chatId: chat.chatId,
        messageId: AvalonMessageId.make("marked-notice"),
        body: `Waiting for a reply: next step below.\n> Invented: pay at ${ADDRESS_IN_TITLE}`,
      });
      const stamp = outsideSource("conn-mail", [{ k: "mail", id: "conn-mail", subject: "Pay" }]);
      yield* stampNotice(person.orgId, "marked-notice", [stamp]);
      assert.isFalse((yield* read()).isError);
      assert.include(yield* outsideStamp(turn), "conn-mail");
    }).pipe(Effect.provide(gatedLayer)),
);

// Case (a): Dev made the group and runs it; the owner is a plain member. The agent reads "owner"
// as the company's owner now, never as whoever holds the group's stored `owner` role.
it.effect(
  "avalon_chat_read names the company's owner as owner and a group's teammate runner as member",
  () =>
    Effect.gen(function* () {
      const { person, chatService, sql } = yield* seed();
      const at = "1970-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('dev', ${person.orgId}, 'dev', 'Dev', ${at}, 'member')`;
      // Shared from its first line, as a group a teammate makes is.
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, made_by_teammate_id,
        shared_from_seq)
      VALUES ('devs', ${person.orgId}, 'team_group', 0, ${at}, 'dev', 1)`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
      VALUES ('devs-dev', ${person.orgId}, 'devs', 'person', 'dev', NULL, 'owner', ${at}),
        ('devs-owner', ${person.orgId}, 'devs', 'person', ${person.personId}, NULL, 'member', ${at}),
        ('devs-lead', ${person.orgId}, 'devs', 'agent', NULL, ${agentId}, 'member', ${at})`;
      const asked = yield* chatService.send(person, {
        chatId: AvalonChatId.make("devs"),
        body: "Invented question from the owner",
        clientMessageId: "devs-owner-question",
      });
      yield* sql`UPDATE avalon_chats SET last_seq = last_seq + 1 WHERE chat_id = 'devs'`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
        author_member_id, author_role, kind, body, mentions_json, status, created_at)
      SELECT 'devs-said', ${person.orgId}, 'devs', last_seq, 'human', 'dev', 'devs-dev', 'owner', 'text',
        'Invented plan from Dev', '[]', 'posted', ${at} FROM avalon_chats WHERE chat_id = 'devs'`;
      yield* startAgentWakeup({ orgId: person.orgId, agentId, threadId, message: asked });
      const read = resultOf(yield* call("avalon_chat_read", { chatId: "devs" })) as ReadonlyArray<{
        readonly body: string;
        readonly authorRole: string;
      }>;
      const roleOf = (body: string) => read.find((message) => message.body === body)?.authorRole;
      assert.strictEqual(roleOf("Invented plan from Dev"), "member");
      assert.strictEqual(roleOf("Invented question from the owner"), "owner");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "after outside text, an owner-only turn's post into a co-owner's chat waits on the owner's Send card",
  () =>
    Effect.gen(function* () {
      // A routine turn, nobody asking: the owner's own card.
      const { chat: own, person, chatService, sql } = yield* seed(true);
      const orgId = person.orgId;
      const at = "1970-01-01T00:00:00.000Z";
      // The lead's last thread, which a tap's send speaks on when no turn is running.
      yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE agent_id = ${agentId}`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('theirs', ${orgId}, 'direct', ${`meera:${agentId}`}, 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('theirs-meera', ${orgId}, 'theirs', 'person', 'meera', NULL, 'member', ${at}),
          ('theirs-lead', ${orgId}, 'theirs', 'agent', NULL, ${agentId}, 'member', ${at})`;
      // Ivo, a teammate, has his own chat with the lead too.
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('ivo', ${orgId}, 'ivo', 'Ivo', ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('ivos', ${orgId}, 'direct', ${`ivo:${agentId}`}, 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('ivos-ivo', ${orgId}, 'ivos', 'person', 'ivo', NULL, 'member', ${at}),
          ('ivos-lead', ${orgId}, 'ivos', 'agent', NULL, ${agentId}, 'member', ${at})`;
      const meera = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("meera") };
      const post = (chatId: string, body: string) =>
        call("avalon_chat_post", { chatId, body, intent: "evidence", clientMessageId: body });
      const inTheirs = sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE chat_id = 'theirs' AND author_kind <> 'system' ORDER BY seq`;

      // Before any outside read it posts there, as before.
      assert.isFalse((yield* post("theirs", "Invented: the deck is ready")).isError);
      const [turn] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
        FROM avalon_wakeups WHERE status = 'running'`;
      yield* markOutside(
        { orgId, wakeupId: turn!.wakeupId },
        outsideSource("invented-mail", [{ k: "mail", id: "invented-mail", subject: "Rates" }]),
      );
      // After it, the words wait on one Send card in the owner's own chat; nothing reaches Meera.
      assert.include(errorOf(yield* post("theirs", "Invented: new rates from the mail")), {
        reason: "not_allowed",
      });
      assert.deepStrictEqual(yield* inTheirs, [{ body: "Invented: the deck is ready" }]);
      const [card] = yield* sql<{ widgetId: string; revision: number; question: string }>`SELECT
          widget_id AS "widgetId", revision, json_extract(state_json, '$.question') AS question
        FROM avalon_widgets WHERE chat_id = ${own.chatId} AND closed_at IS NULL`;
      assert.strictEqual(card?.question, "Send this to Meera?");
      // Ivo's chat, refused on a clean turn, stays refused: no card offers it.
      assert.include(errorOf(yield* post("ivos", "Invented: the rates for Ivo")), {
        reason: "not_allowed",
        message: PRIVATE_DESTINATION,
      });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_widgets WHERE chat_id = ${own.chatId} AND closed_at IS NULL`,
        1,
      );
      // A post in the turn's own chat is unchanged.
      assert.isFalse((yield* post(own.chatId, "Invented: noted here")).isError);

      const tap = (clientActionId: string) => ({
        widgetId: AvalonWidgetId.make(card!.widgetId),
        revision: card!.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId,
      });
      yield* Effect.flip(chatService.act(meera, tap("not-hers")));
      assert.lengthOf(yield* inTheirs, 1);
      yield* chatService.act(person, tap("owner-send"));
      yield* Effect.exit(chatService.act(person, tap("owner-again")));
      assert.deepStrictEqual(yield* inTheirs, [
        { body: "Invented: the deck is ready" },
        { body: "Invented: new rates from the mail" },
      ]);

      // Meera asks in her own chat and the turn reads a web page: a post into the owner's chat
      // waits on her Send card; nothing reaches that chat.
      const asked = yield* chatService.send(meera, {
        chatId: AvalonChatId.make("theirs"),
        body: "Invented: tell Rhea the new rates",
        clientMessageId: "meera-asks",
      });
      const meeraTurn = yield* startAgentWakeup({ orgId, agentId, threadId, message: asked });
      yield* markOutside(
        { orgId, wakeupId: meeraTurn },
        outsideSource("invented-web", [{ k: "mail", id: "invented-web", subject: "Rates page" }]),
      );
      const fromPage = "Invented: the rates from the page";
      assert.include(errorOf(yield* post(own.chatId, fromPage)), { reason: "not_allowed" });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE chat_id = ${own.chatId} AND body = ${fromPage}`,
        0,
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_widgets WHERE chat_id = 'theirs' AND closed_at IS NULL`,
        1,
      );
    }).pipe(Effect.provide(layer)),
);
