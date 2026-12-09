import { assert, describe, it } from "@effect/vitest";
import { McpProtocol, McpSchema, McpServer } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";

import { guarded } from "./EgressGuard.ts";
import * as McpGateway from "./McpGateway.ts";

const TOOL = new McpSchema.Tool({ name: "ping", inputSchema: { type: "object" } });

const text = (value: string) =>
  new McpSchema.CallToolResult({ content: [{ type: "text", text: value }] });

const makeServer = (
  protocols: readonly [McpProtocol.ProtocolAdapter, ...Array<McpProtocol.ProtocolAdapter>] = [
    McpProtocol.v2026_07_28,
    McpProtocol.v2025_11_25,
  ],
) => {
  const tools = Layer.effectDiscard(
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      // oxlint-disable-next-line t3code/no-raw-mcp-registration -- fake vendor MCP server for gateway tests.
      yield* server.addTool({
        tool: TOOL,
        annotations: Context.empty(),
        handle: () => Effect.succeed(text("pong")),
      });
    }),
  );
  return HttpRouter.toWebHandler(
    tools.pipe(
      Layer.provideMerge(
        McpServer.layerHttp({
          name: "fake",
          version: "1.0.0",
          path: "/mcp",
          protocols,
        }),
      ),
    ),
    { disableLogger: true },
  );
};

const makeTarget = (
  connectionId: string,
  host: string,
  key: string,
  protocolVersion: string | null = null,
): McpGateway.GatewayTarget => ({
  connectionId,
  url: `https://${host}/mcp`,
  protocolVersion,
  headers: Redacted.make({ authorization: `Bearer ${key}` }),
  credentials: Redacted.make([key]),
});

const gatewayLayer = (fakeFetch: typeof globalThis.fetch) =>
  McpGateway.layer.pipe(
    Layer.provide(
      guarded.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fakeFetch)),
      ),
    ),
  );

const rpcMethod = async (request: Request): Promise<string | undefined> => {
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => undefined);
  return Predicate.hasProperty(body, "method") && typeof body.method === "string"
    ? body.method
    : undefined;
};

describe("KinMcpGateway single-flight opening", () => {
  it.effect(
    "does not block callTool or invalidate on connection B while connection A is stalled",
    () =>
      Effect.gen(function* () {
        const srvA = makeServer();
        const srvB = makeServer();
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => Promise.all([srvA.dispose(), srvB.dispose()])),
        );

        const aOpening = Promise.withResolvers<void>();
        const releaseA = Promise.withResolvers<void>();

        const fakeFetch: typeof globalThis.fetch = Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const req = new Request(input, init);
            const host = new URL(req.url).hostname;
            if (host === "a.example.com") {
              const method = await rpcMethod(req);
              if (method === "server/discover" || method === "initialize") {
                aOpening.resolve();
                await releaseA.promise;
              }
              return srvA.handler(req);
            }
            return srvB.handler(req);
          },
          { preconnect() {} },
        );

        const targetA = makeTarget("conn-a", "a.example.com", "key-a");
        const targetB = makeTarget("conn-b", "b.example.com", "key-b");

        yield* Effect.gen(function* () {
          const gateway = yield* McpGateway.KinMcpGateway;
          const fiberA = yield* gateway.callTool(targetA, TOOL, {}).pipe(Effect.forkChild);
          yield* Effect.promise(() => aOpening.promise);

          // Connection B opens, runs a tool, and invalidates while A is still stalled.
          const resultB = yield* gateway.callTool(targetB, TOOL, {});
          assert.deepStrictEqual(resultB.content, [{ type: "text", text: "pong" }]);
          yield* gateway.invalidate("conn-b");

          releaseA.resolve();
          const resultA = yield* Fiber.join(fiberA);
          assert.deepStrictEqual(resultA.content, [{ type: "text", text: "pong" }]);
        }).pipe(Effect.provide(gatewayLayer(fakeFetch)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "returns from invalidate immediately mid-handshake and lets a new key open without waiting",
    () =>
      Effect.gen(function* () {
        const srv = makeServer();
        yield* Effect.addFinalizer(() => Effect.promise(() => srv.dispose()));

        const oldOpening = Promise.withResolvers<void>();
        const releaseOld = Promise.withResolvers<void>();
        const toolCallAuthHeaders: Array<string | null> = [];

        const fakeFetch: typeof globalThis.fetch = Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const req = new Request(input, init);
            const method = await rpcMethod(req);
            const auth = req.headers.get("authorization");
            if (method === "server/discover" && auth === "Bearer old-key") {
              oldOpening.resolve();
              await releaseOld.promise;
            }
            if (method === "tools/call") {
              toolCallAuthHeaders.push(auth);
            }
            return srv.handler(req);
          },
          { preconnect() {} },
        );

        const oldTarget = makeTarget("conn-a", "a.example.com", "old-key");
        const newTarget = makeTarget("conn-a", "a.example.com", "new-key");

        yield* Effect.gen(function* () {
          const gateway = yield* McpGateway.KinMcpGateway;
          const oldCall = yield* gateway
            .callTool(oldTarget, TOOL, {})
            .pipe(Effect.exit, Effect.forkChild);
          yield* Effect.promise(() => oldOpening.promise);

          // Invalidate completes immediately even though the old handshake is still blocked.
          yield* gateway.invalidate("conn-a");

          // A subsequent call with the rotated key succeeds immediately without waiting for the old handshake.
          const newResult = yield* gateway.callTool(newTarget, TOOL, {});
          assert.deepStrictEqual(newResult.content, [{ type: "text", text: "pong" }]);
          assert.deepStrictEqual(toolCallAuthHeaders, ["Bearer new-key"]);

          releaseOld.resolve();
          const oldExit = yield* Fiber.join(oldCall);
          assert.isTrue(Exit.isFailure(oldExit));
        }).pipe(Effect.provide(gatewayLayer(fakeFetch)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shares a single handshake across concurrent callTool requests for the same connectionId",
    () =>
      Effect.gen(function* () {
        const srv = makeServer([McpProtocol.v2025_11_25]);
        yield* Effect.addFinalizer(() => Effect.promise(() => srv.dispose()));

        const initStarted = Promise.withResolvers<void>();
        const releaseInit = Promise.withResolvers<void>();
        let initializeCount = 0;

        const fakeFetch: typeof globalThis.fetch = Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const req = new Request(input, init);
            const method = await rpcMethod(req);
            if (method === "initialize") {
              initializeCount += 1;
              initStarted.resolve();
              await releaseInit.promise;
            }
            return srv.handler(req);
          },
          { preconnect() {} },
        );

        const target = makeTarget("conn-shared", "shared.example.com", "key-s", "2025-11-25");

        yield* Effect.gen(function* () {
          const gateway = yield* McpGateway.KinMcpGateway;
          const f1 = yield* gateway.callTool(target, TOOL, {}).pipe(Effect.forkChild);
          yield* Effect.promise(() => initStarted.promise);
          const f2 = yield* gateway.callTool(target, TOOL, {}).pipe(Effect.forkChild);
          const f3 = yield* gateway.callTool(target, TOOL, {}).pipe(Effect.forkChild);
          yield* Effect.yieldNow;

          releaseInit.resolve();
          const results = yield* Fiber.joinAll([f1, f2, f3]);
          assert.strictEqual(initializeCount, 1);
          assert.strictEqual(results.length, 3);
          for (const result of results) {
            assert.deepStrictEqual(result.content, [{ type: "text", text: "pong" }]);
          }
        }).pipe(Effect.provide(gatewayLayer(fakeFetch)));
      }).pipe(Effect.scoped),
  );

  it.effect("does not cancel a shared handshake when one waiting caller is interrupted", () =>
    Effect.gen(function* () {
      const srv = makeServer([McpProtocol.v2025_11_25]);
      yield* Effect.addFinalizer(() => Effect.promise(() => srv.dispose()));

      const initStarted = Promise.withResolvers<void>();
      const releaseInit = Promise.withResolvers<void>();
      let initializeCount = 0;

      const fakeFetch: typeof globalThis.fetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const req = new Request(input, init);
          const method = await rpcMethod(req);
          if (method === "initialize") {
            initializeCount += 1;
            initStarted.resolve();
            await releaseInit.promise;
          }
          return srv.handler(req);
        },
        { preconnect() {} },
      );

      const target = makeTarget("conn-int", "int.example.com", "key-i", "2025-11-25");

      yield* Effect.gen(function* () {
        const gateway = yield* McpGateway.KinMcpGateway;
        const waiter1 = yield* gateway.callTool(target, TOOL, {}).pipe(Effect.forkChild);
        yield* Effect.promise(() => initStarted.promise);
        const waiter2 = yield* gateway.callTool(target, TOOL, {}).pipe(Effect.forkChild);
        yield* Effect.yieldNow;

        // Interrupt the first caller that initiated the handshake.
        yield* Fiber.interrupt(waiter1);

        // Release the handshake; the second waiter must still succeed on the same opening.
        releaseInit.resolve();
        const result2 = yield* Fiber.join(waiter2);
        assert.strictEqual(initializeCount, 1);
        assert.deepStrictEqual(result2.content, [{ type: "text", text: "pong" }]);
      }).pipe(Effect.provide(gatewayLayer(fakeFetch)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "closes the Scope of an invalidated in-flight handshake on arrival without populating open",
    () =>
      Effect.gen(function* () {
        const srv = makeServer([McpProtocol.v2025_11_25]);
        yield* Effect.addFinalizer(() => Effect.promise(() => srv.dispose()));

        const initStarted = Promise.withResolvers<void>();
        const releaseInit = Promise.withResolvers<void>();
        const deletedSession = Promise.withResolvers<string | null>();
        let initializeCount = 0;
        let firstSessionId: string | null = null;

        const fakeFetch: typeof globalThis.fetch = Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const req = new Request(input, init);
            if (req.method === "DELETE") {
              deletedSession.resolve(req.headers.get("mcp-session-id"));
              return srv.handler(req);
            }
            const method = await rpcMethod(req);
            if (method === "initialize") {
              initializeCount += 1;
              if (initializeCount === 1) {
                initStarted.resolve();
                await releaseInit.promise;
              }
            }
            const res = await srv.handler(req);
            if (method === "initialize" && firstSessionId === null) {
              firstSessionId = res.headers.get("mcp-session-id");
            }
            return res;
          },
          { preconnect() {} },
        );

        const target = makeTarget("conn-clean", "clean.example.com", "key-c", "2025-11-25");

        yield* Effect.gen(function* () {
          const gateway = yield* McpGateway.KinMcpGateway;
          const first = yield* gateway
            .callTool(target, TOOL, {})
            .pipe(Effect.exit, Effect.forkChild);
          yield* Effect.promise(() => initStarted.promise);

          yield* gateway.invalidate("conn-clean");
          releaseInit.resolve();
          yield* Fiber.join(first);

          // Scope.close on the discarded 2025-11-25 session sends HTTP DELETE for its session ID.
          const closedId = yield* Effect.promise(() => deletedSession.promise);
          assert.isNotNull(firstSessionId);
          assert.strictEqual(closedId, firstSessionId);

          // Because open was not populated, the next callTool opens a fresh session.
          const second = yield* gateway.callTool(target, TOOL, {});
          assert.deepStrictEqual(second.content, [{ type: "text", text: "pong" }]);
          assert.strictEqual(initializeCount, 2);
        }).pipe(Effect.provide(gatewayLayer(fakeFetch)));
      }).pipe(Effect.scoped),
  );

  it.effect("cleans up in-flight map entry on failed handshake so subsequent calls retry", () =>
    Effect.gen(function* () {
      const srv = makeServer();
      yield* Effect.addFinalizer(() => Effect.promise(() => srv.dispose()));

      let failNext = true;
      const fakeFetch: typeof globalThis.fetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const req = new Request(input, init);
          if (failNext) {
            failNext = false;
            return new Response(null, { status: 503 });
          }
          return srv.handler(req);
        },
        { preconnect() {} },
      );

      const target = makeTarget("conn-fail", "fail.example.com", "key-f");

      yield* Effect.gen(function* () {
        const gateway = yield* McpGateway.KinMcpGateway;
        const failed = yield* gateway.callTool(target, TOOL, {}).pipe(Effect.flip);
        assert.strictEqual(failed.reason, "unreachable");

        const recovered = yield* gateway.callTool(target, TOOL, {});
        assert.deepStrictEqual(recovered.content, [{ type: "text", text: "pong" }]);
      }).pipe(Effect.provide(gatewayLayer(fakeFetch)));
    }).pipe(Effect.scoped),
  );
});
