// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects the real TLS socket before and at the deadline.
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";

import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as TestClock from "effect/testing/TestClock";

import {
  guard,
  guardedLookup,
  insideClient,
  insideOnly,
  layerWithGuardedLookup,
  urlRefusal,
} from "./EgressGuard.ts";

const loopback = (connected?: () => void) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ server: NodeNet.Server; sockets: Array<NodeNet.Socket> }>(
          (resolve, reject) => {
            const sockets: Array<NodeNet.Socket> = [];
            const server = NodeNet.createServer((socket) => {
              sockets.push(socket);
              connected?.();
            });
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => resolve({ server, sockets }));
          },
        ),
    ),
    ({ server, sockets }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => resolve());
          }),
      ),
  ).pipe(
    Effect.map(({ server, sockets }) => ({
      url: `https://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}`,
      sockets,
    })),
  );

// The raw client is tested against a literal loopback address; no resolver or external host.
const realClient = layerWithGuardedLookup(() => {
  throw new Error("Unexpected name lookup");
});

describe("EgressGuard", () => {
  it("refuses addresses that aren't public https", () => {
    for (const url of [
      "http://mcp.example.com/mcp",
      "https://127.0.0.1/mcp",
      "https://10.0.0.1/mcp",
      "https://100.100.100.100/mcp",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/mcp",
      "https://[fd00::1]/mcp",
      "https://localhost/mcp",
      "https://printer.local/mcp",
      "https://box.tailnet.ts.net/mcp",
      "https://intranet/mcp",
      "https://name:secret@mcp.example.com/mcp",
    ])
      assert.isDefined(urlRefusal(new URL(url)), url);
    assert.isUndefined(urlRefusal(new URL("https://mcp.example.com/mcp")));
    assert.isUndefined(urlRefusal(new URL("https://93.184.216.34/mcp")));
  });

  it("refuses a public name that resolves to a private address", async () => {
    const lookup = (addresses: ReadonlyArray<string>) =>
      guardedLookup((_host, _options, callback) =>
        callback(
          null,
          addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
        ),
      );
    const run = (addresses: ReadonlyArray<string>) =>
      new Promise<{ error: Error | null; address: unknown }>((resolve) =>
        lookup(addresses)("mcp.example.com", {}, (error, address) => resolve({ error, address })),
      );
    assert.strictEqual((await run(["93.184.216.34"])).address, "93.184.216.34");
    for (const rebound of [["10.0.0.5"], ["93.184.216.34", "127.0.0.1"], ["fd00::1"], []])
      assert.strictEqual((await run(rebound)).error?.name, "EgressRefused", rebound.join(","));
  });

  it("lifts the inside refusal for the one allowed host, never for a metadata address", () => {
    const at = (address: string) => new URL(`https://${address}/mcp`);
    for (const host of ["10.0.0.7", "nas.local", "box.tailnet.ts.net", "100.64.0.9", "fd00::1"])
      assert.isDefined(insideOnly(at(host.includes(":") ? `[${host}]` : host)), host);
    assert.isUndefined(urlRefusal(at("10.0.0.7"), "10.0.0.7"));
    assert.isUndefined(urlRefusal(at("NAS.local"), "nas.local"));
    assert.isDefined(urlRefusal(at("10.0.0.8"), "10.0.0.7"));
    assert.isDefined(urlRefusal(new URL("http://10.0.0.7/mcp"), "10.0.0.7"));
    for (const never of [
      "169.254.169.254",
      "[fd00:ec2::254]",
      "metadata.google.internal",
      "[::ffff:10.0.0.7]",
      "0.0.0.0",
    ]) {
      const host = never.replace(/^\[|\]$/g, "");
      assert.isUndefined(insideOnly(at(never)), never);
      assert.isDefined(urlRefusal(at(never), host), never);
    }
    assert.isUndefined(insideOnly(at("mcp.example.com")));
  });

  it("lets only the allowed name resolve inside, and never to a metadata address", async () => {
    const run = (host: string, addresses: ReadonlyArray<string>, allowed?: string) =>
      new Promise<{ error: Error | null; address: unknown }>((resolve) =>
        guardedLookup(
          (_host, _options, callback) =>
            callback(
              null,
              addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
            ),
          allowed,
        )(host, {}, (error, address) => resolve({ error, address })),
      );
    assert.strictEqual((await run("nas.example", ["10.0.0.5"], "nas.example")).address, "10.0.0.5");
    assert.strictEqual((await run("NAS.example", ["10.0.0.5"], "nas.example")).address, "10.0.0.5");
    for (const [host, addresses] of [
      ["other.example", ["10.0.0.5"]],
      ["nas.example", ["169.254.169.254"]],
      ["nas.example", ["10.0.0.5", "169.254.169.254"]],
      ["nas.example", ["224.0.0.1"]],
    ] as const)
      assert.strictEqual(
        (await run(host, addresses, "nas.example")).error?.name,
        "EgressRefused",
        `${host} ${addresses.join(",")}`,
      );
    assert.strictEqual((await run("nas.example", ["10.0.0.5"])).error?.name, "EgressRefused");
  });

  it.effect("opens an allowed connection's socket inside, on its own client only", () =>
    Effect.gen(function* () {
      const accepted = yield* Deferred.make<void>();
      const { url } = yield* loopback(() => Deferred.doneUnsafe(accepted, Effect.void));
      const port = new URL(url).port;
      const toLoopback: Parameters<typeof insideClient>[0] = (_host, _options, callback) =>
        callback(null, [{ address: "127.0.0.1", family: 4 }]);
      const lookupRefused = (error: HttpClientError.HttpClientError) =>
        error.reason._tag === "TransportError" &&
        Predicate.hasProperty(error.reason.cause, "name") &&
        error.reason.cause.name === "EgressRefused";
      const shared = yield* HttpClient.get(`https://nas.example:${port}/mcp`).pipe(
        Effect.provide(layerWithGuardedLookup(toLoopback)),
        Effect.flip,
      );
      assert.isTrue(lookupRefused(shared), "the shared client refuses the inside address");
      const own = yield* insideClient(toLoopback)("nas.example");
      const other = yield* own.get(`https://other.example:${port}/mcp`).pipe(Effect.flip);
      assert.isTrue(lookupRefused(other), "the allowance is for its one host");
      assert.isFalse(yield* Deferred.isDone(accepted), "no socket opened yet");
      const request = yield* own.get(`https://nas.example:${port}/mcp`).pipe(Effect.forkChild);
      yield* Deferred.await(accepted);
      yield* Fiber.interrupt(request);
    }).pipe(Effect.scoped),
  );

  it.effect("rejects an invalid header as a transport error without opening a socket", () =>
    Effect.gen(function* () {
      const { url, sockets } = yield* loopback();
      const error = yield* HttpClient.get(url, { headers: { authorization: "Bearer k€y" } }).pipe(
        Effect.provide(realClient),
        Effect.flip,
      );
      assert.strictEqual(error.reason._tag, "TransportError");
      if (error.reason._tag === "TransportError")
        assert.propertyVal(error.reason.cause, "code", "ERR_INVALID_CHAR");
      assert.isEmpty(sockets);
    }).pipe(Effect.scoped),
  );

  it.effect("times out a stalled TLS connection after ten seconds", () =>
    Effect.gen(function* () {
      using dial = vi.spyOn(NodeHttps.Agent.prototype, "createConnection");
      const accepted = yield* Deferred.make<void>();
      const { url } = yield* loopback(() => Deferred.doneUnsafe(accepted, Effect.void));
      const request = yield* HttpClient.get(url).pipe(
        Effect.provide(realClient),
        Effect.flip,
        Effect.forkChild,
      );
      yield* Deferred.await(accepted);
      const socket = dial.mock.results[0]?.value;
      assert.isDefined(socket);
      yield* TestClock.adjust("9999 millis");
      assert.isFalse(socket?.destroyed);
      yield* TestClock.adjust("1 millis");
      assert.isTrue(socket?.destroyed, "the connect deadline must destroy the pending socket");
      const error = yield* Fiber.join(request);
      assert.strictEqual(error.reason._tag, "TransportError");
      if (error.reason._tag === "TransportError")
        assert.propertyVal(error.reason.cause, "code", "EAVALONCONNECTTIMEOUT");
    }).pipe(Effect.scoped),
  );

  const seen: Array<string> = [];
  const fetch: typeof globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Request(input, init).url);
      return Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://169.254.169.254/latest/meta-data" },
        }),
      );
    },
    { preconnect() {} },
  );

  it.effect("never follows a redirect", () =>
    Effect.gen(function* () {
      const client = guard(yield* HttpClient.HttpClient);
      const error = yield* client.get("https://mcp.example.com/mcp").pipe(Effect.flip);
      assert.include(error.message, "redirect (302)");
      assert.deepStrictEqual(seen, ["https://mcp.example.com/mcp"]);
      const refused = yield* client.get("https://10.0.0.1/mcp").pipe(Effect.flip);
      assert.include(refused.message, "public internet addresses");
      assert.strictEqual(seen.length, 1);
    }).pipe(
      Effect.provide(
        FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
      ),
    ),
  );
});
