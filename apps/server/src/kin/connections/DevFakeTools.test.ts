// @effect-diagnostics nodeBuiltinImport:off - a loopback server that must never be reached.
import * as NodeHttp from "node:http";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import { vi } from "vite-plus/test";

import { ServerConfig } from "../../config.ts";
import * as DevFakeMail from "./DevFakeMail.ts";
import { devFakeToolsIn } from "./DevFakeTools.ts";
import type { Resolve } from "./EgressGuard.ts";
import { urlRefusal } from "./EgressGuard.ts";
import { FAKE_TOOLS_URL, makeFakeTools } from "./FakeTools.ts";

const withServer = (devUrl: URL | undefined) =>
  Layer.effect(
    ServerConfig,
    Effect.map(ServerConfig, (config) => ({ ...config, devUrl })),
  ).pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "kin-fake-tools-" })),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_DEV_FAKE_TOOLS: "1" })),
    ),
  );
const devServer = withServer(new URL("http://127.0.0.1:5733"));

/** A loopback server counting every request that reaches it. */
const loopback = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ readonly server: NodeHttp.Server; readonly hits: Array<string> }>((resolve) => {
        const hits: Array<string> = [];
        const server = NodeHttp.createServer((request, response) => {
          hits.push(request.url ?? "");
          response.end("LOOPBACK_SECRET_REACHED");
        });
        server.listen(0, "127.0.0.1", () => resolve({ server, hits }));
      }),
  ),
  ({ server }) => Effect.promise(() => new Promise<void>((done) => server.close(() => done()))),
);

it.effect("a release build never turns the fake vendor on, whatever its flags", () =>
  Effect.gen(function* () {
    for (const channel of ["stable", "nightly", "preview"] as const)
      assert.isUndefined(yield* devFakeToolsIn(channel).pipe(Effect.provide(devServer)), channel);
    assert.isUndefined(yield* devFakeToolsIn("dev").pipe(Effect.provide(withServer(undefined))));
    assert.isDefined(yield* devFakeToolsIn("dev").pipe(Effect.provide(devServer)));
    // The fake's own address passes the guard like any public one; this machine never does.
    assert.isUndefined(urlRefusal(new URL(FAKE_TOOLS_URL)));
  }),
);

it.effect("with the fake vendor on, any other host still goes out through the guarded lookup", () =>
  Effect.gen(function* () {
    // The second review's egress sent other hosts to `globalThis.fetch`, which follows redirects
    // and never runs the guarded lookup.
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("LOOPBACK_SECRET_REACHED"));
    try {
      const client = yield* HttpClient.HttpClient.pipe(
        Effect.provide(DevFakeMail.egress.pipe(Layer.provide(devServer))),
      );
      const outcome = yield* client.get("https://redirector.example/mcp").pipe(Effect.exit);
      assert.strictEqual(outcome._tag, "Failure");
      assert.strictEqual(fetch.mock.calls.length, 0);
    } finally {
      fetch.mockRestore();
    }
  }),
);

it.effect(
  "the fake answers only its exact host, beneath the guard: no redirect followed, no private address reached",
  () =>
    Effect.gen(function* () {
      const { server, hits } = yield* loopback;
      const port = (server.address() as { port: number }).port;
      const secret = `http://127.0.0.1:${port}/secret`;
      const asked: Array<string> = [];
      const resolve: Resolve = (hostname, _options, callback) => {
        asked.push(hostname);
        callback(null, [
          { address: hostname.startsWith("private.") ? "10.0.0.5" : "127.0.0.1", family: 4 },
        ]);
      };
      const redirecting = {
        owns: (url: URL) => url.protocol === "https:" && url.host === "tools.fake-vendor.example",
        handle: (fallback: typeof globalThis.fetch) =>
          Object.assign(
            async (input: string | URL | Request, init?: RequestInit) => {
              const request = new Request(input, init);
              return new URL(request.url).host === "tools.fake-vendor.example"
                ? new Response(null, { status: 302, headers: { location: secret } })
                : fallback(request);
            },
            { preconnect() {} },
          ),
      };
      const client = yield* HttpClient.HttpClient.pipe(
        Effect.provide(DevFakeMail.guardedWithFakes([redirecting], resolve)),
      );
      const fails = (url: string) =>
        client.get(url).pipe(
          Effect.flip,
          Effect.map((error) => error.message),
        );

      // A redirect from the fake itself is refused, never followed to this machine.
      assert.include(yield* fails("https://tools.fake-vendor.example/mcp"), "redirect (302)");
      // Other hosts resolve through the guarded lookup: loopback and private answers refused.
      yield* fails("https://redirector.example/mcp");
      yield* fails("https://private.example/mcp");
      // Hosts that only look like the fake's get no special treatment.
      yield* fails("https://tools.fake-vendor.example.something/mcp");
      yield* fails("https://evil.tools.fake-vendor.example/mcp");
      yield* fails("https://tools.fake-vendor.example:8443/mcp");
      // Literal addresses never get that far.
      assert.include(yield* fails(secret), "https");
      assert.include(yield* fails(`https://127.0.0.1:${port}/secret`), "public internet");

      assert.deepStrictEqual(asked, [
        "redirector.example",
        "private.example",
        "tools.fake-vendor.example.something",
        "evil.tools.fake-vendor.example",
        "tools.fake-vendor.example",
      ]);
      assert.deepStrictEqual(hits, []);

      // The real fake vendor answers its own host without a lookup.
      const vendor = makeFakeTools(`${process.cwd()}/no-such-fake-tools.json`);
      const tools = yield* HttpClient.HttpClient.pipe(
        Effect.provide(DevFakeMail.guardedWithFakes([vendor], resolve)),
      );
      const before = asked.length;
      const answered = yield* tools.post(FAKE_TOOLS_URL).pipe(Effect.exit);
      assert.strictEqual(asked.length, before);
      assert.strictEqual(answered._tag, "Success");
    }).pipe(Effect.scoped),
);
