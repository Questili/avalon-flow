import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { inbound } from "./Inbound.ts";

it.effect("passes on a reply that carries no body, as a server ending a session sends", () =>
  Effect.gen(function* () {
    const http = inbound(yield* HttpClient.HttpClient, []);
    for (const status of [204, 205, 304])
      assert.strictEqual((yield* http.del("https://mcp.example.com/mcp")).status, status);
  }).pipe(
    Effect.provide(
      FetchHttpClient.layer.pipe(
        Layer.provide(
          Layer.succeed(
            FetchHttpClient.Fetch,
            Object.assign(
              (() => {
                const statuses = [204, 205, 304];
                return async () => new Response(null, { status: statuses.shift()! });
              })(),
              { preconnect() {} },
            ),
          ),
        ),
      ),
    ),
  ),
);

it.effect("never hands on an error body cut short: only its status, as valid JSON-RPC", () =>
  Effect.gen(function* () {
    const http = inbound(yield* HttpClient.HttpClient, []);
    const long = yield* (yield* http.post("https://mcp.example.com/mcp")).json;
    assert.deepStrictEqual(long, {
      jsonrpc: "2.0",
      id: null,
      error: { code: 0, message: "", data: { status: 400 } },
    });
    // A short one is passed on whole, as the error's data.
    const short = yield* (yield* http.post("https://mcp.example.com/mcp")).json;
    assert.deepStrictEqual(short, {
      jsonrpc: "2.0",
      id: null,
      error: { code: 0, message: "", data: { message: "Invented: bad filter" } },
    });
  }).pipe(
    Effect.provide(
      FetchHttpClient.layer.pipe(
        Layer.provide(
          Layer.succeed(
            FetchHttpClient.Fetch,
            Object.assign(
              (() => {
                const bodies = [
                  { message: `Invented: ${"x".repeat(20_000)}` },
                  { message: "Invented: bad filter" },
                ];
                return async () =>
                  new Response(JSON.stringify(bodies.shift()), {
                    status: 400,
                    headers: { "content-type": "application/json" },
                  });
              })(),
              { preconnect() {} },
            ),
          ),
        ),
      ),
    ),
  ),
);
