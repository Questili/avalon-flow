import { sessionIsChatOnly } from "@t3tools/contracts/auth";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import {
  AVALON_INVITE_ACCEPT_ROUTE,
  AVALON_INVITE_APP_ROUTE,
  AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
  AvalonAppScheme,
  AVALON_INVITE_LOOK_ROUTE,
  AvalonInviteAcceptRequest,
  AvalonInviteLook,
  type AvalonInviteAppResult,
} from "@t3tools/contracts/avalonPeople";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import { isChatOnly } from "../../auth/chatOnlyConfig.ts";
import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { deriveAuthClientMetadata } from "../../auth/utils.ts";
import { requestUrl } from "../../requestUrl.ts";
import { signOutOwnSession } from "../auth/signOut.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { companyName } from "../work/companyProfile.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as People from "./AvalonPeople.ts";
import { makeJoinAnswers } from "./joinAnswers.ts";

const decodeLook = Schema.decodeUnknownEffect(AvalonInviteLook);
// An org id, an invite id and a digest; anything near this size is not one.
const LOOK_BODY_BYTES = 1024;
// Secret + optional label, deviceType and replace flag; rejects oversized unauthenticated payloads.
const ACCEPT_BODY_BYTES = 4096;
const ACCEPT_RATE_WINDOW_MS = 60_000;
const ACCEPT_RATE_MAX_ATTEMPTS = 20;
const ACCEPT_RATE_MAX_KEYS = 4_096;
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
const tooLarge = () =>
  HttpServerResponse.empty({ status: 413, headers: { "cache-control": "no-store" } });
const tooMany = (retryAfterSeconds: number) =>
  HttpServerResponse.empty({
    status: 429,
    headers: {
      "cache-control": "no-store",
      "retry-after": String(Math.max(1, retryAfterSeconds)),
    },
  });
const decodeAccept = Schema.decodeUnknownEffect(AvalonInviteAcceptRequest);

const isBodyLimitError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  const outer = "reason" in error ? error.reason : undefined;
  if (outer === "BodyTooLarge") return true;
  if (outer && typeof outer === "object" && "reason" in outer && outer.reason === "BodyTooLarge") {
    return true;
  }
  return false;
};

const readBoundedAccept = Effect.fn("AvalonPeopleHttp.readBoundedAccept")(function* (
  request: HttpServerRequest.HttpServerRequest,
) {
  if (Number(request.headers["content-length"] ?? "0") > ACCEPT_BODY_BYTES) {
    return { _tag: "too_large" } as const;
  }
  const raw = yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(ACCEPT_BODY_BYTES)),
    Effect.result,
  );
  if (raw._tag === "Failure") {
    return isBodyLimitError(raw.failure)
      ? ({ _tag: "too_large" } as const)
      : ({ _tag: "bad_body" } as const);
  }
  const decoded = yield* decodeAccept(raw.success).pipe(Effect.option);
  return Option.isSome(decoded)
    ? ({ _tag: "ok", value: decoded.value } as const)
    : ({ _tag: "bad_body" } as const);
});

const makeIpRateLimiter = () => {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const sweep = (now: number) => {
    for (const [key, entry] of buckets) {
      if (now >= entry.resetAt) buckets.delete(key);
    }
    if (buckets.size >= ACCEPT_RATE_MAX_KEYS) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
  };
  return (key: string, now: number): number | null => {
    const existing = buckets.get(key);
    if (existing !== undefined && now < existing.resetAt) {
      if (existing.count >= ACCEPT_RATE_MAX_ATTEMPTS) {
        return Math.ceil((existing.resetAt - now) / 1000);
      }
      existing.count += 1;
      return null;
    }
    if (buckets.size >= ACCEPT_RATE_MAX_KEYS) sweep(now);
    buckets.set(key, { count: 1, resetAt: now + ACCEPT_RATE_WINDOW_MS });
    return null;
  };
};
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
        const session = Option.filter(
          yield* auth.authenticateHttpRequest(request).pipe(Effect.option),
          ({ scopes }) => isChatOnly([...scopes]),
        );
        const seen = yield* people.lookAtInvite(input.value, Option.getOrUndefined(session));
        return yield* HttpServerResponse.json(seen, {
          headers: { "cache-control": "no-store" },
        });
      }).pipe(Effect.catch(refusedOrFailed)),
    );
    const checkAcceptRate = makeIpRateLimiter();
    const answerJoin = yield* makeJoinAnswers(yield* Effect.scope);
    const rateLimitAccept = Effect.fn("AvalonPeopleHttp.rateLimitAccept")(function* (
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const client = deriveAuthClientMetadata({ request });
      const retryAfter = checkAcceptRate(
        client.ipAddress ?? "unknown",
        yield* Clock.currentTimeMillis,
      );
      return { client, retryAfter };
    });
    const accept = Effect.gen(function* () {
      const avalon = yield* AvalonServer;
      if (Option.isNone(avalon.services)) return HttpServerResponse.empty({ status: 503 });
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { client, retryAfter } = yield* rateLimitAccept(request);
      if (retryAfter !== null) return tooMany(retryAfter);
      const parsed = yield* readBoundedAccept(request);
      if (parsed._tag === "too_large") return tooLarge();
      if (parsed._tag === "bad_body") return badBody();
      const people = yield* People.make.pipe(Effect.provideContext(avalon.services.value));
      // Native phone networking uses OkHttp or CFNetwork, not a browser user agent.
      const deviceType =
        !client.userAgent || /(?:^okhttp\/|\bCFNetwork\/)/i.test(client.userAgent)
          ? "mobile"
          : client.deviceType;
      const result = yield* answerJoin(
        parsed.value,
        people.accept({ ...parsed.value, deviceType }),
      ).pipe(Effect.provideContext(avalon.services.value));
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
        const { client, retryAfter } = yield* rateLimitAccept(request);
        if (retryAfter !== null) return tooMany(retryAfter);
        const avalon = yield* AvalonServer;
        if (Option.isNone(avalon.services)) return HttpServerResponse.empty({ status: 503 });
        const parsed = yield* readBoundedAccept(request);
        if (parsed._tag === "too_large") return tooLarge();
        if (parsed._tag === "bad_body") return badBody();
        const session = yield* auth.getSessionState(request).pipe(Effect.option);
        if (Option.isNone(session)) return HttpServerResponse.empty({ status: 500 });
        if (
          session.value.authenticated &&
          (!sessionIsChatOnly(session.value) || parsed.value.replace !== true)
        ) {
          return HttpServerResponse.empty({
            status: 409,
            headers: { "cache-control": "no-store" },
          });
        }
        const secure = Option.exists(requestUrl(request), (url) => url.protocol === "https:");
        return yield* Effect.gen(function* () {
          // A browser says what it is through its user agent, not the request body.
          const deviceType = client.deviceType;
          const people = yield* People.make;
          const result = yield* answerJoin(
            parsed.value,
            people.accept({ ...parsed.value, deviceType }),
          );
          // The cookie this replaces was the last hold on the previous person's session. A repeated
          // join can already carry the cookie it is given again: that session stays.
          if (
            session.value.authenticated &&
            session.value.sessionId !== undefined &&
            session.value.sessionId !== result.sessionId
          )
            yield* signOutOwnSession(auth, session.value.sessionId).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning(
                  "Avalon Flow couldn't sign out the person a browser switched from",
                  {
                    cause,
                  },
                ),
              ),
            );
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
