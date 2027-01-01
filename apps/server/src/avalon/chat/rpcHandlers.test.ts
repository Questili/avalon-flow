import * as NodeURL from "node:url";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonHostDependencies } from "../lead/layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Hub from "./AvalonChatHub.ts";
import * as Service from "./AvalonChatService.ts";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import {
  type AuthEnvironmentScope,
  AuthSettingsWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
  AuthStandardClientScopes,
} from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AvalonChatError,
  type AvalonChatsSubscribeInput,
  avalonInboxGroupFaces,
  AvalonMemberId,
  AvalonPersonId,
  AvalonTaskCardState,
  AvalonWidgetId,
  AvalonWaitingId,
  AvalonAgentId,
  AvalonWakeupId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import {
  avalonAccessAllows,
  avalonRpcAccess,
  AvalonChatAndBudgetRpcs,
  AvalonRpcs,
} from "@t3tools/contracts/avalonRpcs";
import { AuthSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RpcScopeAuthorization, WsRpcGroup, WS_METHODS } from "@t3tools/contracts/rpc";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Schema from "effect/Schema";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcServer from "effect/rpc/RpcServer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as Avalon from "../layer.ts";
import * as Chat from "./layer.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";
import { AvalonChatService } from "./AvalonChatService.ts";
import * as Repository from "./AvalonChatRepository.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import { decodeAvalonAfterAccess, makeAvalonHandlers } from "../rpcHandlers.ts";
import { makeInboxResume } from "./inboxResume.ts";

const decodeTaskState = Schema.decodeEffect(AvalonTaskCardState);

const session = {
  sessionId: AuthSessionId.make("owner-session"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const configured = ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }));
const root = Avalon.layer.pipe(
  Layer.provideMerge(avalonHostDependencies),
  Layer.provideMerge(Chat.layer),
  Layer.provide(configured),
);
const probe = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<RpcGroup.Rpcs<typeof WsRpcGroup>["_tag"], typeof WS_METHODS.serverProbe> =>
      tag !== WS_METHODS.serverProbe,
  ),
);
const group = RpcGroup.make(...AvalonChatAndBudgetRpcs, ...probe.requests.values()).middleware(
  RpcScopeAuthorization,
);
const seed = Effect.gen(function* () {
  const context = yield* Effect.context<
    AvalonIdentity | AvalonChatService | Repository.AvalonChatRepository | Hub.AvalonChatHub
  >();
  const identity = Context.get(context, AvalonIdentity);
  const chat = Context.get(context, AvalonChatService);
  const repo = Context.get(context, Repository.AvalonChatRepository);
  yield* pairSession(session.sessionId);
  const person = (yield* identity.resolve(session))[0];
  assert.isDefined(person);
  const agentId = AvalonAgentId.make("lead");
  yield* repo.insertAgent({
    ...person,
    agentId,
    ownerPersonId: person.personId,
    displayName: "Lead",
    role: "lead",
    createdAt: "1970-01-01T00:00:00.000Z",
  });
  const direct = yield* chat.createDirect(person, { ...person, agentId });
  return { identity, chat, repo, person, direct, context, agentId };
});

// A client that sends whatever it is handed, as a raw socket can.
const rawGroup = RpcGroup.make(
  ...Array.from(group.requests.values(), (rpc) => rpc.setPayload(Schema.Unknown)),
);
/** A real socket server built as `ws.ts` builds it, and a raw client on it. */
const serveRaw = (
  handlers: Effect.Success<ReturnType<typeof makeAvalonHandlers>>,
  scopes: ReadonlyArray<AuthEnvironmentScope> = AuthStandardClientScopes,
) =>
  Effect.gen(function* () {
    const wire = decodeAvalonAfterAccess(group);
    const route = Layer.effectDiscard(
      Effect.gen(function* () {
        const router = yield* HttpRouter.HttpRouter;
        yield* router.add("GET", "/ws", yield* RpcServer.toHttpEffectWebsocket(wire));
      }),
    ).pipe(
      Layer.provide(wire.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) })),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(RpcAuthorization.layer(scopes)),
    );
    const server = yield* Layer.build(
      HttpRouter.serve(route, { disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    );
    const address = Context.get(server, HttpServer.HttpServer).address;
    if (address._tag === "UnixPathAddress") return assert.fail("Expected an internet socket");
    const transport = yield* Layer.build(
      RpcClient.layerProtocolSocket({ retryTransientErrors: false }).pipe(
        Layer.provide(NodeSocket.layerWebSocket(`ws://127.0.0.1:${address.port}/ws`)),
        Layer.provide(RpcSerialization.layerJson),
      ),
    );
    return yield* RpcClient.make(rawGroup).pipe(Effect.provide(transport));
  });

it.effect("the directory shows members the public company name after each save", () =>
  Effect.gen(function* () {
    const { person, repo, direct } = yield* seed;
    const { orgId } = person;
    const personId = AvalonPersonId.make("reader");
    const sessionId = AuthSessionId.make("reader-session");
    yield* repo.insertPerson({
      orgId,
      personId,
      handle: "reader",
      displayName: "Reader",
      githubLogin: null,
      createdAt: direct.createdAt,
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${sessionId}, ${orgId}, ${personId}, 0)`;
    const owner = yield* makeAvalonHandlers(session);
    const member = yield* makeAvalonHandlers({
      ...session,
      sessionId,
      scopes: [AuthAvalonChatScope],
    });
    const directory = member["avalon.orgs.list"]();
    assert.strictEqual((yield* directory).orgs[0]?.name, "Avalon Flow");
    const saved = yield* owner["avalon.work.setCompanyProfile"]({
      orgId,
      rev: 0,
      legalName: "North Mill Ltd",
      address: "Private address",
    });
    assert.isTrue(yield* Effect.isFailure(member["avalon.work.companyProfile"]({ orgId })));
    const listed = yield* directory;
    assert.strictEqual(listed.orgs[0]?.name, "North Mill Ltd");
    assert.notInclude(JSON.stringify(listed), "Private address");
    yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
      VALUES (${orgId}, ${personId}, 'company', ${person.personId}, 0)`;
    yield* member["avalon.work.setCompanyProfile"]({ orgId, rev: saved.rev, tradeName: "Mill" });
    assert.strictEqual((yield* directory).orgs[0]?.name, "Mill");
    assert.strictEqual((yield* owner["avalon.orgs.list"]()).orgs[0]?.name, "Mill");
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("refuses bad input plainly over the wire, and only after the access check", () =>
  Effect.gen(function* () {
    const { direct, person } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('meera', ${person.orgId}, 'meera', 'Meera', '1970-01-01T00:00:00.000Z', 'member')`;
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const asMember = Effect.provideService(Avalon.AvalonServer, {
      ...avalon,
      services: Option.some(
        Context.add(services, AvalonIdentity, {
          ...identity,
          resolve: () =>
            Effect.succeed([
              { _tag: "person", orgId: person.orgId, personId: AvalonPersonId.make("meera") },
            ]),
        }),
      ),
    });
    const owner = yield* serveRaw(yield* makeAvalonHandlers(session));
    const member = yield* serveRaw(yield* makeAvalonHandlers(session).pipe(asMember));
    // Each is a typed refusal the client decodes, never a `Die` naming the schema's keys.
    const refusal = (exit: Exit.Exit<unknown, unknown>) => {
      if (Exit.isSuccess(exit)) return assert.fail("Expected a refusal");
      const failure = Cause.findErrorOption(exit.cause);
      if (Option.isNone(failure))
        return assert.fail(`Expected a typed error: ${Cause.pretty(exit.cause)}`);
      return failure.value;
    };
    const unreadable = {
      _tag: "EnvironmentAuthorizationError",
      message: "Avalon Flow couldn't read that request.",
    };
    for (const client of [owner, member]) {
      const exits = yield* Effect.all([
        Effect.exit(client["avalon.leads.list"]({})),
        Effect.exit(
          client["avalon.messages.send"]({
            chatId: direct.chatId,
            clientMessageId: "bad",
            body: 42,
          }),
        ),
        Effect.exit(
          client["avalon.chat.history"]({ chatId: direct.chatId, beforeSeq: 0, limit: 10 }),
        ),
      ]);
      for (const exit of exits) assert.include(refusal(exit), unreadable);
      const stream = client["avalon.chat.subscribe"]({ chatId: direct.chatId, afterSeq: "x" });
      assert.include(refusal(yield* Effect.exit(Stream.runHead(stream))), unreadable);
    }
    // A call its caller may not make, by role or by scope, gets the same refusal whatever its payload.
    const unscoped = yield* serveRaw(yield* makeAvalonHandlers(session), [
      AuthOrchestrationReadScope,
    ]);
    for (const [client, message] of [
      [member, "Only an owner can do that."],
      [unscoped, undefined],
    ] as const) {
      const malformed = refusal(yield* Effect.exit(client["avalon.budget.get"]({})));
      const wellFormed = refusal(
        yield* Effect.exit(client["avalon.budget.get"]({ orgId: person.orgId })),
      );
      assert.deepStrictEqual(malformed, wellFormed);
      assert.include(wellFormed, { _tag: "EnvironmentAuthorizationError" });
      if (message === undefined) assert.notInclude(wellFormed, unreadable);
      else assert.include(wellFormed, { message });
    }
    const hits = sql`SELECT rule, attempted, place, person_id FROM avalon_gate_hits ORDER BY rowid`;
    const expectedHit = {
      rule: "role",
      attempted: "avalon.budget.get",
      place: "member",
      person_id: "meera",
    };
    assert.deepStrictEqual(yield* hits, [expectedHit, expectedHit]);
    // Valid calls answer as they always have.
    assert.isArray((yield* owner["avalon.leads.list"]({ orgId: person.orgId })).leads);
    assert.deepStrictEqual(yield* hits, [expectedHit, expectedHit]);
    const sent = yield* owner["avalon.messages.send"]({
      chatId: direct.chatId,
      clientMessageId: "good",
      body: "Hello",
    });
    assert.strictEqual(sent.body, "Hello");
    const history = yield* owner["avalon.chat.history"]({
      chatId: direct.chatId,
      beforeSeq: sent.seq + 1,
      limit: 10,
    });
    assert.deepStrictEqual(
      history.messages.map((message) => message.body),
      ["Hello"],
    );
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

type Refused =
  | Effect.Effect<unknown, EnvironmentAuthorizationError>
  | Stream.Stream<unknown, EnvironmentAuthorizationError>;
it.effect("reads no part of a denied request's payload, unary or streamed", () =>
  Effect.gen(function* () {
    const { person } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('meera', ${person.orgId}, 'meera', 'Meera', '1970-01-01T00:00:00.000Z', 'member')`;
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const handlers = (yield* makeAvalonHandlers(session).pipe(
      Effect.provideService(Avalon.AvalonServer, {
        ...avalon,
        services: Option.some(
          Context.add(services, AvalonIdentity, {
            ...identity,
            resolve: () =>
              Effect.succeed([
                { _tag: "person", orgId: person.orgId, personId: AvalonPersonId.make("meera") },
              ]),
          }),
        ),
      }),
    )) as unknown as Record<string, (payload: unknown, options: unknown) => Refused>;
    let reads = 0;
    const spy = new Proxy(
      {},
      {
        get: () => void reads++,
        has: () => (reads++, false),
        ownKeys: () => (reads++, []),
        getOwnPropertyDescriptor: () => void reads++,
        getPrototypeOf: () => (reads++, Object.prototype),
      },
    );
    // As the socket hands them over: the payload undecoded.
    const options = { rpc: { payloadSchema: Schema.Unknown } };
    const denied = Object.keys(handlers).filter(
      (tag) => !avalonAccessAllows("member", avalonRpcAccess(tag) ?? "org_owner"),
    );
    let streams = 0;
    for (const tag of denied) {
      const result = handlers[tag]!(spy, options);
      const exit = Stream.isStream(result)
        ? (streams++, yield* Effect.exit(Stream.runHead(result)))
        : yield* Effect.exit(result);
      assert.isTrue(Exit.isFailure(exit), tag);
      assert.strictEqual(reads, 0, `${tag} read its payload before refusing`);
    }
    assert.isAbove(streams, 0);
    assert.isAbove(denied.length, streams);
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("serves real WS sends, subscriptions and afterSeq resume with org isolation", () =>
  Effect.gen(function* () {
    const { direct, repo, chat, person } = yield* seed;
    const threadId = ThreadId.make("registered-through-runner");
    const runnerConsumer = Context.get(
      Option.getOrThrow((yield* Avalon.AvalonServer).services),
      AvalonIdentity,
    ).registerAgentThread;
    const toolConsumer = Context.get(
      Option.getOrThrow((yield* Avalon.AvalonServer).services),
      AvalonIdentity,
    ).isAgentThread;
    assert.isFalse(toolConsumer(threadId));
    yield* runnerConsumer({ ...person, agentId: AvalonAgentId.make("lead"), threadId });
    assert.isTrue(toolConsumer(threadId));
    const handlers = yield* makeAvalonHandlers(session);
    const serverHandlers = group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) });
    const route = Layer.effectDiscard(
      Effect.gen(function* () {
        const router = yield* HttpRouter.HttpRouter;
        const effect = yield* RpcServer.toHttpEffectWebsocket(group);
        yield* router.add("GET", "/ws", effect);
      }),
    ).pipe(
      Layer.provide(serverHandlers),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(RpcAuthorization.layer(AuthStandardClientScopes)),
    );
    const server = yield* Layer.build(
      HttpRouter.serve(route, { disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
      ),
    );
    const address = Context.get(server, HttpServer.HttpServer).address;
    if (address._tag === "UnixPathAddress") return assert.fail("Expected an internet socket");
    const transport = yield* Layer.build(
      RpcClient.layerProtocolSocket({ retryTransientErrors: false }).pipe(
        Layer.provide(NodeSocket.layerWebSocket(`ws://127.0.0.1:${address.port}/ws`)),
        Layer.provide(RpcSerialization.layerJson),
      ),
    );
    const client = yield* RpcClient.make(group).pipe(Effect.provide(transport));
    assert.deepStrictEqual(yield* client["server.probe"]({}), {});
    const forged = {
      chatId: direct.chatId,
      clientMessageId: "first",
      body: "Hello",
      author: { _tag: "system" },
    };
    const first = yield* client["avalon.messages.send"](forged);
    assert.strictEqual(first.clientMessageId, "first");
    assert.include(first.author, { _tag: "human", personId: person.personId });
    const events = yield* Stream.toQueue(
      client["avalon.chat.subscribe"]({ chatId: direct.chatId, afterSeq: 0 }),
      { capacity: "unbounded" },
    );
    const backlog = yield* Queue.take(events);
    assert.include(backlog, { _tag: "backlog", lastSeq: 1 });
    if (backlog._tag === "backlog") assert.deepStrictEqual(backlog.messages, [first]);
    const next = yield* client["avalon.messages.send"]({
      chatId: direct.chatId,
      clientMessageId: "next",
      body: "Live",
    });
    assert.deepStrictEqual(yield* Queue.take(events), { _tag: "message", message: next });
    const resumed = Option.getOrThrow(
      yield* Stream.runHead(
        client["avalon.chat.subscribe"]({ chatId: direct.chatId, afterSeq: first.seq }),
      ),
    );
    assert.include(resumed, { _tag: "backlog", lastSeq: 2 });
    if (resumed._tag === "backlog") assert.deepStrictEqual(resumed.messages, [next]);
    const list = Option.getOrThrow(
      yield* Stream.runHead(client["avalon.chats.subscribe"]({ resumeFrom: null })),
    );
    assert.strictEqual(list._tag, "snapshot");
    if (list._tag === "snapshot") assert.strictEqual(list.chats[0]?.lastSeq, 2);
    const foreignOrg = AvalonOrgId.make("foreign");
    const foreignChat = AvalonChatId.make("foreign-chat");
    yield* repo.insertOrg({ orgId: foreignOrg, name: "Other", createdAt: direct.createdAt });
    yield* repo.createChat({
      ...direct,
      orgId: foreignOrg,
      chatId: foreignChat,
      kind: "project_group",
      directKey: null,
    });
    const foreignPerson = {
      _tag: "person" as const,
      orgId: foreignOrg,
      personId: AvalonPersonId.make("foreign-person"),
    };
    yield* repo.insertPerson({
      ...foreignPerson,
      handle: "foreign",
      displayName: "Other",
      githubLogin: null,
      createdAt: direct.createdAt,
    });
    yield* repo.addMember({
      ...foreignPerson,
      chatId: foreignChat,
      memberId: AvalonMemberId.make("foreign-member"),
      principal: foreignPerson,
      role: "owner",
      joinedAt: direct.createdAt,
      leftAt: null,
      mutedUntil: null,
    });
    const foreignAgentId = AvalonAgentId.make("foreign-agent");
    yield* repo.insertAgent({
      ...foreignPerson,
      agentId: foreignAgentId,
      displayName: "Other lead",
      role: "lead",
      ownerPersonId: foreignPerson.personId,
      createdAt: direct.createdAt,
    });
    const foreignMessage = yield* chat.send(foreignPerson, {
      chatId: foreignChat,
      clientMessageId: "foreign-message",
      body: "Private",
    });
    const foreignWidget = {
      ...foreignPerson,
      widgetId: AvalonWidgetId.make("foreign-widget"),
      messageId: foreignMessage.messageId,
      widgetClass: "native" as const,
      revision: 1,
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: direct.createdAt,
      chatId: foreignChat,
      type: "task" as const,
      state: yield* decodeTaskState({
        taskId: "task",
        environmentId: "environment",
        threadId,
        remoteEnvironmentId: null,
        title: "Private",
        model: null,
        status: "working",
        pullRequests: [],
        lastError: null,
        updatedAt: direct.createdAt,
      }),
    };
    yield* repo.insertWidget({ ...foreignWidget, audience: "chat" });
    const orgs = yield* client["avalon.orgs.list"]({});
    assert.deepStrictEqual(
      orgs.orgs.map(({ orgId }) => orgId),
      [person.orgId],
    );
    assert.deepStrictEqual(orgs.orgs[0]?.agents, [
      { agentId: AvalonAgentId.make("lead"), displayName: "Lead", retired: false },
    ]);
    const denials = [
      [
        "avalon.chats.subscribe",
        Stream.runHead(client["avalon.chats.subscribe"]({ orgId: foreignOrg, resumeFrom: null })),
      ],
      [
        "avalon.chats.createDirect",
        client["avalon.chats.createDirect"]({
          orgId: foreignOrg,
          agentId: AvalonAgentId.make("lead"),
        }),
      ],
      [
        "avalon.chats.createDirect/agent",
        client["avalon.chats.createDirect"]({ orgId: person.orgId, agentId: foreignAgentId }),
      ],
      [
        "avalon.chat.subscribe",
        Stream.runHead(client["avalon.chat.subscribe"]({ chatId: foreignChat })),
      ],
      [
        "avalon.chat.history",
        client["avalon.chat.history"]({ chatId: foreignChat, beforeSeq: 100, limit: 100 }),
      ],
      [
        "avalon.messages.retry/chat",
        client["avalon.messages.retry"]({
          chatId: foreignChat,
          noticeId: foreignMessage.messageId,
          wakeupId: AvalonWakeupId.make("other-tenant"),
        }),
      ],
      [
        "avalon.messages.send/chat",
        client["avalon.messages.send"]({
          chatId: foreignChat,
          body: "No",
          clientMessageId: "denied",
        }),
      ],
      [
        "avalon.messages.send/message",
        client["avalon.messages.send"]({
          chatId: direct.chatId,
          body: "No",
          clientMessageId: "foreign-reply",
          replyTo: foreignMessage.messageId,
        }),
      ],
      [
        "avalon.messages.markRead",
        client["avalon.messages.markRead"]({ chatId: foreignChat, seq: 1 }),
      ],
      [
        "avalon.widgets.act",
        client["avalon.widgets.act"]({
          widgetId: foreignWidget.widgetId,
          revision: 1,
          actionId: "open",
          clientActionId: "denied",
        }),
      ],
    ] as const;
    for (const [method, request] of denials)
      assert.include(
        yield* request.pipe(Effect.flip),
        { reason: "not_found", message: "Avalon Flow record not found." },
        method,
      );
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_agents SET retired_at = ${direct.createdAt} WHERE org_id = ${person.orgId} AND agent_id = 'lead'`;
    assert.deepStrictEqual((yield* client["avalon.orgs.list"]({})).orgs[0]?.agents, [
      { agentId: AvalonAgentId.make("lead"), displayName: "Lead", retired: true },
    ]);
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "subscribes before the resume read, deduplicates a concurrent send, then emits live",
  () =>
    Effect.gen(function* () {
      const { chat, repo, person, direct, context } = yield* seed;
      const subscribed = yield* Deferred.make<void>();
      const historyStarted = yield* Deferred.make<void>();
      const releaseHistory = yield* Deferred.make<void>();
      const hub = Context.get(context, Hub.AvalonChatHub);
      const interceptedRepo = {
        ...repo,
        resume: (input: Parameters<typeof repo.resume>[0]) =>
          Deferred.succeed(historyStarted, undefined).pipe(
            Effect.andThen(Deferred.await(releaseHistory)),
            Effect.andThen(repo.resume(input)),
          ),
      };
      const service = yield* AvalonChatService.pipe(
        Effect.provide(
          Layer.fresh(Service.layer).pipe(
            Layer.provide(Layer.succeed(Repository.AvalonChatRepository, interceptedRepo)),
            Layer.provide(
              Layer.succeed(Hub.AvalonChatHub, {
                ...hub,
                subscribeForViewer: (viewer) =>
                  hub
                    .subscribeForViewer(viewer)
                    .pipe(Effect.tap(() => Deferred.succeed(subscribed, undefined))),
              }),
            ),
          ),
        ),
      );
      assert.notStrictEqual(service, chat);
      const events = yield* Stream.toQueue(
        service.subscribe(person, { chatId: direct.chatId, afterSeq: 0 }),
        { capacity: "unbounded" },
      );
      yield* Deferred.await(historyStarted);
      assert.isTrue(yield* Deferred.isDone(subscribed));
      const concurrent = yield* chat.send(person, {
        chatId: direct.chatId,
        body: "During read",
        clientMessageId: "concurrent",
      });
      yield* Deferred.succeed(releaseHistory, undefined);
      const backlog = yield* Queue.take(events);
      assert.strictEqual(backlog._tag, "backlog");
      if (backlog._tag === "backlog") assert.deepStrictEqual(backlog.messages, [concurrent]);
      // A person's own send moves their read mark to it.
      assert.include(yield* Queue.take(events), { _tag: "read", seq: concurrent.seq });
      const live = yield* chat.send(person, {
        chatId: direct.chatId,
        body: "After read",
        clientMessageId: "live",
      });
      assert.deepStrictEqual(yield* Queue.take(events), { _tag: "message", message: live });
      assert.include(yield* Queue.take(events), { _tag: "read", seq: live.seq });
      const delayed = yield* repo.insertMessage({
        audience: "chat",
        ...live,
        messageId: AvalonMessageId.make("delayed"),
        clientMessageId: { kind: "send", id: "delayed" },
      });
      const later = yield* repo.insertMessage({
        audience: "chat",
        ...live,
        messageId: AvalonMessageId.make("later"),
        clientMessageId: { kind: "send", id: "later" },
      });
      yield* hub.publish({ type: "message.posted", orgId: person.orgId, message: later });
      yield* hub.publish({ type: "message.posted", orgId: person.orgId, message: later });
      yield* hub.publish({ type: "message.posted", orgId: person.orgId, message: delayed });
      assert.deepStrictEqual(yield* Queue.take(events), { _tag: "message", message: later });
      assert.deepStrictEqual(yield* Queue.take(events), { _tag: "message", message: delayed });
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "replaces repeated subscriptions without disturbing a second chat on the same connection",
  () =>
    Effect.gen(function* () {
      const { direct, chat, person, repo } = yield* seed;
      const agentId = AvalonAgentId.make("second-lead");
      yield* repo.insertAgent({
        ...person,
        agentId,
        ownerPersonId: person.personId,
        displayName: "Finance",
        role: "lead",
        createdAt: "1970-01-01T00:00:00.000Z",
      });
      const second = yield* chat.createDirect(person, { ...person, agentId });
      const handlers = yield* makeAvalonHandlers(session);
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer(AuthStandardClientScopes),
          ),
        ),
      );
      const subscribe = (chatId: AvalonChatId) =>
        Stream.toQueue(client["avalon.chat.subscribe"]({ chatId }), { capacity: "unbounded" });
      const other = yield* subscribe(second.chatId);
      assert.include(yield* Queue.take(other), { _tag: "backlog" });
      const streams = [];
      for (let open = 0; open < 1_000; open++) {
        const events = yield* subscribe(direct.chatId);
        assert.include(yield* Queue.take(events), { _tag: "backlog" });
        streams.push(events);
      }
      for (const stale of streams.slice(0, -1))
        assert.isTrue(yield* Effect.isFailure(Queue.take(stale)));
      for (const [id, events] of [
        [direct.chatId, streams.at(-1)!],
        [second.chatId, other],
      ] as const) {
        for (const body of ["Invented first", "Invented second"]) {
          const message = yield* client["avalon.messages.send"]({
            chatId: id,
            body,
            clientMessageId: body,
          });
          assert.deepStrictEqual(yield* Queue.take(events), { _tag: "message", message });
          assert.include(yield* Queue.take(events), { _tag: "read", seq: message.seq });
        }
      }
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("keeps transport handlers out of persistence", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const source = yield* fs.readFileString(
      NodeURL.fileURLToPath(new URL("./rpcHandlers.ts", import.meta.url)),
    );
    assert.notMatch(source, /AvalonChatRepository|sql\/SqlClient|(?:avalon|\.\.)\/persistence/);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("resets large backlogs and bounds a resume to the current snapshot", () =>
  Effect.gen(function* () {
    const { chat, person, direct, repo, context, agentId } = yield* seed;
    const presence = yield* Presence.AvalonPresence;
    const at = "1970-01-01T00:00:00.000Z";
    const line = {
      agentId,
      wakeupId: AvalonWakeupId.make("tidewater-turn"),
      state: "working",
      label: null,
      startedAt: at,
      since: at,
    } as const;
    yield* presence.set(person.orgId, direct.chatId, line);
    for (let i = 0; i < 201; i++)
      yield* chat.send(person, {
        chatId: direct.chatId,
        body: `Message ${i}`,
        clientMessageId: `message-${i}`,
      });
    assert.deepStrictEqual(
      Option.getOrThrow(
        yield* Stream.runHead(chat.subscribe(person, { chatId: direct.chatId, afterSeq: 0 })),
      ),
      {
        _tag: "reset",
        lastSeq: 201,
        lastChangeSeq: 201,
        readSeq: 201,
        presence: [line],
        reactions: [],
      },
    );
    yield* presence.clear(person.orgId, direct.chatId, agentId);
    const resume = Option.getOrThrow(
      yield* Stream.runHead(chat.subscribe(person, { chatId: direct.chatId, afterSeq: 1 })),
    );
    assert.strictEqual(resume._tag, "backlog");
    if (resume._tag === "backlog") {
      assert.strictEqual(resume.messages.length, 200);
      assert.strictEqual(resume.messages[0]?.seq, 2);
      assert.strictEqual(resume.lastSeq, 201);
    }
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_messages SET body = 'Offline edit' WHERE org_id = ${person.orgId} AND chat_id = ${direct.chatId}`;
    assert.deepStrictEqual(
      Option.getOrThrow(
        yield* Stream.runHead(
          chat.subscribe(person, {
            chatId: direct.chatId,
            afterSeq: 201,
            afterChangeSeq: 201,
          }),
        ),
      ),
      {
        _tag: "reset",
        lastSeq: 201,
        lastChangeSeq: 402,
        readSeq: 201,
        presence: [],
        reactions: [],
      },
    );
    // A client keeps its change cursor frozen while live, so the stream must refresh it.
    const events = yield* Stream.toQueue(
      chat.subscribe(person, { chatId: direct.chatId, afterSeq: 201, afterChangeSeq: 402 }),
      { capacity: "unbounded" },
    );
    let cursor = yield* Queue.take(events);
    assert.strictEqual(cursor._tag, "backlog");
    const held = new Set<string>();
    let afterSeq = 201;
    // A screen that keeps up: each message read as it arrives, with every hundredth's checkpoint.
    for (let i = 0; i < 201; i++) {
      const sent = yield* chat.send(person, {
        chatId: direct.chatId,
        body: `Live ${i}`,
        clientMessageId: `live-${i}`,
      });
      while (!held.has(sent.messageId)) {
        const event = yield* Queue.take(events);
        if (event._tag === "message") {
          held.add(event.message.messageId);
          afterSeq = Math.max(afterSeq, event.message.seq);
        } else if (event._tag === "backlog") {
          assert.isFalse(event.messages.some((m) => held.has(m.messageId)));
          cursor = event;
        }
      }
    }
    assert.strictEqual(cursor._tag, "backlog");
    if (cursor._tag !== "backlog") return;
    const reconnect = Option.getOrThrow(
      yield* Stream.runHead(
        chat.subscribe(person, {
          chatId: direct.chatId,
          afterSeq,
          afterChangeSeq: cursor.lastChangeSeq,
        }),
      ),
    );
    assert.strictEqual(reconnect._tag, "backlog");

    // Widget writes bump their anchor's change_seq too, so widget-only activity must refresh it.
    const hub = Context.get(context, Hub.AvalonChatHub);
    const anchors = yield* sql<{
      messageId: string;
      seq: number;
    }>`SELECT message_id AS "messageId", seq
      FROM avalon_messages WHERE org_id = ${person.orgId} AND chat_id = ${direct.chatId} ORDER BY seq LIMIT 201`;
    const widgets = [];
    for (const [i, anchor] of anchors.entries()) {
      const widget = {
        orgId: person.orgId,
        chatId: direct.chatId,
        widgetId: AvalonWidgetId.make(`live-widget-${i}`),
        messageId: AvalonMessageId.make(anchor.messageId),
        widgetClass: "native" as const,
        revision: 1,
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: direct.createdAt,
        type: "task" as const,
        state: yield* decodeTaskState({
          taskId: `task-${i}`,
          environmentId: "environment",
          threadId: ThreadId.make(`thread-${i}`),
          remoteEnvironmentId: null,
          title: "Task",
          model: null,
          status: "working",
          pullRequests: [],
          lastError: null,
          updatedAt: direct.createdAt,
        }),
      };
      yield* repo.insertWidget({ ...widget, audience: "chat" });
      widgets.push(widget);
    }
    const [frozen] = yield* sql<{ seq: number; change: number }>`SELECT MAX(seq) AS seq,
      MAX(change_seq) AS change FROM avalon_messages WHERE org_id = ${person.orgId} AND chat_id = ${direct.chatId}`;
    const widgetEvents = yield* Stream.toQueue(
      chat.subscribe(person, {
        chatId: direct.chatId,
        afterSeq: frozen!.seq,
        afterChangeSeq: frozen!.change,
      }),
      { capacity: "unbounded" },
    );
    let widgetCursor = yield* Queue.take(widgetEvents);
    assert.strictEqual(widgetCursor._tag, "backlog");
    for (const widget of widgets) {
      yield* sql`UPDATE avalon_widgets SET revision = 2 WHERE org_id = ${person.orgId} AND widget_id = ${widget.widgetId}`;
      yield* hub.publish({
        type: "widget.updated",
        orgId: person.orgId,
        widget: { ...widget, revision: 2 },
      });
    }
    // Updates the checkpoint already carried arrive in its backlog, not again live.
    const seen = new Set<string>();
    while (seen.size < widgets.length) {
      const event = yield* Queue.take(widgetEvents);
      if (event._tag === "widget") seen.add(event.widget.widgetId);
      else if (event._tag === "backlog") {
        widgetCursor = event;
        for (const widget of event.widgets) seen.add(widget.widgetId);
      }
    }
    assert.strictEqual(widgetCursor._tag, "backlog");
    if (widgetCursor._tag !== "backlog") return;
    const widgetReconnect = Option.getOrThrow(
      yield* Stream.runHead(
        chat.subscribe(person, {
          chatId: direct.chatId,
          afterSeq: frozen!.seq,
          afterChangeSeq: widgetCursor.lastChangeSeq,
        }),
      ),
    );
    assert.strictEqual(widgetReconnect._tag, "backlog");
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("resumes an idle inbox after hundreds of unrelated live events", () =>
  Effect.gen(function* () {
    const resume = makeInboxResume();
    const { direct, person, repo } = yield* seed;
    const member = Option.getOrThrow(yield* repo.activeMember({ ...direct, principal: person }));
    const row = { ...direct, members: [member], lastMessage: null, unread: 0 };
    const full = { _tag: "snapshot", chats: [row], waiting: [], cursor: null } as const;
    const open = (cursor: string | null, viewer: string) =>
      resume(cursor, [["fixture-org", viewer, false, ""]], new Map(), true, true, full, full);

    const idle = open(null, "idle").initial;
    assert.isString(idle.cursor);
    const busy = open(null, "busy");
    assert.isAbove(Buffer.byteLength(JSON.stringify(idle)), 200);
    for (let index = 0; index < 300; index++) {
      busy.live({
        _tag: "chat",
        chat: { ...row, lastSeq: index },
        cursor: null,
      });
    }
    const result = open(idle.cursor!, "idle").initial;
    if (result._tag !== "resumed") return assert.fail("Expected an unchanged inbox delta");
    assert.deepStrictEqual(result.chats, []);
    assert.isBelow(Buffer.byteLength(JSON.stringify(result)), 200);
    assert.equal(open(busy.initial.cursor!, "busy").initial._tag, "snapshot");
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("resumes the inbox over a new socket and resets it after a membership loss", () =>
  Effect.gen(function* () {
    const { direct, person, chat, repo } = yield* seed;
    const member = Option.getOrThrow(yield* repo.activeMember({ ...direct, principal: person }));
    yield* chat.send(person, {
      chatId: direct.chatId,
      body: "Private rehearsal notes",
      clientMessageId: "inbox-initial",
    });
    const handlers = yield* makeAvalonHandlers(session);
    const firstEvent = (input: AvalonChatsSubscribeInput) =>
      Effect.gen(function* () {
        const client = yield* serveRaw(handlers);
        return Option.getOrThrow(yield* Stream.runHead(client["avalon.chats.subscribe"](input)));
      }).pipe(Effect.scoped);

    const first = yield* firstEvent({ resumeFrom: null });
    if (first._tag !== "snapshot" || typeof first.cursor !== "string")
      return assert.fail("Expected a full inbox with a checkpoint");
    const same = yield* firstEvent({ resumeFrom: first.cursor });
    if (same._tag !== "resumed") return assert.fail("Expected an inbox delta");
    assert.deepStrictEqual(same.chats, []);
    assert.deepStrictEqual(same.waiting, []);
    assert.isBelow(Buffer.byteLength(JSON.stringify(same)), 200);

    yield* chat.send(person, {
      chatId: direct.chatId,
      body: "One newer line",
      clientMessageId: "inbox-offline",
    });
    const changed = yield* firstEvent({ resumeFrom: same.cursor });
    if (changed._tag !== "resumed") return assert.fail("Expected an inbox delta");
    assert.deepStrictEqual(
      changed.chats.map((row) => row.lastMessage?.body),
      ["One newer line"],
    );
    assert.deepStrictEqual(changed.waiting, []);
    yield* repo.leaveChat({ ...member, leftAt: direct.createdAt });
    const lost = yield* firstEvent({ resumeFrom: changed.cursor });
    if (lost._tag !== "snapshot") return assert.fail("Expected a full inbox after revocation");
    assert.deepStrictEqual(lost.chats, []);
    assert.deepStrictEqual(lost.waiting, []);
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("sends a group preview at inbox open and reads the original when the chat opens", () =>
  Effect.gen(function* () {
    const { person } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('preview-member', ${person.orgId}, 'reader', 'Reader', '1970-01-01T00:00:00.000Z', 'member')`;
    const client = yield* serveRaw(yield* makeAvalonHandlers(session));
    const chat = yield* client["avalon.groups.create"]({
      orgId: person.orgId,
      title: "Rehearsal group",
      agentIds: [],
      personIds: [AvalonPersonId.make("preview-member")],
    });
    const body = "**Rehearsal**  \n\nStarts at noon.";
    yield* client["avalon.messages.send"]({
      chatId: chat.chatId,
      body,
      clientMessageId: "test-line",
    });

    const open = Option.getOrThrow(
      yield* Stream.runHead(client["avalon.chats.subscribe"]({ resumeFrom: null })),
    );
    if (open._tag !== "snapshot") return assert.fail("Expected the first inbox view");
    assert.notInclude(
      open.chats.map((row) => row.chatId),
      chat.chatId,
    );
    assert.deepStrictEqual(
      open.groups?.flatMap((group) =>
        group.rows
          .filter(([chatId]) => chatId === chat.chatId)
          .map(([, , title, , , , , line]) => ({ title, line })),
      ),
      [{ title: "Rehearsal group", line: "Rehearsal Starts at noon." }],
    );
    // A compact row still carries the group's picture: the other member, then the viewer.
    assert.deepStrictEqual(
      open.groups?.flatMap((group) =>
        group.rows.flatMap(([chatId], index) =>
          chatId === chat.chatId ? [avalonInboxGroupFaces(group, index)] : [],
        ),
      ),
      [
        {
          shown: [
            { _tag: "person", personId: AvalonPersonId.make("preview-member") },
            { _tag: "person", personId: person.personId },
          ],
          count: 2,
        },
      ],
    );
    assert.notInclude(JSON.stringify(open), "test-line");
    const history = yield* client["avalon.chat.history"]({
      chatId: chat.chatId,
      beforeSeq: 2,
      limit: 5,
    });
    assert.include(history.messages[0], { body, clientMessageId: "test-line" });
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

const compactInboxRequest = { acceptPreview: true } as const;

it.effect(
  "resumes compact inbox rows when what they show changes, not when only markdown changes",
  () =>
    Effect.gen(function* () {
      const { person, chat, repo } = yield* seed;
      const reader = { ...person, personId: AvalonPersonId.make("compact-reader") };
      const sql = yield* SqlClient.SqlClient;
      yield* repo.insertPerson({
        ...reader,
        handle: "reader",
        displayName: "Reader",
        githubLogin: null,
        createdAt: "1970-01-01T00:00:00.000Z",
      });
      const client = yield* serveRaw(yield* makeAvalonHandlers(session));
      const group = yield* client["avalon.groups.create"]({
        orgId: person.orgId,
        title: "Rehearsal group",
        agentIds: [],
        personIds: [reader.personId],
      });
      const member = Option.getOrThrow(yield* repo.activeMember({ ...group, principal: person }));
      const send = (body: string, id: string) =>
        chat.send(reader, { chatId: group.chatId, body, clientMessageId: id });
      const initial = yield* send("Initial line", "compact-1");
      const handlers = yield* makeAvalonHandlers(session);
      const firstEvent = (resumeFrom: string | null) =>
        Effect.gen(function* () {
          const socket = yield* serveRaw(handlers);
          return Option.getOrThrow(
            yield* Stream.runHead(
              socket["avalon.chats.subscribe"]({ ...compactInboxRequest, resumeFrom }),
            ),
          );
        }).pipe(Effect.scoped);
      let cursor: string | null = null;
      const connect = () =>
        Effect.gen(function* () {
          const event = yield* firstEvent(cursor);
          if (event._tag !== "snapshot" && event._tag !== "resumed")
            return assert.fail("Expected initial inbox event");
          assert.isString(event.cursor);
          cursor = event.cursor ?? null;
          const found = event.groups?.flatMap((value) =>
            value.rows.flatMap((row, index) =>
              row[0] === group.chatId ? [{ row, faces: avalonInboxGroupFaces(value, index) }] : [],
            ),
          )[0];
          return {
            event,
            compact: found?.row,
            faces: found?.faces,
            full: event.chats.find((row) => row.chatId === group.chatId),
          };
        });
      assert.strictEqual((yield* connect()).compact?.[7], "Initial line");
      const unchanged = yield* connect();
      assert.strictEqual(unchanged.event._tag, "resumed");
      assert.isUndefined(unchanged.compact);
      assert.isUndefined(unchanged.full);
      assert.isBelow(Buffer.byteLength(JSON.stringify(unchanged.event)), 200);

      yield* sql`UPDATE avalon_messages SET body = '**Initial** line' WHERE message_id = ${initial.messageId}`;
      assert.isUndefined((yield* connect()).compact, "Same rendered line needs no delta");

      yield* sql`UPDATE avalon_messages SET body = 'Edited line' WHERE message_id = ${initial.messageId}`;
      assert.strictEqual((yield* connect()).compact?.[7], "Edited line");

      const posted = yield* send("New message", "compact-2");
      const newRow = (yield* connect()).compact;
      assert.strictEqual(newRow?.[7], "New message");
      assert.strictEqual(newRow?.[6], 2);
      yield* chat.markRead(person, { chatId: group.chatId, seq: posted.seq });
      assert.strictEqual((yield* connect()).compact?.[6], 0);

      const scope = { orgId: group.orgId, chatId: group.chatId };
      yield* repo.updateChat({ ...scope, title: "Renamed group" });
      assert.strictEqual((yield* connect()).compact?.[2], "Renamed group");
      yield* repo.insertPerson({
        ...person,
        personId: AvalonPersonId.make("compact-joiner"),
        handle: "joiner",
        displayName: "Joiner",
        githubLogin: null,
        createdAt: "1970-01-01T00:00:00.000Z",
      });
      yield* repo.addMember({
        ...scope,
        memberId: AvalonMemberId.make("compact-joiner-member"),
        principal: { _tag: "person", personId: AvalonPersonId.make("compact-joiner") },
        role: "member",
        joinedAt: group.createdAt,
        leftAt: null,
        mutedUntil: null,
      });
      const joined = yield* connect();
      assert.strictEqual(joined.event._tag, "resumed", "A new member resends only that row");
      assert.strictEqual(joined.faces?.count, 3);
      yield* chat.mute(person, { chatId: group.chatId, muted: true });
      assert.isString((yield* connect()).full?.members[0]?.mutedUntil);
      yield* chat.mute(person, { chatId: group.chatId, muted: false });
      assert.strictEqual((yield* connect()).compact?.[7], "New message");

      yield* sql`UPDATE avalon_chat_members SET role = 'member' WHERE member_id = ${member.memberId}`;
      const memberChange = yield* connect();
      assert.strictEqual(memberChange.event._tag, "snapshot");
      assert.strictEqual(
        memberChange.event.groups?.find((value) => value.rows.some(([id]) => id === group.chatId))
          ?.role,
        "member",
      );
      yield* repo.updateChat({ ...scope, archivedAt: group.createdAt });
      const archived = yield* connect();
      assert.strictEqual(archived.event._tag, "snapshot");
      assert.isUndefined(archived.compact);
      assert.strictEqual(archived.full?.archivedAt, group.createdAt);
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "gates extended direct and lastPreview compaction behind acceptCompact so older clients receive uncompacted AvalonChatSummary rows",
  () =>
    Effect.gen(function* () {
      const { person, repo, direct, agentId } = yield* seed;
      const agentMember = Option.getOrThrow(
        yield* repo.activeMember({
          orgId: person.orgId,
          chatId: direct.chatId,
          principal: { _tag: "agent", agentId },
        }),
      );
      const body = `## Needs you\n- Approve the venue deposit\n\n## Money\n${"- An invented invoice, paid in full.\n".repeat(20)}`;
      yield* repo.insertMessage({
        orgId: person.orgId,
        chatId: direct.chatId,
        audience: "chat",
        serverPosted: true,
        messageId: AvalonMessageId.make("direct-preview-compact"),
        clientMessageId: null,
        author: {
          _tag: "agent",
          agentId,
          memberId: agentMember.memberId,
          ownerPersonId: person.personId,
          threadId: ThreadId.make("direct-preview-thread"),
        },
        kind: "text",
        body,
        intent: "answer",
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: direct.createdAt,
        editedAt: null,
      });
      const handlers = yield* makeAvalonHandlers(session);
      const socket = yield* serveRaw(handlers);

      // Client without acceptCompact receives uncompacted AvalonChatSummary for the direct chat
      const legacy = Option.getOrThrow(
        yield* Stream.runHead(
          socket["avalon.chats.subscribe"]({ acceptPreview: true, resumeFrom: null }),
        ),
      );
      if (legacy._tag !== "snapshot") return assert.fail("Expected legacy snapshot");
      const legacyDirect = legacy.chats.find((row) => row.chatId === direct.chatId);
      assert.isDefined(legacyDirect);
      assert.deepStrictEqual(legacyDirect?.lastPreview, {
        gist: "Approve the venue deposit",
        brief: false,
      });
      assert.isUndefined(legacy.groups?.find((g) => g.kind === "direct"));

      // Client with acceptCompact receives the direct chat compacted in groups
      const modern = Option.getOrThrow(
        yield* Stream.runHead(
          socket["avalon.chats.subscribe"]({
            acceptPreview: true,
            acceptCompact: true,
            resumeFrom: null,
          }),
        ),
      );
      if (modern._tag !== "snapshot") return assert.fail("Expected modern snapshot");
      assert.isUndefined(modern.chats.find((row) => row.chatId === direct.chatId));
      const directGroup = modern.groups?.find((g) => g.kind === "direct");
      assert.isDefined(directGroup);
      const compactRow = directGroup?.rows.find(([chatId]) => chatId === direct.chatId);
      assert.isDefined(compactRow);
      assert.strictEqual(compactRow?.[7], "Approve the venue deposit");
      assert.strictEqual(compactRow?.[10], false);
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "a compact inbox checkpoint never resumes under a fresh server, another company or another person",
  () =>
    Effect.gen(function* () {
      const { chat, context, person, repo, direct } = yield* seed;
      const fresh = yield* AvalonChatService.pipe(
        Effect.provide(
          Layer.fresh(Service.layer).pipe(
            Layer.provide(Layer.succeed(Repository.AvalonChatRepository, repo)),
            Layer.provide(
              Layer.succeed(Hub.AvalonChatHub, Context.get(context, Hub.AvalonChatHub)),
            ),
          ),
        ),
      );
      const otherCompany = {
        ...person,
        orgId: AvalonOrgId.make("other-company"),
        personId: AvalonPersonId.make("other-company-reader"),
      };
      const otherReader = { ...person, personId: AvalonPersonId.make("other-reader") };
      yield* repo.insertOrg({ ...otherCompany, name: "Other", createdAt: direct.createdAt });
      yield* repo.insertPerson({
        ...otherCompany,
        handle: "other-company",
        displayName: "Other",
        githubLogin: null,
        createdAt: direct.createdAt,
      });
      yield* repo.insertPerson({
        ...otherReader,
        handle: "other-reader",
        displayName: "Reader",
        githubLogin: null,
        createdAt: direct.createdAt,
      });
      const open = (service: typeof chat, viewer: typeof person, resumeFrom: string | null) =>
        service
          .subscribeChats([viewer], compactInboxRequest, { resumeFrom })
          .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      const first = yield* open(chat, otherReader, null);
      if (first._tag !== "snapshot" || typeof first.cursor !== "string")
        return assert.fail("Expected a compact inbox checkpoint");
      assert.deepStrictEqual(first.chats, []);
      assert.strictEqual((yield* open(chat, otherReader, first.cursor))._tag, "resumed");
      assert.strictEqual(
        (yield* open(fresh, otherReader, first.cursor))._tag,
        "snapshot",
        "fresh server",
      );
      assert.strictEqual(
        (yield* open(chat, otherCompany, first.cursor))._tag,
        "snapshot",
        "another company",
      );
      const anotherReader = yield* open(chat, person, first.cursor);
      if (anotherReader._tag !== "snapshot")
        return assert.fail("Expected another person's full list");
      assert.deepStrictEqual(
        anotherReader.chats.map((row) => row.chatId),
        [direct.chatId],
      );
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("a compact inbox never reveals sealed group history or a removed reader's row", () =>
  Effect.gen(function* () {
    const { chat, person, repo } = yield* seed;
    const reader = { ...person, personId: AvalonPersonId.make("late-reader") };
    yield* repo.insertPerson({
      ...reader,
      handle: "reader",
      displayName: "Reader",
      githubLogin: null,
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    const group = { orgId: person.orgId, chatId: AvalonChatId.make("sealed-group") };
    const createdAt = "1970-01-01T00:00:00.000Z";
    yield* repo.createChat({
      ...group,
      kind: "project_group",
      title: "Rehearsal group",
      directKey: null,
      teamId: null,
      lastMessageAt: null,
      createdAt,
      archivedAt: null,
    });
    yield* repo.addMember({
      ...group,
      memberId: AvalonMemberId.make("sealed-owner"),
      principal: person,
      role: "owner",
      joinedAt: createdAt,
      leftAt: null,
      mutedUntil: null,
    });
    const open = (viewer: typeof person, resumeFrom: string | null = null) =>
      chat
        .subscribeChats([viewer], compactInboxRequest, { resumeFrom })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
    yield* chat.send(person, { ...group, body: "Sealed words", clientMessageId: "sealed" });
    const owner = yield* open(person);
    if (owner._tag !== "snapshot") return assert.fail("Expected owner's inbox");
    assert.strictEqual(owner.groups?.[0]?.rows[0]?.[7], "Sealed words");
    assert.notInclude(JSON.stringify(yield* open(reader)), group.chatId);
    const joined = yield* repo.addMember({
      ...group,
      memberId: AvalonMemberId.make("sealed-reader"),
      principal: reader,
      role: "member",
      joinedAt: createdAt,
      leftAt: null,
      mutedUntil: null,
    });
    const late = yield* open(reader);
    if (late._tag !== "snapshot") return assert.fail("Expected late reader's inbox");
    assert.isNull(late.chats.find((row) => row.chatId === group.chatId)?.lastMessage);
    assert.notInclude(JSON.stringify(late), "Sealed words");

    yield* chat.send(person, { ...group, body: "Shared words", clientMessageId: "shared" });
    const shared = yield* open(reader);
    if (shared._tag !== "snapshot" || typeof shared.cursor !== "string")
      return assert.fail("Expected a snapshot with shared preview");
    assert.strictEqual(shared.groups?.[0]?.rows[0]?.[7], "Shared words");
    yield* repo.leaveChat({ ...joined, leftAt: createdAt });
    const revoked = yield* open(reader, shared.cursor);
    assert.strictEqual(revoked._tag, "snapshot");
    assert.notInclude(JSON.stringify(revoked), group.chatId);
    assert.notInclude(JSON.stringify(revoked), "Shared words");
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("subscribes before the list snapshot and drops buffered state already in it", () =>
  Effect.gen(function* () {
    const { chat, person, direct, context } = yield* seed;
    const hub = Context.get(context, Hub.AvalonChatHub);
    const service = yield* AvalonChatService.pipe(
      Effect.provide(
        Layer.fresh(Service.layer).pipe(
          Layer.provide(
            Layer.succeed(
              Repository.AvalonChatRepository,
              Context.get(context, Repository.AvalonChatRepository),
            ),
          ),
          Layer.provide(
            Layer.succeed(Hub.AvalonChatHub, {
              ...hub,
              subscribeForViewer: (viewer) =>
                hub.subscribeForViewer(viewer).pipe(
                  Effect.tap(() =>
                    chat
                      .send(person, {
                        chatId: direct.chatId,
                        clientMessageId: "during-list",
                        body: "During snapshot",
                      })
                      .pipe(Effect.orDie),
                  ),
                ),
            }),
          ),
        ),
      ),
    );
    const queue = yield* Stream.toQueue(service.subscribeChats([person], {}), {
      capacity: "unbounded",
    });
    const initial = yield* Queue.take(queue);
    assert.strictEqual(initial._tag, "snapshot");
    if (initial._tag === "snapshot") assert.strictEqual(initial.chats[0]?.lastSeq, 1);
    yield* chat.send(person, {
      chatId: direct.chatId,
      clientMessageId: "after-list",
      body: "After snapshot",
    });
    const live = yield* Queue.take(queue);
    assert.strictEqual(live._tag, "chat");
    if (live._tag === "chat") assert.strictEqual(live.chat.lastSeq, 2);
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("denies settings-only sessions before Avalon handlers execute", () =>
  Effect.gen(function* () {
    const handlers = yield* makeAvalonHandlers({ ...session, scopes: [AuthSettingsWriteScope] });
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
          RpcAuthorization.layer([AuthSettingsWriteScope]),
        ),
      ),
    );
    assert.strictEqual(
      (yield* client["avalon.orgs.list"]({}).pipe(Effect.flip))._tag,
      "EnvironmentAuthorizationError",
    );
  }).pipe(Effect.provide(Layer.merge(makeMigratedSqliteLayer(), avalonHostDependencies))),
);

it.effect("drops a failed waiting read without ending the chat list stream", () =>
  Effect.gen(function* () {
    const { repo, person, direct, context, chat } = yield* seed;
    const hub = Context.get(context, Hub.AvalonChatHub);
    const service = yield* AvalonChatService.pipe(
      Effect.provide(
        Layer.fresh(Service.layer).pipe(
          Layer.provide(
            Layer.succeed(Repository.AvalonChatRepository, {
              ...repo,
              getWaiting: () =>
                Effect.fail(
                  new AvalonChatError({
                    reason: "not_found",
                    message: "Avalon Flow record not found.",
                  }),
                ),
            }),
          ),
        ),
      ),
    );
    const events = yield* Stream.toQueue(service.subscribeChats([person], {}), {
      capacity: "unbounded",
    });
    assert.strictEqual((yield* Queue.take(events))._tag, "snapshot");
    yield* hub.publish({
      type: "waiting.updated",
      orgId: person.orgId,
      item: {
        ...person,
        chatId: direct.chatId,
        waitingId: AvalonWaitingId.make("failed-read"),
        messageId: null,
        widgetId: null,
        reason: "mention",
        createdAt: direct.createdAt,
        resolvedAt: null,
        resolution: null,
      },
    });
    yield* chat.send(person, {
      chatId: direct.chatId,
      body: "Still live",
      clientMessageId: "marker",
    });
    const next = yield* Queue.take(events);
    assert.strictEqual(next._tag, "chat");
    if (next._tag === "chat") assert.strictEqual(next.chat.lastSeq, 1);
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "serves budget and time zone settings to the owner and refuses non-owner and foreign organizations",
  () =>
    Effect.gen(function* () {
      const { person, repo } = yield* seed;
      const handlers = yield* makeAvalonHandlers(session);
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer(AuthStandardClientScopes),
          ),
        ),
      );
      const input = { orgId: person.orgId, limits: { leadUnits: 300, workerUnits: 600 } };
      // Teammates' own limit stays unset when the owner sets only the org's.
      const stored = { ...input.limits, teammateUnits: null };
      assert.deepStrictEqual((yield* client["avalon.budget.set"](input)).limits, stored);
      assert.deepStrictEqual(
        (yield* client["avalon.budget.get"]({ orgId: person.orgId })).limits,
        stored,
      );
      assert.include(
        yield* client["avalon.budget.set"]({ ...input, orgId: AvalonOrgId.make("foreign") }).pipe(
          Effect.flip,
        ),
        { reason: "not_found" },
      );
      const memberId = AvalonPersonId.make("non-owner");
      yield* repo.insertPerson({
        orgId: person.orgId,
        personId: memberId,
        handle: "member",
        displayName: "Member",
        githubLogin: null,
        createdAt: "1970-01-01T00:00:00.000Z",
      });
      const avalon = yield* Avalon.AvalonServer;
      const services = Option.getOrThrow(avalon.services);
      const identity = Context.get(services, AvalonIdentity);
      const memberHandlers = yield* makeAvalonHandlers(session).pipe(
        Effect.provideService(Avalon.AvalonServer, {
          ...avalon,
          services: Option.some(
            Context.add(services, AvalonIdentity, {
              ...identity,
              resolve: () =>
                Effect.succeed([{ _tag: "person", orgId: person.orgId, personId: memberId }]),
            }),
          ),
        }),
      );
      const memberClient = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...memberHandlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer(AuthStandardClientScopes),
          ),
        ),
      );
      // A member is refused before any handler runs (`AVALON_RPC_ACCESS`).
      assert.include(yield* memberClient["avalon.budget.set"](input).pipe(Effect.flip), {
        _tag: "EnvironmentAuthorizationError",
      });
      const readOnly = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer([AuthOrchestrationReadScope]),
          ),
        ),
      );
      const zone = { orgId: person.orgId, timeZone: "Asia/Kolkata" };
      assert.deepStrictEqual(
        yield* client["avalon.triggers.getTimeZone"]({ orgId: person.orgId }),
        {
          ...zone,
          // None set: the host's zone stands in, and the answer says so.
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          fromHost: true,
        },
      );
      assert.include(yield* memberClient["avalon.triggers.setTimeZone"](zone).pipe(Effect.flip), {
        _tag: "EnvironmentAuthorizationError",
      });
      assert.strictEqual(
        (yield* readOnly["avalon.budget.set"](input).pipe(Effect.flip))._tag,
        "EnvironmentAuthorizationError",
      );
      assert.strictEqual(
        (yield* readOnly["avalon.triggers.setTimeZone"](zone).pipe(Effect.flip))._tag,
        "EnvironmentAuthorizationError",
      );
      // Where visuals may load from is the owner's alone: a teammate's session and a session
      // without the settings grant are both refused, whatever they ask.
      const host = { orgId: person.orgId, host: "tiles.example.com" };
      assert.deepStrictEqual(yield* client["avalon.visuals.hosts.allow"](host), {
        orgId: person.orgId,
        hosts: ["tiles.example.com"],
        sealed: false,
      });
      const seal = { orgId: person.orgId, sealed: true };
      assert.deepStrictEqual(yield* client["avalon.visuals.seal.set"](seal), {
        orgId: person.orgId,
        hosts: ["tiles.example.com"],
        sealed: true,
      });
      for (const call of [
        memberClient["avalon.visuals.hosts.list"]({ orgId: person.orgId }),
        memberClient["avalon.visuals.hosts.allow"]({ ...host, host: "evil.example.com" }),
        memberClient["avalon.visuals.hosts.remove"](host),
        memberClient["avalon.visuals.seal.set"]({ ...seal, sealed: false }),
      ])
        assert.strictEqual((yield* call.pipe(Effect.flip))._tag, "EnvironmentAuthorizationError");
      for (const call of [
        readOnly["avalon.visuals.hosts.list"]({ orgId: person.orgId }),
        readOnly["avalon.visuals.hosts.allow"](host),
        readOnly["avalon.visuals.hosts.remove"](host),
        readOnly["avalon.visuals.seal.set"]({ ...seal, sealed: false }),
      ])
        assert.strictEqual((yield* call.pipe(Effect.flip))._tag, "EnvironmentAuthorizationError");
      assert.deepStrictEqual(yield* client["avalon.visuals.hosts.remove"](host), {
        orgId: person.orgId,
        hosts: [],
        sealed: true,
      });
      assert.strictEqual(
        (yield* client["avalon.visuals.seal.set"]({ ...seal, sealed: false })).sealed,
        false,
      );
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("lets only the owner stop and resume Avalon over RPC; members may read the state", () =>
  Effect.gen(function* () {
    const { person, repo } = yield* seed;
    const clientFor = (
      handlers: Effect.Success<ReturnType<typeof makeAvalonHandlers>>,
      scopes: ReadonlyArray<AuthEnvironmentScope> = AuthStandardClientScopes,
    ) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );
    const handlers = yield* makeAvalonHandlers(session);
    const client = yield* clientFor(handlers);
    const input = { orgId: person.orgId };
    const paused = yield* client["avalon.org.pause"]({ ...input, reason: "Going offline" });
    assert.include(paused, { paused: true, pausedBy: person.personId, reason: "Going offline" });
    assert.deepStrictEqual(yield* client["avalon.org.pause"](input), paused);
    assert.deepStrictEqual(yield* client["avalon.org.get"](input), paused);
    assert.include(
      yield* client["avalon.org.pause"]({ orgId: AvalonOrgId.make("foreign") }).pipe(Effect.flip),
      { reason: "not_found" },
    );

    const memberId = AvalonPersonId.make("stop-member");
    yield* repo.insertPerson({
      orgId: person.orgId,
      personId: memberId,
      handle: "stop-member",
      displayName: "Member",
      githubLogin: null,
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const memberHandlers = yield* makeAvalonHandlers(session).pipe(
      Effect.provideService(Avalon.AvalonServer, {
        ...avalon,
        services: Option.some(
          Context.add(services, AvalonIdentity, {
            ...identity,
            resolve: () =>
              Effect.succeed([{ _tag: "person", orgId: person.orgId, personId: memberId }]),
          }),
        ),
      }),
    );
    const member = yield* clientFor(memberHandlers);
    // The owner's own words for why stay his.
    assert.deepStrictEqual(yield* member["avalon.org.get"](input), { ...paused, reason: null });
    // QA Q15: a teammate's session holds only kin:chat, and still sees the switch and the zone.
    const teammate = yield* clientFor(memberHandlers, [AuthAvalonChatScope]);
    assert.deepStrictEqual(yield* teammate["avalon.org.get"](input), { ...paused, reason: null });
    assert.deepStrictEqual(yield* teammate["avalon.triggers.getTimeZone"](input), {
      ...input,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      fromHost: true,
    });
    // The budget's amounts stay with the owner's settings.
    assert.strictEqual(
      (yield* teammate["avalon.budget.get"](input).pipe(Effect.flip))._tag,
      "EnvironmentAuthorizationError",
    );
    assert.include(yield* member["avalon.org.resume"](input).pipe(Effect.flip), {
      _tag: "EnvironmentAuthorizationError",
    });
    assert.include(yield* member["avalon.org.pause"](input).pipe(Effect.flip), {
      _tag: "EnvironmentAuthorizationError",
    });
    const readOnly = yield* clientFor(handlers, [AuthOrchestrationReadScope]);
    // Reading the switch is Avalon's chat scope now: a session without it sees no Avalon at all.
    for (const method of ["avalon.org.pause", "avalon.org.resume", "avalon.org.get"] as const)
      assert.strictEqual(
        (yield* readOnly[method](input).pipe(Effect.flip))._tag,
        "EnvironmentAuthorizationError",
      );

    const resumed = yield* client["avalon.org.resume"](input);
    assert.isFalse(resumed.paused);
    assert.deepStrictEqual(yield* client["avalon.org.resume"](input), resumed);
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("creates agents over RPC for owners and current Agents holders", () =>
  Effect.gen(function* () {
    const { person, repo } = yield* seed;
    const clientFor = (
      handlers: Effect.Success<ReturnType<typeof makeAvalonHandlers>>,
      scopes: ReadonlyArray<AuthEnvironmentScope> = AuthStandardClientScopes,
    ) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );
    const settings = ServerSettings.layerTest();
    const handlers = yield* makeAvalonHandlers(session).pipe(Effect.provide(settings));
    const client = yield* clientFor(handlers);
    const claude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" };
    const input = {
      orgId: person.orgId,
      name: "Growth",
      domain: "growth",
      charter: "Grow signups.",
      model: claude,
    };
    const { model: _model, ...noModel } = input;
    const missing = yield* client["avalon.lead.create"](noModel).pipe(Effect.flip);
    assert.include(missing, { reason: "no_models" });
    assert.notInclude(missing.message, "--");
    assert.include(missing.message, "Choose a model");
    assert.include(missing.message, "Settings → AI accounts");
    const growth = yield* client["avalon.lead.create"](input);
    assert.include(growth, {
      outcome: "created",
      domain: "growth",
      level: "L0",
      createdByPersonId: person.personId,
    });
    // The third lead copies the first lead's model.
    const social = yield* client["avalon.lead.create"]({
      ...noModel,
      name: "Social",
      domain: "social-media",
    });
    assert.strictEqual(social.outcome, "created");
    assert.notStrictEqual(social.ownerChatId, growth.ownerChatId);
    assert.deepStrictEqual(yield* client["avalon.lead.create"](input), {
      ...growth,
      outcome: "existing",
    });
    assert.include(
      yield* client["avalon.lead.create"]({ ...input, orgId: AvalonOrgId.make("foreign") }).pipe(
        Effect.flip,
      ),
      { reason: "not_allowed" },
    );

    // A member's session is refused by the service, and a session without the settings grant
    // never reaches it.
    const memberId = AvalonPersonId.make("lead-member");
    yield* repo.insertPerson({
      orgId: person.orgId,
      personId: memberId,
      handle: "lead-member",
      displayName: "Member",
      githubLogin: null,
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const member = yield* clientFor(
      yield* makeAvalonHandlers(session).pipe(
        Effect.provide(settings),
        Effect.provideService(Avalon.AvalonServer, {
          ...avalon,
          services: Option.some(
            Context.add(services, AvalonIdentity, {
              ...identity,
              resolve: () =>
                Effect.succeed([{ _tag: "person", orgId: person.orgId, personId: memberId }]),
            }),
          ),
        }),
      ),
    );
    assert.include(
      yield* member["avalon.lead.create"]({ ...input, domain: "finance" }).pipe(Effect.flip),
      { _tag: "EnvironmentAuthorizationError" },
    );
    const operator = yield* clientFor(handlers, [
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
    ]);
    assert.strictEqual(
      (yield* operator["avalon.lead.create"]({ ...input, domain: "finance" }).pipe(Effect.flip))
        ._tag,
      "EnvironmentAuthorizationError",
    );

    // The owner lists their leads and edits one; a member sees none and edits none.
    const org = { orgId: person.orgId };
    const listed = (yield* client["avalon.leads.list"](org)).leads;
    // Both were created in the same instant, so their order is the ids'.
    assert.sameDeepMembers(
      listed.map(({ agentId, name, ownerChatId }) => ({ agentId, name, ownerChatId })),
      [growth, social].map(({ agentId, name, ownerChatId }) => ({ agentId, name, ownerChatId })),
    );
    // Leads are part of the chat list, so a session that can't chat can't list them.
    assert.strictEqual(
      (yield* operator["avalon.leads.list"](org).pipe(Effect.flip))._tag,
      "EnvironmentAuthorizationError",
    );
    // A teammate gets none of the owner's leads, only the agents she may start a chat with.
    const { messageable, ...rest } = yield* member["avalon.leads.list"](org);
    assert.deepStrictEqual(rest, {
      leads: [],
      contacts: [],
      teamAgentId: null,
      companyChat: null,
    });
    assert.sameDeepMembers(
      [...(messageable ?? [])],
      [growth, social].map(({ orgId, agentId, name }) => ({
        orgId,
        agentId,
        name,
        intro: "",
        ownerName: "Owner",
      })),
    );
    assert.deepStrictEqual(
      yield* client["avalon.leads.list"]({ orgId: AvalonOrgId.make("foreign") }),
      {
        leads: [],
        contacts: [],
        messageable: [],
        teamAgentId: null,
        companyChat: null,
      },
    );
    const edit = { ...org, agentId: growth.agentId, charter: "Grow paid signups." };
    assert.deepStrictEqual(yield* client["avalon.lead.update"](edit), {
      ...listed.find((lead) => lead.agentId === growth.agentId)!,
      charter: "Grow paid signups.",
    });
    assert.include(yield* member["avalon.lead.update"](edit).pipe(Effect.flip), {
      _tag: "EnvironmentAuthorizationError",
    });
    assert.strictEqual(
      (yield* operator["avalon.lead.update"](edit).pipe(Effect.flip))._tag,
      "EnvironmentAuthorizationError",
    );
    assert.include(
      yield* client["avalon.lead.update"]({ ...edit, orgId: AvalonOrgId.make("foreign") }).pipe(
        Effect.flip,
      ),
      { reason: "not_found" },
    );
    const sql = yield* SqlClient.SqlClient;
    assert.deepStrictEqual(
      yield* sql`SELECT domain FROM avalon_leads WHERE org_id = ${person.orgId} ORDER BY domain`,
      [{ domain: "growth" }, { domain: "social-media" }],
    );

    // Retiring and restoring are owner-level: neither a member nor a session that can't chat
    // reaches the service. The owner's chat-only session (his phone) is still the owner.
    const target = { ...org, agentId: social.agentId };
    assert.strictEqual(
      (yield* member["avalon.lead.retire"](target).pipe(Effect.flip))._tag,
      "EnvironmentAuthorizationError",
    );
    for (const method of ["avalon.lead.retire", "avalon.lead.restore"] as const)
      assert.strictEqual(
        (yield* operator[method](target).pipe(Effect.flip))._tag,
        "EnvironmentAuthorizationError",
      );
    const retired = yield* client["avalon.lead.retire"](target);
    assert.strictEqual(retired.retired?.byPersonId, person.personId);
    assert.deepStrictEqual(
      (yield* client["avalon.leads.list"](org)).leads.map((lead) => lead.agentId),
      [growth.agentId],
    );
    assert.deepStrictEqual(
      (yield* client["avalon.leads.list"]({ ...org, includeRetired: true })).leads.map((lead) => [
        lead.agentId,
        lead.retired !== undefined,
      ]),
      [
        [growth.agentId, false],
        [social.agentId, true],
      ],
    );
    // The owner's last agent stays.
    assert.include(
      yield* client["avalon.lead.retire"]({ ...org, agentId: growth.agentId }).pipe(Effect.flip),
      { reason: "invalid_state" },
    );
    assert.strictEqual(
      (yield* member["avalon.lead.restore"](target).pipe(Effect.flip))._tag,
      "EnvironmentAuthorizationError",
    );
    assert.isUndefined((yield* client["avalon.lead.restore"](target)).retired);
    // Without Agents she sees none of them, even asking for the retired ones.
    const refused = yield* member["avalon.leads.list"]({ ...org, includeRetired: true });
    assert.deepStrictEqual(refused.leads, []);
    assert.notProperty(refused, "unopened");
    yield* sql`INSERT INTO avalon_handovers VALUES (${person.orgId}, ${memberId}, 'agents', '', ${person.personId}, 0)`;
    // Handed Agents, she sees every company agent, and never the owner's chat with one.
    const handed = yield* member["avalon.leads.list"](org);
    assert.deepStrictEqual(handed.leads, []);
    assert.sameMembers(
      (handed.unopened ?? []).map((lead) => lead.agentId),
      [growth.agentId, social.agentId],
    );
    for (const lead of handed.unopened ?? []) assert.notProperty(lead, "ownerChatId");
    // One she has a chat with is listed once, with her own chat.
    const { chatId: opened } = yield* member["avalon.chats.createDirect"]({
      ...org,
      agentId: growth.agentId,
    });
    const after = yield* member["avalon.leads.list"](org);
    assert.deepStrictEqual(
      after.leads.map((lead) => [lead.agentId, lead.ownerChatId]),
      [[growth.agentId, opened]],
    );
    assert.deepStrictEqual(
      (after.unopened ?? []).map((lead) => lead.agentId),
      [social.agentId],
    );
    assert.deepStrictEqual((yield* member["avalon.agents.defaults"](org)).model, claude);
    const create = member["avalon.lead.create"]({
      ...noModel,
      name: "Dispatch",
      domain: "dispatch",
    });
    const made = yield* create;
    assert.strictEqual(made.createdByPersonId, memberId);
    const mine = (yield* member["avalon.leads.list"](org)).leads.find(
      (one) => one.agentId === made.agentId,
    );
    assert.strictEqual(mine?.ownerChatId, made.ownerChatId);
    assert.notStrictEqual(
      (yield* client["avalon.lead.page"]({ ...org, agentId: made.agentId })).profile.ownerChatId,
      made.ownerChatId,
    );
    const agent = { ...org, agentId: made.agentId };
    const changeCharacter = member["avalon.lead.character.set"]({
      ...agent,
      body: "Plain and direct.",
    });
    assert.strictEqual((yield* changeCharacter).ownCharacter?.trim(), "Plain and direct.");
    const pause = member["avalon.lead.pause"](agent);
    assert.isDefined((yield* pause).paused);
    assert.isDefined((yield* member["avalon.lead.retire"](agent)).retired);
    assert.isUndefined((yield* member["avalon.lead.restore"](agent)).retired);
    yield* sql`DELETE FROM avalon_handovers WHERE person_id = ${memberId}`;
    const takenBack = yield* member["avalon.leads.list"](org);
    assert.deepStrictEqual(takenBack.leads, []);
    assert.notProperty(takenBack, "unopened");
    for (const operation of [
      Effect.flip(create),
      Effect.flip(changeCharacter),
      Effect.flip(pause),
      Effect.flip(member["avalon.lead.restore"](agent)),
    ])
      assert.strictEqual((yield* operation)._tag, "EnvironmentAuthorizationError");
  }).pipe(
    Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })))),
  ),
);

it.effect("managing agents opens no memory, no restricted chat and nobody else's chat", () =>
  Effect.gen(function* () {
    const { person, repo, chat } = yield* seed;
    const settings = ServerSettings.layerTest();
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const everything = RpcGroup.make(...AvalonRpcs, ...probe.requests.values()).middleware(
      RpcScopeAuthorization,
    );
    const clientAs = (personId: AvalonPersonId) =>
      makeAvalonHandlers(session).pipe(
        Effect.provide(settings),
        Effect.provideService(Avalon.AvalonServer, {
          ...avalon,
          services: Option.some(
            Context.add(services, AvalonIdentity, {
              ...identity,
              resolve: () => Effect.succeed([{ _tag: "person", orgId: person.orgId, personId }]),
            }),
          ),
        }),
        Effect.flatMap((handlers) =>
          RpcTest.makeClient(everything).pipe(
            Effect.provide(
              Layer.merge(
                everything.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
                RpcAuthorization.layer(AuthStandardClientScopes),
              ),
            ),
          ),
        ),
      );
    const sql = yield* SqlClient.SqlClient;
    const zoya = AvalonPersonId.make("zoya");
    yield* repo.insertPerson({
      orgId: person.orgId,
      personId: zoya,
      handle: "zoya",
      displayName: "Zoya",
      githubLogin: null,
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    const owner = yield* clientAs(person.personId);
    const holder = yield* clientAs(zoya);
    const org = { orgId: person.orgId };
    const model = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" };
    const make = (name: string, domain: string) =>
      owner["avalon.lead.create"]({ ...org, name, domain, charter: "", model });
    const finance = yield* make("Finance", "finance");
    const growth = yield* make("Growth", "growth");
    yield* sql`INSERT INTO avalon_handovers VALUES (${org.orgId}, ${zoya}, 'agents', '', ${person.personId}, 0)`;
    const secret = "The Harbourline offer closes on Friday";
    yield* chat.send(person, {
      chatId: finance.ownerChatId,
      body: secret,
      clientMessageId: "owners-words",
    });
    // Finance is on a run in the owner's chat, which has a level of its own.
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, reply_chat_id, model, started_at, status, event_ids)
      VALUES ('owners-run', ${org.orgId}, ${finance.agentId}, ${finance.ownerChatId}, 'test', 0, 'running', '[]')`;
    yield* sql`INSERT INTO avalon_chat_levels (org_id, agent_id, chat_id, level, level_since)
      VALUES (${org.orgId}, ${finance.agentId}, ${finance.ownerChatId}, 'L0', 0)`;
    // The month's figures: one reply in the owner's chat, one of hers once she has a chat.
    yield* sql`INSERT INTO avalon_budget (org_id, day, lead_units) VALUES (${org.orgId}, '1970-01-28', 730)`;
    const replied = Effect.fnUntraced(function* (wakeupId: string, chatId: string, units: number) {
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, reply_chat_id, model, kind, started_at, status, event_ids)
        VALUES (${wakeupId}, ${org.orgId}, ${finance.agentId}, ${chatId}, 'test', 'turn', 0, 'completed', '[]')`;
      yield* sql`INSERT INTO avalon_budget_charges (org_id, wakeup_id, day, units, tokens_json)
        VALUES (${org.orgId}, ${wakeupId}, '1970-01-28', ${units}, '[]')`;
    });
    yield* replied("owners-reply", finance.ownerChatId, 700);
    const target = { ...org, agentId: finance.agentId };
    const usedBy = (client: typeof owner) =>
      Effect.map(client["avalon.lead.page"](target), (page) => page.usedThisMonth);
    const listedWorking = (list: {
      readonly leads: ReadonlyArray<{ readonly agentId: string; readonly working: boolean }>;
      readonly unopened?: typeof list.leads | undefined;
    }) =>
      [...list.leads, ...(list.unopened ?? [])].find((one) => one.agentId === finance.agentId)
        ?.working;

    // What agents remember stays with the owners; the same holder reads the standing rules.
    for (const call of [
      Effect.flip(holder["avalon.memory.list"](org)),
      Effect.flip(holder["avalon.memory.list"]({ ...org, forgotten: true })),
      Effect.flip(holder["avalon.memory.setTeamMemory"]({ ...org, on: true })),
    ])
      assert.propertyVal(yield* call, "_tag", "EnvironmentAuthorizationError");

    // Nothing she can ask for names the owner's chat, its words, or that it is busy.
    const shows = Effect.fnUntraced(function* () {
      const list = yield* holder["avalon.leads.list"]({ ...org, includeRetired: true });
      assert.isFalse(listedWorking(list));
      const page = yield* holder["avalon.lead.page"](target);
      assert.isFalse(page.profile.working);
      return JSON.stringify([
        list,
        page,
        yield* holder["avalon.levels.get"](target),
        yield* holder["avalon.lead.update"]({ ...target, charter: "Keeps the books." }),
        yield* holder["avalon.lead.pause"](target),
        yield* holder["avalon.lead.resume"](target),
        yield* holder["avalon.checkIns.list"](org),
        yield* holder["avalon.search"]({ ...org, text: "Harbourline", messages: true }),
      ]);
    });
    const before = yield* shows();
    assert.notInclude(before, finance.ownerChatId);
    assert.notInclude(before, "Harbourline");
    assert.notProperty((yield* holder["avalon.lead.page"](target)).profile, "ownerChatId");
    assert.propertyVal(
      yield* Effect.flip(
        holder["avalon.chat.history"]({ chatId: finance.ownerChatId, beforeSeq: 99, limit: 10 }),
      ),
      "reason",
      "not_found",
    );
    assert.deepStrictEqual(yield* usedBy(holder), { turns: 0, tokens: 0 });
    // With a chat of her own she is given that one, and still nothing of the owner's.
    const hers = yield* holder["avalon.chats.createDirect"](target);
    yield* replied("her-reply", hers.chatId, 30);
    assert.deepStrictEqual(yield* usedBy(holder), { turns: 1, tokens: 30 });
    assert.deepStrictEqual(yield* usedBy(owner), { turns: 2, tokens: 730 });
    const after = yield* shows();
    assert.include(after, hers.chatId);
    assert.notInclude(after, finance.ownerChatId);
    assert.notInclude(after, "Harbourline");
    // The owner is told all of it.
    assert.isTrue(listedWorking(yield* owner["avalon.leads.list"](org)));
    assert.deepStrictEqual(
      (yield* owner["avalon.levels.get"](target)).chats.map((one) => one.chatId),
      [finance.ownerChatId],
    );
    assert.include(
      JSON.stringify(
        yield* owner["avalon.search"]({ ...org, text: "Harbourline", messages: true }),
      ),
      secret,
    );

    // Restricted from both, she manages them still, writes to neither and opens no chat.
    yield* holder["avalon.messages.send"]({
      chatId: hers.chatId,
      body: "Are the bills in?",
      clientMessageId: "before",
    });
    const unwritten = yield* holder["avalon.chats.createDirect"]({
      ...org,
      agentId: growth.agentId,
    });
    for (const agentId of [finance.agentId, growth.agentId])
      yield* owner["avalon.reach.set"]({
        ...org,
        a: { kind: "agent", agentId },
        b: { kind: "person", personId: zoya },
        restricted: true,
      });
    // A chat closed before a word was written is gone from the list as from the agent's page.
    const listed = yield* holder["avalon.leads.list"](org);
    assert.notInclude(JSON.stringify(listed), unwritten.chatId);
    assert.include(
      (listed.unopened ?? []).map((one) => one.agentId),
      growth.agentId,
    );
    assert.strictEqual(
      (yield* holder["avalon.lead.update"]({ ...target, charter: "Bills." })).charter,
      "Bills.",
    );
    for (const agentId of [finance.agentId, growth.agentId])
      assert.propertyVal(
        yield* Effect.flip(holder["avalon.chats.createDirect"]({ ...org, agentId })),
        "reason",
        "not_allowed",
      );
    assert.propertyVal(
      yield* Effect.flip(
        holder["avalon.messages.send"]({
          chatId: hers.chatId,
          body: "Hello",
          clientMessageId: "restricted",
        }),
      ),
      "reason",
      "not_allowed",
    );
  }).pipe(
    Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })))),
  ),
);

it.effect(
  "a teammate's chat-only session messages any lead not restricted for them, in a chat outside the owner's list",
  () =>
    Effect.gen(function* () {
      const { person, repo, direct } = yield* seed;
      const settings = ServerSettings.layerTest();
      const avalon = yield* Avalon.AvalonServer;
      const services = Option.getOrThrow(avalon.services);
      const identity = Context.get(services, AvalonIdentity);
      const clientFor = (
        scopes: ReadonlyArray<AuthEnvironmentScope>,
        as?: { readonly personId: AvalonPersonId },
      ) =>
        makeAvalonHandlers(session).pipe(
          Effect.provide(settings),
          Effect.provideService(Avalon.AvalonServer, {
            ...avalon,
            services: Option.some(
              as === undefined
                ? services
                : Context.add(services, AvalonIdentity, {
                    ...identity,
                    resolve: () => Effect.succeed([{ _tag: "person", orgId: person.orgId, ...as }]),
                  }),
            ),
          }),
          Effect.flatMap((handlers) =>
            RpcTest.makeClient(group).pipe(
              Effect.provide(
                Layer.merge(
                  group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
                  RpcAuthorization.layer(scopes),
                ),
              ),
            ),
          ),
        );
      const owner = yield* clientFor(AuthStandardClientScopes);
      const people = [AvalonPersonId.make("priya"), AvalonPersonId.make("sam")] as const;
      for (const personId of people)
        yield* repo.insertPerson({
          orgId: person.orgId,
          personId,
          handle: personId,
          displayName: personId === "priya" ? "Priya" : "Sam",
          githubLogin: null,
          createdAt: "1970-01-01T00:00:00.000Z",
        });
      const [priyaId, samId] = people;
      const priya = yield* clientFor([AuthAvalonChatScope], { personId: priyaId });
      const sam = yield* clientFor([AuthAvalonChatScope], { personId: samId });
      const claude = {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus-4-6",
      };
      const make = (name: string, domain: string) =>
        owner["avalon.lead.create"]({
          orgId: person.orgId,
          name,
          domain,
          charter: `Private to the owner: ${name}.`,
          intro: `${name} questions.`,
          model: claude,
        });
      const finance = yield* make("Finance", "finance");
      const growth = yield* make("Growth", "growth");
      const org = { orgId: person.orgId };
      const lead = { ...org, agentId: finance.agentId };
      const send = (
        client: typeof priya,
        chatId: AvalonChatId,
        clientMessageId: string,
        body = "Is the invoice out?",
      ) => client["avalon.messages.send"]({ chatId, clientMessageId, body });
      const page = (client: typeof priya, chatId: AvalonChatId) =>
        client["avalon.chat.history"]({ chatId, beforeSeq: 1000, limit: 50 });

      // Who may message a lead is the owner's to read and change: a teammate's session never
      // reaches the service, whichever lead or person it names.
      const refused = <A>(attempt: Effect.Effect<A, { readonly _tag: string }>) =>
        attempt.pipe(
          Effect.flip,
          Effect.map((error) => error._tag),
        );
      const unauthorized = "EnvironmentAuthorizationError";
      const reach = (personId: AvalonPersonId, restricted: boolean) => ({
        ...org,
        a: { kind: "person" as const, personId },
        b: { kind: "agent" as const, agentId: finance.agentId },
        restricted,
      });
      assert.strictEqual(yield* refused(priya["avalon.reach.list"](org)), unauthorized);
      for (const change of [reach(priyaId, false), reach(samId, true)])
        assert.strictEqual(yield* refused(priya["avalon.reach.set"](change)), unauthorized);
      assert.strictEqual(
        yield* refused(priya["avalon.lead.update"]({ ...lead, intro: "Mine now." })),
        unauthorized,
      );
      // Anyone in the company may message any agent: no grant is needed to start.
      yield* owner["avalon.lead.update"]({ ...lead, intro: "Handles invoices." });
      const chat = yield* priya["avalon.chats.createDirect"](lead);
      // All she is told about it: no charter, domain, model or work, and none of the owner's leads.
      // She is told whose workspace it is, since that person can see the chat.
      const financeContact = {
        ...lead,
        name: "Finance",
        intro: "Handles invoices.",
        chatId: chat.chatId,
        ownerName: "Owner",
      };
      const contacts = Effect.map(priya["avalon.leads.list"](org), (list) => ({
        ...list,
        contacts: list.contacts?.filter((one) => one.agentId === finance.agentId),
        messageable: list.messageable?.filter((one) => one.agentId === finance.agentId),
      }));
      const { chatId: _chatId, ...startable } = financeContact;
      assert.deepStrictEqual(yield* contacts, {
        leads: [],
        contacts: [financeContact],
        messageable: [startable],
        teamAgentId: null,
        companyChat: null,
      });
      assert.strictEqual((yield* priya["avalon.chats.createDirect"](lead)).chatId, chat.chatId);
      yield* send(priya, chat.chatId, "hers-1");
      assert.lengthOf((yield* page(priya, chat.chatId)).messages, 1);
      yield* priya["avalon.chats.createDirect"]({ ...org, agentId: growth.agentId });

      // Her own chat: not the owner's chats with either lead, or someone else's chat.
      for (const chatId of [finance.ownerChatId, growth.ownerChatId, direct.chatId]) {
        assert.include(yield* page(priya, chatId).pipe(Effect.flip), { reason: "not_found" });
        assert.include(yield* send(priya, chatId, `into-${chatId}`).pipe(Effect.flip), {
          reason: "not_found",
        });
        assert.include(
          yield* priya["avalon.chat.subscribe"]({ chatId }).pipe(Stream.runHead, Effect.flip),
          { reason: "not_found" },
        );
      }
      // Sam has a chat of his own with it, and Priya's chat is not his.
      assert.notStrictEqual((yield* sam["avalon.chats.createDirect"](lead)).chatId, chat.chatId);
      assert.include(yield* page(sam, chat.chatId).pipe(Effect.flip), { reason: "not_found" });
      // Nor is it in the owner's Avalon chats, though the owner can still see it on the machine.
      assert.include(yield* page(owner, chat.chatId).pipe(Effect.flip), { reason: "not_found" });
      assert.include(yield* send(owner, chat.chatId, "owner-in").pipe(Effect.flip), {
        reason: "not_found",
      });
      // Restricted: she reads what was said and can add nothing, and can't start over.
      const { limits } = yield* owner["avalon.reach.set"](reach(priyaId, true));
      assert.lengthOf(limits, 1);
      assert.include(yield* send(priya, chat.chatId, "hers-2").pipe(Effect.flip), {
        reason: "not_allowed",
      });
      assert.include(yield* priya["avalon.chats.createDirect"](lead).pipe(Effect.flip), {
        reason: "not_allowed",
      });
      assert.lengthOf((yield* page(priya, chat.chatId)).messages, 1);
      assert.deepStrictEqual((yield* contacts).contacts, []);
      assert.deepStrictEqual((yield* contacts).messageable, []);
      // Lifted: the same chat.
      yield* owner["avalon.reach.set"](reach(priyaId, false));
      yield* send(priya, chat.chatId, "hers-3");
      assert.strictEqual((yield* contacts).contacts?.[0]?.chatId, chat.chatId);

      // Settings' list of restricted pairs: two people too, whose own chat turns read-only, and
      // the groups both stay in.
      const theirs = yield* priya["avalon.chats.withPerson"]({ ...org, personId: samId });
      yield* owner["avalon.groups.create"]({
        ...org,
        title: "Shoot crew",
        agentIds: [],
        personIds: [samId, priyaId],
      });
      const pair = {
        ...org,
        a: { kind: "person" as const, personId: samId },
        b: { kind: "person" as const, personId: priyaId },
      };
      assert.deepStrictEqual(
        (yield* owner["avalon.reach.set"]({ ...pair, restricted: true })).limits.map((limit) => [
          limit.one,
          limit.other,
          limit.groups,
        ]),
        [[pair.b, pair.a, ["Shoot crew"]]],
      );
      assert.strictEqual(
        yield* refused(priya["avalon.reach.set"]({ ...pair, restricted: false })),
        unauthorized,
      );
      assert.include(yield* send(priya, theirs.chatId, "to-sam").pipe(Effect.flip), {
        reason: "not_allowed",
      });
      // Whatever its member rows say, a write between the pair is refused.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_chat_members SET role = 'member' WHERE chat_id = ${theirs.chatId}`;
      assert.include(yield* send(priya, theirs.chatId, "to-sam-by-rows").pipe(Effect.flip), {
        reason: "not_allowed",
      });
      assert.include(
        yield* sam["avalon.chats.withPerson"]({ ...org, personId: priyaId }).pipe(Effect.flip),
        { reason: "not_allowed" },
      );
      assert.deepStrictEqual(
        (yield* owner["avalon.reach.set"]({ ...pair, restricted: false })).limits,
        [],
      );
      yield* send(priya, theirs.chatId, "to-sam-again");
      assert.deepStrictEqual((yield* owner["avalon.reach.list"](org)).limits, []);
      // The owner is never restricted.
      yield* owner["avalon.reach.set"]({
        ...pair,
        a: { kind: "person", personId: person.personId },
        restricted: true,
      }).pipe(Effect.flip);
      assert.deepStrictEqual((yield* owner["avalon.reach.list"](org)).limits, []);
      // Lifting one for someone since removed lifts the row and opens no chat.
      const samFinance = {
        ...org,
        a: { kind: "person" as const, personId: samId },
        b: { kind: "agent" as const, agentId: finance.agentId },
      };
      yield* owner["avalon.reach.set"]({ ...samFinance, restricted: true });
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${samId}`;
      yield* owner["avalon.reach.set"]({ ...samFinance, restricted: false });
      assert.deepStrictEqual(
        yield* sql`SELECT 1 AS live FROM avalon_reach_limits WHERE other_id = ${samId}
          AND lifted_at IS NULL`,
        [],
      );
    }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("replays offline edits, deletions and widget revisions once with afterChangeSeq", () =>
  Effect.gen(function* () {
    const { chat, repo, person, direct } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const old = yield* chat.send(person, {
      chatId: direct.chatId,
      body: "Old",
      clientMessageId: "old",
    });
    const removed = yield* chat.send(person, {
      chatId: direct.chatId,
      body: "Remove",
      clientMessageId: "remove",
    });
    const latest = yield* chat.send(person, {
      chatId: direct.chatId,
      body: "Latest",
      clientMessageId: "latest",
    });
    const widgetId = AvalonWidgetId.make("offline-widget");
    yield* repo.insertWidget({
      audience: "chat",
      ...person,
      chatId: direct.chatId,
      messageId: old.messageId,
      widgetId,
      widgetClass: "native",
      type: "task",
      state: {},
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: direct.createdAt,
    });
    const baseline = Option.getOrThrow(
      yield* Stream.runHead(
        chat.subscribe(person, { chatId: direct.chatId, afterSeq: latest.seq }),
      ),
    );
    assert.strictEqual(baseline._tag, "backlog");
    if (baseline._tag !== "backlog") return;
    yield* sql`UPDATE avalon_messages SET body = 'Edited', edited_at = '1970-01-01T00:00:01.000Z' WHERE org_id = ${person.orgId} AND message_id = ${old.messageId}`;
    yield* sql`UPDATE avalon_messages SET body = '', status = 'deleted' WHERE org_id = ${person.orgId} AND message_id = ${removed.messageId}`;
    yield* sql`UPDATE avalon_widgets SET revision = 2 WHERE org_id = ${person.orgId} AND widget_id = ${widgetId}`;
    const event = Option.getOrThrow(
      yield* Stream.runHead(
        chat.subscribe(person, {
          chatId: direct.chatId,
          afterSeq: latest.seq,
          afterChangeSeq: baseline.lastChangeSeq,
        }),
      ),
    );
    const legacy = Option.getOrThrow(
      yield* Stream.runHead(
        chat.subscribe(person, { chatId: direct.chatId, afterSeq: latest.seq }),
      ),
    );
    assert.include(legacy, { _tag: "backlog" });
    if (legacy._tag === "backlog")
      assert.deepStrictEqual([legacy.messages, legacy.widgets], [[], []]);
    assert.strictEqual(event._tag, "backlog");
    if (event._tag !== "backlog") return;
    assert.deepStrictEqual(
      event.messages.map((m) => [m.messageId, m.body, m.status]),
      [
        [old.messageId, "Edited", "posted"],
        [removed.messageId, "", "deleted"],
      ],
    );
    assert.deepStrictEqual(
      event.widgets.map((w) => [w.widgetId, w.revision]),
      [[widgetId, 2]],
    );
    assert.strictEqual(new Set(event.messages.map((m) => m.messageId)).size, event.messages.length);
    assert.isDefined(event.lastChangeSeq);
    const cursor = {
      chatId: direct.chatId,
      afterSeq: event.lastSeq,
      afterChangeSeq: event.lastChangeSeq,
    };
    const unchanged = Option.getOrThrow(yield* Stream.runHead(chat.subscribe(person, cursor)));
    assert.include(unchanged, { _tag: "backlog" });
    if (unchanged._tag === "backlog")
      assert.deepStrictEqual([unchanged.messages, unchanged.widgets], [[], []]);
    yield* sql`UPDATE avalon_widgets SET revision = 3 WHERE org_id = ${person.orgId} AND widget_id = ${widgetId}`;
    const changed = Option.getOrThrow(yield* Stream.runHead(chat.subscribe(person, cursor)));
    assert.strictEqual(changed._tag, "backlog");
    if (changed._tag === "backlog") {
      assert.deepStrictEqual(
        changed.messages.map((m) => m.messageId),
        [old.messageId],
      );
      assert.deepStrictEqual(
        changed.widgets.map((w) => w.revision),
        [3],
      );
    }
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("maps a real persistence failure to retryable unavailable and preserves refusals", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed;
    const handlers = yield* makeAvalonHandlers(session);
    assert.include(
      yield* handlers["avalon.chat.history"]({
        chatId: AvalonChatId.make("missing"),
        beforeSeq: 100,
        limit: 10,
      }).pipe(Effect.flip),
      { reason: "not_found" },
    );
    const avalon = yield* Avalon.AvalonServer;
    const services = Option.getOrThrow(avalon.services);
    const identity = Context.get(services, AvalonIdentity);
    const broken = yield* makeAvalonHandlers(session).pipe(
      Effect.provideService(Avalon.AvalonServer, {
        ...avalon,
        services: Option.some(
          Context.add(services, AvalonIdentity, {
            ...identity,
            resolve: () => Effect.die("identity defect"),
          }),
        ),
      }),
    );
    assert.include(yield* broken["avalon.orgs.list"]().pipe(Effect.flip), {
      reason: "unavailable",
    });
    assert.include(
      yield* Stream.runHead(broken["avalon.chat.subscribe"]({ chatId: direct.chatId })).pipe(
        Effect.flip,
      ),
      { reason: "unavailable" },
    );
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE avalon_widgets`;
    yield* sql`DROP TABLE avalon_messages`;
    assert.include(
      yield* handlers["avalon.chat.history"]({
        chatId: direct.chatId,
        beforeSeq: 100,
        limit: 10,
      }).pipe(Effect.flip),
      { reason: "unavailable" },
    );
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("exposes a send id only to its author in live, backlog, history and summaries", () =>
  Effect.gen(function* () {
    const { chat, repo, person, direct } = yield* seed;
    const other = { ...person, personId: AvalonPersonId.make("second-viewer") };
    yield* repo.insertPerson({
      ...other,
      handle: "second",
      displayName: "Second",
      githubLogin: null,
      createdAt: direct.createdAt,
    });
    yield* repo.addMember({
      ...direct,
      memberId: AvalonMemberId.make("second-member"),
      principal: other,
      role: "member",
      joinedAt: direct.createdAt,
      leftAt: null,
      mutedUntil: null,
    });
    const ownEvents = yield* Stream.toQueue(chat.subscribe(person, { chatId: direct.chatId }), {
      capacity: "unbounded",
    });
    const otherEvents = yield* Stream.toQueue(chat.subscribe(other, { chatId: direct.chatId }), {
      capacity: "unbounded",
    });
    yield* Queue.take(ownEvents);
    yield* Queue.take(otherEvents);
    const sent = yield* chat.send(person, {
      chatId: direct.chatId,
      body: "Hello",
      clientMessageId: "pending-bubble",
    });
    assert.strictEqual(sent.clientMessageId, "pending-bubble");
    for (const [viewer, events, expected] of [
      [person, ownEvents, "pending-bubble"],
      [other, otherEvents, undefined],
    ] as const) {
      const live = yield* Queue.take(events);
      assert.strictEqual(live._tag, "message");
      if (live._tag === "message") {
        assert.strictEqual(live.message.clientMessageId, expected);
        assert.strictEqual(Object.hasOwn(live.message, "clientMessageId"), expected !== undefined);
      }
      const history = yield* chat.history(viewer, {
        chatId: direct.chatId,
        beforeSeq: 100,
        limit: 10,
      });
      assert.strictEqual(history.messages[0]?.clientMessageId, expected);
      const backlog = Option.getOrThrow(
        yield* Stream.runHead(chat.subscribe(viewer, { chatId: direct.chatId, afterSeq: 0 })),
      );
      if (backlog._tag !== "backlog") return assert.fail("Expected backlog");
      assert.strictEqual(backlog.messages[0]?.clientMessageId, expected);
      const list = Option.getOrThrow(yield* Stream.runHead(chat.subscribeChats([viewer], {})));
      if (list._tag !== "snapshot") return assert.fail("Expected snapshot");
      assert.strictEqual(list.chats[0]?.lastMessage?.clientMessageId, expected);
    }
    assert.strictEqual(
      (yield* chat.send(person, {
        chatId: direct.chatId,
        body: "Hello",
        clientMessageId: "pending-bubble",
      })).clientMessageId,
      "pending-bubble",
    );
  }).pipe(Effect.provide(root.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);
