import {
  AVALON_INVITE_ACCEPT_ROUTE,
  AVALON_INVITE_APP_ROUTE,
  AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
  AvalonAppScheme,
  AvalonChatError,
  AVALON_INVITE_LOOK_ROUTE,
  AvalonInviteAcceptRequest,
  AvalonInviteLook,
  sessionIsChatOnly,
  type AvalonInviteAppResult,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Context from "effect/Context";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { deriveAuthClientMetadata } from "../../auth/utils.ts";
import { requestUrl } from "../../requestUrl.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { companyName } from "../work/companyProfile.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as People from "./AvalonPeople.ts";

const decodeLook = Schema.decodeUnknownEffect(AvalonInviteLook);
// An org id, an invite id and a digest; anything near this size is not one.
const LOOK_BODY_BYTES = 1024;
const isChatError = Schema.is(AvalonChatError);
/**
 * 400 is the link's own refusal, which the apps read as used or expired. Whatever else went wrong
 * says nothing about the link, so it is a 500 they may try again. Neither says why.
 */
const refusedOrFailed = (error: unknown) =>
  Effect.succeed(
    HttpServerResponse.empty({
      status: isChatError(error) && error.reason !== "unavailable" ? 400 : 500,
    }),
  );
const badBody = () => HttpServerResponse.empty({ status: 400 });
const decodeAccept = Schema.decodeUnknownEffect(AvalonInviteAcceptRequest);
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const auth = yield* EnvironmentAuth;
    // A fork that brands its app differently sets its own scheme; Avalon's app registers `kin://`.
    const appScheme = yield* Config.schema(AvalonAppScheme, "AVALON_APP_SCHEME").pipe(
      Config.withDefault("kin"),
      Effect.catch((error) =>
        Effect.logError(
          "Invalid AVALON_APP_SCHEME; invite pages offer kin://.",
          error.message,
        ).pipe(Effect.as("kin")),
      ),
    );
    yield* router.add(
      "GET",
      AVALON_INVITE_APP_ROUTE,
      Effect.gen(function* () {
        const { services } = yield* AvalonServer;
        if (Option.isNone(services)) return HttpServerResponse.empty({ status: 503 });
        const { orgId } = Context.get(services.value, AvalonIdentity).owner;
        const result: AvalonInviteAppResult = {
          appScheme,
          companyName: yield* companyName(orgId).pipe(Effect.provideContext(services.value)),
        };
        return yield* HttpServerResponse.json(result, { headers: { "cache-control": "no-store" } });
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500 }))),
    );
    yield* router.add(
      "POST",
      AVALON_INVITE_LOOK_ROUTE,
      Effect.gen(function* () {
        const { services } = yield* AvalonServer;
        if (Option.isNone(services)) return HttpServerResponse.empty({ status: 503 });
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (Number(request.headers["content-length"] ?? "0") > LOOK_BODY_BYTES)
          return HttpServerResponse.empty({ status: 413 });
        const input = yield* request.json.pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(LOOK_BODY_BYTES)),
          Effect.flatMap(decodeLook),
          Effect.option,
        );
        if (Option.isNone(input)) return badBody();
        const people = yield* People.make.pipe(Effect.provideContext(services.value));
        return yield* HttpServerResponse.json(yield* people.lookAtInvite(input.value), {
          headers: { "cache-control": "no-store" },
        });
      }).pipe(Effect.catch(refusedOrFailed)),
    );
    const accept = Effect.gen(function* () {
      const avalon = yield* AvalonServer;
      if (Option.isNone(avalon.services)) return HttpServerResponse.empty({ status: 503 });
      const request = yield* HttpServerRequest.HttpServerRequest;
      const input = yield* request.json.pipe(Effect.flatMap(decodeAccept), Effect.option);
      if (Option.isNone(input)) return badBody();
      const people = yield* People.make.pipe(Effect.provideContext(avalon.services.value));
      const client = deriveAuthClientMetadata({ request });
      // Native phone networking uses OkHttp or CFNetwork, not a browser user agent.
      const deviceType =
        !client.userAgent || /(?:^okhttp\/|\bCFNetwork\/)/i.test(client.userAgent)
          ? "mobile"
          : client.deviceType;
      const result = yield* people.accept({ ...input.value, deviceType });
      return yield* HttpServerResponse.json(result, { headers: { "cache-control": "no-store" } });
    }).pipe(Effect.catch(refusedOrFailed));
    // A phone app from before the rename asks at the old address and refuses to follow a redirect.
    for (const path of [AVALON_INVITE_ACCEPT_ROUTE, "/kin/invites/accept"] as const)
      yield* router.add("POST", path, accept);
    // A browser keeps the session as the app's own cookie; script never holds the token.
    yield* router.add(
      "POST",
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        // The cookie this sets is a session, so the request gets the checks a cookie request
        // does; a JSON body also keeps plain cross-site forms out.
        if (!(yield* auth.isBrowserOriginAllowed(request)))
          return HttpServerResponse.empty({ status: 403 });
        if (
          request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
          "application/json"
        )
          return HttpServerResponse.empty({ status: 415 });
        const avalon = yield* AvalonServer;
        if (Option.isNone(avalon.services)) return HttpServerResponse.empty({ status: 503 });
        const input = yield* request.json.pipe(Effect.flatMap(decodeAccept), Effect.option);
        if (Option.isNone(input)) return badBody();
        const session = yield* auth.getSessionState(request).pipe(Effect.option);
        if (Option.isNone(session)) return HttpServerResponse.empty({ status: 500 });
        if (
          session.value.authenticated &&
          (!sessionIsChatOnly(session.value) || input.value.replace !== true)
        ) {
          return HttpServerResponse.empty({
            status: 409,
            headers: { "cache-control": "no-store" },
          });
        }
        const secure = Option.exists(requestUrl(request), (url) => url.protocol === "https:");
        return yield* Effect.gen(function* () {
          // A browser says what it is through its user agent, not the request body.
          const deviceType = deriveAuthClientMetadata({ request }).deviceType;
          const result = yield* (yield* People.make).accept({ ...input.value, deviceType });
          return yield* HttpServerResponse.empty({
            status: 204,
            headers: { "cache-control": "no-store" },
          }).pipe(
            HttpServerResponse.setCookie((yield* SessionStore).cookieName, result.accessToken, {
              expires: DateTime.toDate(DateTime.makeUnsafe(result.expiresAt)),
              httpOnly: true,
              path: "/",
              sameSite: "lax",
              secure,
            }),
          );
        }).pipe(Effect.provideContext(avalon.services.value));
      }).pipe(Effect.catch(refusedOrFailed)),
    );
  }),
);
