import { sha256Hex } from "../shortHash.ts";
import { registerLeadToolkit } from "./registerToolkit.ts";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { AVALON_PRODUCT_NAME } from "@t3tools/shared/avalonProduct";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as Layer from "effect/Layer";
import type * as Types from "effect/Types";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { parseBearerToken } from "../../auth/EnvironmentAuth.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { layerPolicy } from "./toolPolicy.ts";
import { McpToolPolicy } from "../../mcp/McpToolPolicy.ts";
import { avalonExposure } from "../lead/toolCatalog.ts";
import * as ScheduledTaskFence from "./ScheduledTaskFence.ts";
import {
  type McpThreadInvocationScope,
  type McpThreadCaller,
} from "../../mcp/McpInvocationContext.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as DreamSession from "../dreaming/DreamSession.ts";
import * as AgentSession from "../lead/AgentSession.ts";
import * as AvalonLead from "../lead/layer.ts";
import * as AvalonFilesReadMcp from "../files/mcp/readHandlers.ts";
import * as AvalonFilesSaveMcp from "../files/mcp/saveHandler.ts";
import * as DevClock from "../DevClock.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { SecretRequests } from "../../secrets/SecretRequests.ts";
import { ThreadLaunchService } from "../../orchestration-v2/ThreadLaunchService.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as OrchestratorMcpService from "../../mcp/OrchestratorMcpService.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { cacheSessionsOf } from "../host/cacheSessions.ts";
import * as Deferred from "effect/Deferred";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatToolkit, handlers } from "./AvalonChatToolkit.ts";
import * as AvalonIssuedTokens from "./AvalonIssuedTokens.ts";
import * as AvalonToolGate from "./AvalonToolGate.ts";

import { AvalonAgentSessions } from "./AvalonAgentSessions.ts";
import { AvalonBoot } from "../lead/sessionCarry.ts";
import { AvalonResearchHelper } from "../lead/helperTurn.ts";
import { helperOfThread } from "../lead/researchHelpers.ts";
import * as SqlClient from "effect/sql/SqlClient";

const registration = registerLeadToolkit(AvalonChatToolkit, handlers);

const fromJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const toJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const toolList = Effect.fn("AvalonMcp.toolList")(function* (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse,
  thread: ThreadId,
) {
  if (request.method !== "POST" || response.body._tag !== "Uint8Array") return;
  const message = yield* Effect.orElseSucceed(request.json, () => undefined);
  if (!Predicate.isReadonlyObject(message) || message.method !== "tools/list") return;
  const text = new TextDecoder()
    .decode(response.body.body)
    .trim()
    .replace(/^data: /, "");
  const reply = fromJson(text);
  if (Option.isNone(reply) || !Predicate.isReadonlyObject(reply.value)) return;
  const result = reply.value.result;
  if (!Predicate.isReadonlyObject(result) || !Array.isArray(result.tools)) return;
  const encoded = toJson(result);
  if (Option.isNone(encoded)) return;
  const served = encoded.value;
  const index = yield* AgentSession.leadCatalog(thread);
  return {
    // Carry and keep-warm compare the entire stable toolbox, not only its direct schemas.
    toolListSha256: sha256Hex(`${served}\u0000${index}`),
    toolIndexBytes: Buffer.byteLength(index),
    toolListBytes: new TextEncoder().encode(served).length,
    tools: result.tools.length,
  };
});

const logToolList = Effect.fn("AvalonMcp.logToolList")(function* (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse,
  thread: McpThreadCaller,
  registry: AvalonAgentSessions["Service"],
) {
  const list = yield* toolList(request, response, thread.threadId);
  if (list === undefined) return;
  registry.recordToolList(thread.threadId, thread.providerSessionId, list.toolListSha256);
  yield* Effect.logInfo("Avalon endpoint tool list.", {
    threadId: thread.threadId,
    providerSessionId: thread.providerSessionId,
    ...list,
  });
  return list;
});
class AvalonBearerScope extends Context.Service<AvalonBearerScope, McpThreadInvocationScope>()(
  "t3/avalon/mcp/layer/AvalonBearerScope",
) {}

type Auth = (
  effect: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    Types.unhandled,
    AvalonBearerScope | AvalonServer | AvalonIdentity
  >,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  Types.unhandled,
  HttpServerRequest.HttpServerRequest
>;
const auth = HttpRouter.middleware<{
  provides: AvalonBearerScope | AvalonServer | AvalonIdentity;
}>()(
  Effect.gen(function* () {
    const registry = yield* AvalonAgentSessions;
    const avalon = yield* AvalonServer;
    // Untraced: a span here would wrap the tool call; the HTTP server span already covers it.
    return Effect.fnUntraced(function* (
      effect: Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        Types.unhandled,
        AvalonBearerScope | AvalonServer | AvalonIdentity
      >,
    ) {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const token = parseBearerToken(request) ?? "";
      const cache = cacheSessionsOf(avalon);
      const lease = cache?.lookup(token);
      const scope = lease?.scope ?? (yield* registry.resolveAgent(token));
      if (scope === undefined) return HttpServerResponse.empty({ status: 401 });
      if (Option.isNone(avalon.services)) return HttpServerResponse.empty({ status: 503 });
      const identity = Context.get(avalon.services.value, AvalonIdentity);
      const sessionId = request.headers["mcp-session-id"];
      let method: string | undefined;
      if (lease === undefined) {
        const admitted = yield* identity.resolveAgent(scope).pipe(Effect.option);
        if (Option.isNone(admitted)) return HttpServerResponse.empty({ status: 403 });
      } else if (request.method === "DELETE") {
        if (sessionId === undefined || lease.sessionId !== sessionId)
          return HttpServerResponse.empty({ status: 403 });
        method = "close";
      } else {
        if (request.method !== "POST") return HttpServerResponse.empty({ status: 403 });
        const body = yield* Effect.orElseSucceed(request.json, () => undefined);
        if (!Predicate.isReadonlyObject(body) || Array.isArray(body))
          return HttpServerResponse.empty({ status: 403 });
        const stateless =
          request.headers["mcp-protocol-version"] === McpProtocol.v2026_07_28.protocolVersion;
        method =
          body.method === "server/discover" ||
          body.method === "tools/list" ||
          body.method === "initialize" ||
          body.method === "notifications/initialized"
            ? body.method
            : undefined;
        if (method === undefined) return HttpServerResponse.empty({ status: 403 });
        if (stateless || method === "server/discover") {
          // Stateless MCP has no session to bind; the transport checks the request metadata.
          if (
            !stateless ||
            sessionId !== undefined ||
            request.headers["mcp-method"] !== method ||
            (method !== "server/discover" && method !== "tools/list")
          )
            return HttpServerResponse.empty({ status: 403 });
        } else if (
          method !== "initialize" &&
          (sessionId === undefined || lease.sessionId !== sessionId)
        ) {
          return HttpServerResponse.empty({ status: 403 });
        }
        const admitted = yield* identity.admitUpkeep(scope).pipe(Effect.option);
        if (Option.isNone(admitted)) return HttpServerResponse.empty({ status: 403 });
        if (method === "initialize") {
          if (sessionId !== undefined || lease.sessionId !== undefined || lease.initializing)
            return HttpServerResponse.empty({ status: 403 });
          lease.initializing = true;
        }
      }
      const helper =
        lease === undefined ? registry.helperOf?.(scope.thread.providerSessionId) : undefined;
      const response = yield* (
        helper === undefined
          ? effect
          : effect.pipe(Effect.provideService(AvalonResearchHelper, { childThreadId: helper }))
      ).pipe(
        Effect.provideService(AvalonBearerScope, scope),
        Effect.provideService(AvalonServer, avalon),
        Effect.provideService(AvalonIdentity, identity),
        Effect.onError(() =>
          lease !== undefined && method === "initialize"
            ? Effect.sync(() => {
                lease.initializing = false;
              })
            : Effect.void,
        ),
      );
      if (lease !== undefined) {
        if (method === "initialize") {
          // The transport attaches the negotiated id in its pre-response handler.
          yield* HttpEffect.appendPreResponseHandler((_request, outgoing) =>
            Effect.sync(() => {
              lease.sessionId = outgoing.headers["mcp-session-id"];
              lease.initializing = false;
              return outgoing;
            }),
          );
        }
        yield* Effect.logDebug("avalon.session.upkeep.mcp", { method, status: response.status });
        const list = yield* toolList(request, response, scope.thread.threadId).pipe(
          Effect.provideService(AvalonServer, avalon),
        );
        if (list !== undefined) {
          const matches = list.toolListSha256 === lease.sha;
          yield* Deferred.succeed(lease.ready, matches);
          if (!matches) return HttpServerResponse.empty({ status: 409 });
        }
      } else if (helper === undefined) {
        // A helper's list is not its lead's: it never stands in for the lead's cached session.
        const list = yield* logToolList(request, response, scope.thread, registry).pipe(
          Effect.provideService(AvalonServer, avalon),
          Effect.catchCause(() =>
            Effect.logWarning("Avalon tool list log failed").pipe(Effect.as(undefined)),
          ),
        );
        if (list !== undefined && cache !== undefined)
          yield* cache.observeList(scope, `Bearer ${token}`, list.toolListSha256);
      }
      return response;
    }) satisfies Auth;
  }),
).layer;

const leadDiscovery = McpHttpServer.layerToolSearch.pipe(
  Layer.provide(
    Layer.succeed(McpToolPolicy, {
      visible: AgentSession.discovery,
      exposure: avalonExposure,
      layer: Layer.empty,
    }),
  ),
);

// Whatever is registered here, every tool call passes the gate first.
export const endpoint = <A, E, R>(registrations: Layer.Layer<A, E, R>) =>
  McpHttpServer.layerMcpTransport(
    Layer.mergeAll(
      registrations,
      AvalonToolGate.layer,
      AgentSession.endpointVisibility,
      leadDiscovery,
    ),
    { name: AVALON_PRODUCT_NAME },
  ).pipe(
    Layer.provide(
      Layer.effect(
        McpSessionRegistry.McpSessionRegistry,
        Effect.gen(function* () {
          const registry = yield* McpSessionRegistry.McpSessionRegistry;
          return {
            ...registry,
            // Avalon auth already checked the bearer and agent before the transport runs.
            resolve: Effect.fn("AvalonMcp.resolveAdmittedBearer")(() =>
              Effect.serviceOption(AvalonBearerScope).pipe(Effect.map(Option.getOrUndefined)),
            ),
          };
        }),
      ),
    ),
    Layer.fresh,
    Layer.updateService(HttpRouter.HttpRouter, (router) => router.prefixed("/avalon")),
    Layer.provide(auth),
  );

const fenceT3Schedules = Layer.provide(ScheduledTaskFence.layer);

/** `/mcp` is always `base`, T3's own; with Avalon on, under Avalon's policy for a lead's delegated tasks. */
export const transport = (base: typeof McpHttpServer.layer) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const avalon = yield* AvalonServer;
      if (Option.isNone(avalon.services)) return fenceT3Schedules(base);
      // T3's own tools are served here too, shown to a lead only as `AgentSession` allows:
      // never scheduling or thread-launch tools, which would start work outside Avalon's chats.
      const host = yield* AvalonToolGate.helperModelHost;
      const boot = yield* AvalonBoot;
      const devClock = Context.get(avalon.services.value, DevClock.AvalonDevClock);
      // Agents' turns and MCP handlers run on Avalon's clock; T3's services keep the real clock their
      // workers and RPCs read, including when a tool resolves them from the HTTP request context.
      const realT3Services = Layer.mergeAll(
        DevClock.realClockFor(OrchestratorV2),
        DevClock.realClockFor(SecretRequests),
        DevClock.realClockFor(ThreadLaunchService),
        DevClock.realClockFor(ThreadManagementService),
      ).pipe(Layer.provide(Layer.succeed(DevClock.AvalonDevClock, devClock)));
      return Layer.merge(
        base.pipe(
          fenceT3Schedules,
          Layer.provide(layerPolicy(AvalonToolGate.workerPolicy(avalon.services.value, host))),
        ),
        endpoint(
          Layer.mergeAll(
            fenceT3Schedules(McpHttpServer.layerTools),
            registration,
            Layer.mergeAll(AvalonFilesReadMcp.registration, AvalonFilesSaveMcp.registration).pipe(
              Layer.provide(Layer.succeedContext(avalon.services.value)),
            ),
            AvalonLead.layerRuntimeWithConnections.pipe(
              // avalon_connection_key asks on T3's own secret card, through T3's own service.
              Layer.provide(OrchestratorMcpService.layer),
              Layer.provide(Layer.succeed(AvalonBoot, boot)),
              Layer.provide(Layer.succeedContext(avalon.services.value)),
              Layer.provide(SqlitePersistence.layerConfig),
            ),
          ),
        ).pipe(HttpRouter.provideRequest(realT3Services), Layer.provide(realT3Services)),
      );
    }),
  );

export const registry = <E, R>(base: Layer.Layer<McpSessionRegistry.McpSessionRegistry, E, R>) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const base = yield* McpSessionRegistry.McpSessionRegistry;
      const avalon = yield* AvalonServer;
      const agentSessions = new Map<string, ThreadId>();
      const toolLists = new Map<ThreadId, string>();
      const recordToolList = (threadId: ThreadId, sessionId: string, sha: string) => {
        if (agentSessions.get(sessionId) === threadId) toolLists.set(threadId, sha);
      };
      const lastToolList = (threadId: ThreadId) => toolLists.get(threadId) ?? null;
      const tokens = yield* AvalonIssuedTokens.make;
      const isAgentThread = (thread: {
        readonly threadId: ThreadId;
        readonly subagent?: boolean;
      }) =>
        thread.subagent !== true &&
        Option.isSome(avalon.services) &&
        Context.get(avalon.services.value, AvalonIdentity).isAgentThread(thread.threadId);
      // Dream threads read untrusted material, so they get no MCP authority on either endpoint.
      const readsUntrusted = (threadId: ThreadId) =>
        Option.isSome(avalon.services) && threadId.startsWith(DreamSession.threadPrefix);
      // A research helper's own session and thread: on Avalon's endpoint only, as its lead's turn.
      const helperSessions = new Map<string, ThreadId>();
      const sqlOf = Option.map(avalon.services, (services) =>
        Context.get(services, SqlClient.SqlClient),
      );
      const helperOf = (threadId: ThreadId) =>
        Option.isNone(sqlOf)
          ? Effect.undefined
          : helperOfThread(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sqlOf.value));
      const resolveAgent = Effect.fn("AvalonMcp.resolveAgent")(function* (token: string) {
        const scope = yield* base.resolve(token);
        if (scope === undefined) return undefined;
        if (isAgentThread(scope.thread) && agentSessions.has(scope.thread.providerSessionId))
          return scope;
        if (helperSessions.get(scope.thread.providerSessionId) !== scope.thread.threadId)
          return undefined;
        const lead = (yield* helperOf(scope.thread.threadId))?.leadThread;
        if (lead === undefined) return undefined;
        return {
          ...scope,
          thread: {
            threadId: lead,
            providerSessionId: scope.thread.providerSessionId,
            providerInstanceId: scope.thread.providerInstanceId,
          },
        };
      });
      const wrapped = McpSessionRegistry.McpSessionRegistry.of({
        ...base,
        resolve: Effect.fn("AvalonMcp.resolve")(function* (token) {
          const scope = yield* base.resolve(token);
          if (scope === undefined) return undefined;
          return isAgentThread(scope.thread) ||
            readsUntrusted(scope.thread.threadId) ||
            agentSessions.has(scope.thread.providerSessionId) ||
            helperSessions.has(scope.thread.providerSessionId)
            ? undefined
            : scope;
        }),
        revokeProviderSession: Effect.fn("AvalonMcp.revokeProviderSession")(function* (id) {
          yield* base.revokeProviderSession(id);
          yield* tokens.revokeProviderSession(id);
          agentSessions.delete(id);
          helperSessions.delete(id);
        }),
        revokeThread: Effect.fn("AvalonMcp.revokeThread")(function* (threadId) {
          yield* base.revokeThread(threadId);
          yield* tokens.revokeThread(threadId);
          toolLists.delete(threadId);
          for (const [id, owner] of agentSessions) if (owner === threadId) agentSessions.delete(id);
          for (const [id, owner] of helperSessions)
            if (owner === threadId) helperSessions.delete(id);
        }),
        revokeAll: base.revokeAll.pipe(
          Effect.andThen(tokens.revokeAll),
          Effect.tap(() =>
            Effect.sync(() => {
              agentSessions.clear();
              helperSessions.clear();
              toolLists.clear();
            }),
          ),
        ),
        issue: Effect.fn("AvalonMcp.issue")(function* (request) {
          const issued = yield* base.issue(request);
          if (readsUntrusted(request.threadId)) {
            yield* base.revokeProviderSession(issued.config.providerSessionId);
            return issued;
          }
          yield* tokens.record(issued.config.authorizationHeader, {
            providerSessionId: issued.config.providerSessionId,
            threadId: request.threadId,
          });
          const isAgent = isAgentThread(request);
          if (isAgent) agentSessions.set(issued.config.providerSessionId, request.threadId);
          const isHelper =
            !isAgent &&
            request.subagent === true &&
            (yield* helperOf(request.threadId)) !== undefined;
          if (isHelper) helperSessions.set(issued.config.providerSessionId, request.threadId);
          return isAgent || isHelper
            ? {
                config: {
                  ...issued.config,
                  endpoint: issued.config.endpoint.replace(/\/mcp$/, "/avalon/mcp"),
                },
              }
            : issued;
        }),
      });
      return Context.make(McpSessionRegistry.McpSessionRegistry, wrapped).pipe(
        Context.add(AvalonAgentSessions, {
          resolveAgent,
          recordToolList,
          lastToolList,
          helperOf: (id) => helperSessions.get(id),
        }),
        Context.add(AvalonIssuedTokens.AvalonIssuedTokens, tokens.service),
      );
    }),
  ).pipe(Layer.provide(base));
