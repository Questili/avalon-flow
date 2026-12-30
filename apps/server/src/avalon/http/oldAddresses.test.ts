import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as OldAddresses from "./oldAddresses.ts";

it.effect(
  "sends old addresses to today's, but answers in place the pages today's desktop app watches",
  () =>
    Effect.gen(function* () {
      const { handler, dispose } = HttpRouter.toWebHandler(
        Layer.merge(
          OldAddresses.layer,
          OldAddresses.layerPages(Effect.succeed(HttpServerResponse.text("the web app"))),
        ).pipe(Layer.provide(HttpServer.layerServices)),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      for (const [method, old, now] of [
        ["GET", "/kin/env/org/chat?message=m", "/avalon/env/org/chat?message=m"],
        ["POST", "/kin/you/mcp", "/avalon/you/mcp"],
        ["GET", "/api/kin/files/f-1?download=1", "/api/avalon/files/f-1?download=1"],
        ["GET", "/kin/files?next=/kin/x", "/avalon/files?next=/kin/x"],
      ] as const) {
        const answer = yield* Effect.promise(() =>
          handler(new Request(`http://team.example${old}`, { method })),
        );
        assert.deepEqual([answer.status, answer.headers.get("location")], [308, now], old);
      }
      for (const page of ["/kin", "/kin/invite", "/avalon/invite"]) {
        const answer = yield* Effect.promise(() =>
          handler(new Request(`http://team.example${page}`)),
        );
        assert.deepEqual(
          [answer.status, yield* Effect.promise(() => answer.text())],
          [200, "the web app"],
          page,
        );
      }
    }).pipe(Effect.scoped),
);
