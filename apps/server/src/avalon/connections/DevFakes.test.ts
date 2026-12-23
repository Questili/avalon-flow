// oxlint-disable effecttsgo/node-builtin-import -- a loopback server that must never be reached, and the server's source read as text.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import { vi } from "vite-plus/test";

import { ServerConfig } from "../../config.ts";
import * as DevFakes from "./DevFakes.ts";
import * as DevFakeVendors from "./DevFakeVendors.ts";
import type { Resolve } from "./EgressGuard.ts";
import { FAKE_TOOLS_URL, makeFakeTools } from "./FakeTools.ts";

/** Every switch that ever turned a fake on, set, on a dev server. */
const EVERY_OLD_SWITCH = {
  AVALON_DEV_FAKE_MAIL: "google:accounts@ambermill.example",
  AVALON_DEV_FAKE_TOOLS: "1",
  AVALON_VERIFY_FAKE_MAIL: "google:accounts@ambermill.example",
  AVALON_VERIFY_FAKE_TOOLS: "1",
  AVALON_VERIFY_SERVER_ENTRY: "scripts/avalon-verify-server.ts",
  T3CODE_TELEMETRY_CHANNEL: "dev",
  VITE_DEV_SERVER_URL: "http://127.0.0.1:5733",
};
const devServer = Layer.effect(
  ServerConfig,
  Effect.map(ServerConfig, (config) => ({ ...config, devUrl: new URL("http://127.0.0.1:5733") })),
).pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-fake-tools-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown(EVERY_OLD_SWITCH))),
);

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

/** Every file the shipped server loads, following its relative imports from its entries. */
const shippedFiles = () => {
  const src = NodePath.resolve(import.meta.dirname, "../..");
  const seen = new Set<string>();
  const queue = ["bin.ts", "binMain.ts"].map((entry) => NodePath.join(src, entry));
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file) || !NodeFS.existsSync(file)) continue;
    seen.add(file);
    const text = NodeFS.readFileSync(file, "utf8");
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*"(\.{1,2}\/[^"]+\.ts)"/g))
      queue.push(NodePath.resolve(NodePath.dirname(file), spec!));
  }
  return seen;
};

it("the shipped server never loads a fake vendor, nor reads a switch that would add one", () => {
  const files = shippedFiles();
  const names = [...files].map((file) => NodePath.basename(file));
  assert.isAbove(files.size, 500);
  assert.include(names, "DevFakes.ts");
  for (const fake of ["DevFakeVendors.ts", "FakeMail.ts", "FakeTools.ts"])
    assert.notInclude(names, fake);
  const switches = Object.keys(EVERY_OLD_SWITCH).filter((name) => name.startsWith("AVALON_"));
  for (const file of files) {
    const text = NodeFS.readFileSync(file, "utf8");
    for (const name of switches) assert.notInclude(text, name, NodePath.basename(file));
  }
});

it.effect("started the normal way with every old switch set, connections have no fake", () =>
  Effect.gen(function* () {
    assert.isUndefined(yield* DevFakes.AvalonDevFakes);
    const client = yield* HttpClient.HttpClient.pipe(Effect.provide(DevFakes.egress));
    const outcome = yield* client.post(FAKE_TOOLS_URL).pipe(Effect.exit);
    assert.strictEqual(outcome._tag, "Failure");
  }).pipe(Effect.provide(devServer)),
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
        Effect.provide(DevFakes.egress),
        Effect.provideService(
          DevFakes.AvalonDevFakes,
          DevFakeVendors.avalonDevFakes({ tools: true }),
        ),
      );
      const outcome = yield* client.get("https://redirector.example/mcp").pipe(Effect.exit);
      assert.strictEqual(outcome._tag, "Failure");
      assert.strictEqual(fetch.mock.calls.length, 0);
    } finally {
      fetch.mockRestore();
    }
  }).pipe(Effect.provide(devServer)),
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
        Effect.provide(DevFakeVendors.guardedWithFakes([redirecting], resolve)),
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
        Effect.provide(DevFakeVendors.guardedWithFakes([vendor], resolve)),
      );
      const before = asked.length;
      const answered = yield* tools.post(FAKE_TOOLS_URL).pipe(Effect.exit);
      assert.strictEqual(asked.length, before);
      assert.strictEqual(answered._tag, "Success");
    }).pipe(Effect.scoped),
);
