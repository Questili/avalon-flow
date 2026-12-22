import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

/**
 * Bookmarks, unused invites, coding agents' keys and installed apps still hold this host's `/kin`
 * addresses. A 308 keeps the method and body, and a browser carries the fragment (an invite's
 * secret) over by itself.
 */
const redirect = Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
  HttpServerResponse.empty({
    status: 308,
    headers: {
      location: request.url.replace(/^(\/api)?\/kin(?=[/?]|$)/, "$1/avalon"),
      "cache-control": "no-store",
    },
  }),
);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    for (const path of ["/kin", "/kin/*", "/api/kin/*"] as const)
      yield* router.add("*", path, redirect);
  }),
);
