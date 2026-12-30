import { AVALON_OUTSIDE_MEDIA_ROUTE } from "@t3tools/contracts/avalonOutsideMedia";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import { requestUrl } from "../../requestUrl.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonOutsideMedia } from "./AvalonOutsideMedia.ts";
import { authorizeOutsideMediaClaim } from "./messageMedia.ts";
import { verifyOutsideMediaToken } from "./tokens.ts";

const refused = () =>
  HttpServerResponse.empty({
    status: 404,
    headers: {
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });

/**
 * Own-server outside media route (`/api/avalon/outside-media/<signed-token>/<label>`).
 * Verifies the signed claim, checks live session and message sight on every request, then
 * delegates fetching, byte sniffing, streaming, Range handling, and disk caching to `AvalonOutsideMedia`.
 */
export const layer = HttpRouter.add(
  "GET",
  `${AVALON_OUTSIDE_MEDIA_ROUTE}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    if (Option.isNone(url)) return refused();
    const suffix = url.value.pathname.slice(`${AVALON_OUTSIDE_MEDIA_ROUTE}/`.length);
    const slash = suffix.indexOf("/");
    if (slash <= 0) return refused();
    const token = suffix.slice(0, slash);
    const claims = yield* verifyOutsideMediaToken(yield* AssetSigner, token);
    if (Option.isNone(claims)) return refused();
    const allowed = yield* authorizeOutsideMediaClaim(claims.value);
    if (!allowed) return refused();

    const outsideMediaOption = yield* Effect.serviceOption(AvalonOutsideMedia);
    const avalon = yield* Effect.serviceOption(AvalonServer);
    const media = Option.isSome(outsideMediaOption)
      ? outsideMediaOption.value
      : Option.match(
          Option.flatMap(avalon, (server) => server.services),
          {
            onNone: () => undefined,
            onSome: (services) => Context.get(services, AvalonOutsideMedia),
          },
        );
    if (media === undefined) return refused();

    return yield* media.serve({
      url: claims.value.url,
      method: request.method === "HEAD" ? "HEAD" : "GET",
      rangeHeader: request.method === "GET" ? request.headers.range : undefined,
      onlyImage: claims.value.mediaKind === "favicon",
      viewer: claims.value.reader,
      cacheScope: claims.value.orgId,
    });
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon outside media request failed.", cause).pipe(Effect.as(refused())),
    ),
  ),
  // The path carries a signed token; spans and request logs record it as REDACTED.
  { redactedParams: ["*"] },
);
