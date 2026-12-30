import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_EXPORT_TOO_LARGE, AVALON_EXPORT_ROUTE } from "@t3tools/contracts/avalonFinance";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { downloadContentDisposition } from "../../http.ts";
import { requestUrl } from "../../requestUrl.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { exportZip, readExportToken, theOrgOwner } from "./exportBundle.ts";

const refused = () =>
  HttpServerResponse.empty({ status: 404, headers: { "cache-control": "no-store" } });

/**
 * "Download everything": the link `avalon.work.exportLink` made names the org and the session it
 * was made for. Each fetch checks the signature, the session still being signed in, and that
 * session's person still being the owner, then streams the zip as it is written.
 */
export const layer = HttpRouter.add(
  "GET",
  `${AVALON_EXPORT_ROUTE}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    if (Option.isNone(url)) return refused();
    const [token, name] = url.value.pathname.slice(`${AVALON_EXPORT_ROUTE}/`.length).split("/");
    if (token === undefined || name === undefined) return refused();
    const claims = yield* readExportToken(token, yield* AssetSigner);
    if (Option.isNone(claims)) return refused();
    const avalon = yield* AvalonServer;
    if (Option.isNone(avalon.services)) return refused();
    const services = avalon.services.value;
    const session = yield* (yield* SessionStore)
      .getActive(AuthSessionId.make(claims.value.reader))
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isNone(session)) return refused();
    const orgId = AvalonOrgId.make(claims.value.orgId);
    const zip = yield* Effect.gen(function* () {
      const people = yield* Context.get(services, AvalonIdentity).resolve(session.value);
      const owner = yield* theOrgOwner(people, orgId);
      return yield* exportZip(orgId, owner.personId);
    }).pipe(Effect.provideContext(services), Effect.result);
    if (zip._tag === "Failure")
      return zip.failure.reason === "limit"
        ? HttpServerResponse.text(AVALON_EXPORT_TOO_LARGE, {
            status: 413,
            headers: { "cache-control": "no-store" },
          })
        : refused();
    const body = zip.success.pipe(
      Stream.tapError((cause) => Effect.logWarning("Avalon export stopped part way.", cause)),
      Stream.provideContext(services),
    );
    return HttpServerResponse.stream(body, {
      contentType: "application/zip",
      headers: {
        "cache-control": "private, no-store",
        "content-disposition": downloadContentDisposition(decodeURIComponent(name)),
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    });
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon export refused.", cause).pipe(Effect.as(refused())),
    ),
  ),
  // The path carries a signed token; spans and request logs record it as REDACTED.
  { redactedParams: ["*"] },
);
