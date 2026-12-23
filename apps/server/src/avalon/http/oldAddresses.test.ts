import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer } from "effect/http";

import * as OldAddresses from "./oldAddresses.ts";

it.effect("sends each address from before the rename to today's, keeping method and query", () =>
  Effect.gen(function* () {
    const { handler, dispose } = HttpRouter.toWebHandler(
      OldAddresses.layer.pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    for (const [method, old, now] of [
      ["GET", "/kin", "/avalon"],
      ["GET", "/kin/env/org/chat?message=m", "/avalon/env/org/chat?message=m"],
      ["POST", "/kin/you/mcp", "/avalon/you/mcp"],
      ["POST", "/kin/invites/accept", "/avalon/invites/accept"],
      ["GET", "/api/kin/files/f-1?download=1", "/api/avalon/files/f-1?download=1"],
      ["GET", "/kin/files?next=/kin/x", "/avalon/files?next=/kin/x"],
    ] as const) {
      const answer = yield* Effect.promise(() =>
        handler(new Request(`http://team.example${old}`, { method })),
      );
      assert.deepEqual([answer.status, answer.headers.get("location")], [308, now], old);
    }
  }).pipe(Effect.scoped),
);
