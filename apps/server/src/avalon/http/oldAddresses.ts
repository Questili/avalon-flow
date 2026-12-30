import { AVALON_INVITE_SENT_PATH } from "@t3tools/shared/avalonJoinLink";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/**
 * Bookmarks, coding agents' keys and installed apps still hold this host's `/kin` addresses. A 308
 * keeps the method and body. The addresses an installed app can't follow a redirect from are
 * answered in place: the two pages below, and the routes that take an invite or a recovery code.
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
    for (const path of ["/kin/*", "/api/kin/*"] as const) yield* router.add("*", path, redirect);
  }),
);

/**
 * The web app's pages. Desktop apps installed before the rename learn that an invite opened, and
 * that its page was left for the chats, from these two old addresses, so neither redirects.
 */
export const layerPages = <E, R>(
  page: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Layer.mergeAll(
    HttpRouter.add("GET", "*", page),
    HttpRouter.add("GET", "/kin", page),
    HttpRouter.add("GET", AVALON_INVITE_SENT_PATH, page),
  );
