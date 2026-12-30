// oxlint-disable effecttsgo/node-builtin-import -- The service-account key file.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import {
  AVALON_PUSH_KEPT_MS,
  type AvalonPushSendingStatus,
  type AvalonPushToken,
} from "@t3tools/contracts/avalonPush";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { signJwt } from "../signJwt.ts";
import {
  isTransientPushStatus,
  noSlot,
  type PushSlot,
  retryAfterHeader,
  retryPush,
  retryTransient,
  type StillWanted,
} from "./retryPush.ts";

export const FCM_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_ORIGIN = "https://fcm.googleapis.com";
// Google's access tokens last an hour; one is renewed this long before it ends.
const ASSERTION_TTL_S = 60 * 60;
const RENEW_BEFORE_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT = "10 seconds";

export type AvalonFcmCredentials = {
  readonly projectId: string;
  readonly clientEmail: string;
  readonly key: NodeCrypto.KeyObject;
};

/** An FCM HTTP V1 `message` less its token: data-only, so the app shows it with its buttons. */
export type AvalonFcmPush = {
  readonly token: AvalonPushToken;
  readonly data: Readonly<Record<string, string>>;
  readonly priority: "HIGH" | "NORMAL";
};

/**
 * `status` 0 means FCM never answered; `reason` is FCM's `errorCode`, else the error's status.
 * `retryAfter` is FCM's `Retry-After` on a refusal that names one.
 */
export type AvalonFcmResult = {
  readonly status: number;
  readonly reason: string | undefined;
  readonly retryAfter?: Duration.Duration;
};

export class AvalonFcmTransport extends Context.Service<
  AvalonFcmTransport,
  {
    readonly status: AvalonPushSendingStatus;
    /** `wanted` is asked before each retry after a wait; false keeps the last answer. */
    readonly send: (
      push: AvalonFcmPush,
      slot?: PushSlot,
      wanted?: StillWanted,
    ) => Effect.Effect<AvalonFcmResult>;
  }
>()("t3/avalon/push/Fcm/AvalonFcmTransport") {}

const ServiceAccount = Schema.Struct({
  type: Schema.Literal("service_account"),
  project_id: Schema.NonEmptyString,
  client_email: Schema.NonEmptyString,
  private_key: Schema.NonEmptyString,
});
const decodeServiceAccount = Schema.decodeUnknownOption(Schema.fromJsonString(ServiceAccount));

/**
 * Reads `AVALON_FCM_SERVICE_ACCOUNT_FILE`, the service-account key from the Firebase project, kept
 * outside the repo; the project id is the file's. Unset or unreadable leaves Android push off.
 */
export const loadFcmCredentials = Effect.fn("AvalonFcm.loadCredentials")(function* () {
  const file = yield* Config.String("AVALON_FCM_SERVICE_ACCOUNT_FILE").pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  if (Option.isNone(file)) return yield* Effect.fail("no FCM service account is configured");
  const path = file.value;
  // Errors name what failed, never the file's contents.
  const text = yield* Effect.try({
    try: () => NodeFS.readFileSync(path, "utf8"),
    catch: () => "AVALON_FCM_SERVICE_ACCOUNT_FILE can't be read",
  });
  const account = decodeServiceAccount(text);
  if (Option.isNone(account))
    return yield* Effect.fail("AVALON_FCM_SERVICE_ACCOUNT_FILE isn't a service-account key");
  const key = yield* Effect.try({
    try: () => NodeCrypto.createPrivateKey(account.value.private_key),
    catch: () => "AVALON_FCM_SERVICE_ACCOUNT_FILE's private key doesn't load",
  });
  if (key.asymmetricKeyType !== "rsa")
    return yield* Effect.fail("AVALON_FCM_SERVICE_ACCOUNT_FILE's key isn't an RSA key");
  return {
    projectId: account.value.project_id,
    clientEmail: account.value.client_email,
    key,
  } satisfies AvalonFcmCredentials;
});

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** FCM's `errorCode` from `error.details`, else `error.status`. */
const fcmReason = (body: unknown) => {
  const error = field(body, "error");
  const details = field(error, "details");
  if (Array.isArray(details))
    for (const detail of details) {
      const code = field(detail, "errorCode");
      if (typeof code === "string") return code;
    }
  const status = field(error, "status");
  return typeof status === "string" ? status : undefined;
};

const unreachable: AvalonFcmResult = { status: 0, reason: "transport" };

export const makeFcmTransport = Effect.fn("AvalonFcm.makeTransport")(function* (
  credentials: AvalonFcmCredentials,
) {
  const http = yield* HttpClient.HttpClient;
  let access: { readonly value: string; readonly until: number } | undefined;
  // Sends run side by side; one exchange serves them all, whatever it ends in.
  let asking: Deferred.Deferred<string | undefined> | undefined;

  const post = (request: HttpClientRequest.HttpClientRequest) =>
    http.execute(request).pipe(
      Effect.flatMap((response) =>
        response.json.pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((body: unknown) => ({
            status: response.status,
            body,
            retryAfter: retryAfterHeader(response.headers["retry-after"]),
          })),
        ),
      ),
      Effect.timeout(REQUEST_TIMEOUT),
    );

  const exchange = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const iat = Math.floor(now / 1000);
    const claims = {
      iss: credentials.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: FCM_TOKEN_URL,
      iat,
      exp: iat + ASSERTION_TTL_S,
    };
    const ask = post(
      HttpClientRequest.post(FCM_TOKEN_URL).pipe(
        HttpClientRequest.bodyUrlParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: signJwt({ alg: "RS256", key: credentials.key }, claims),
        }),
      ),
    ).pipe(Effect.orElseSucceed(() => ({ status: 0, body: null, retryAfter: undefined })));
    // No answer, throttling or the server's own trouble is asked again; a refusal (400, 401, 403) isn't.
    const answer = yield* Effect.flatMap(ask, (first) => retryTransient(ask, first));
    const token = field(answer.body, "access_token");
    const lasts = field(answer.body, "expires_in");
    if (isTransientPushStatus(answer.status)) {
      yield* Effect.logWarning("Avalon couldn't get an FCM access token.", {
        status: answer.status,
      });
      return undefined;
    }
    if (answer.status !== 200 || typeof token !== "string") {
      yield* Effect.logError(
        "Google refused Avalon's FCM service account: check AVALON_FCM_SERVICE_ACCOUNT_FILE.",
        { status: answer.status },
      );
      return undefined;
    }
    const seconds = typeof lasts === "number" && lasts > 0 ? lasts : ASSERTION_TTL_S;
    access = { value: token, until: now + seconds * 1000 - RENEW_BEFORE_MS };
    return access.value;
  });

  // A send that finds an exchange under way takes its answer, a token or none; only a send that
  // comes after it has ended asks Google again.
  const accessToken = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (access !== undefined && now < access.until) return access.value;
    if (asking !== undefined) return yield* Deferred.await(asking);
    const answer = Deferred.makeUnsafe<string | undefined>();
    asking = answer;
    return yield* exchange.pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          asking = undefined;
          Deferred.doneUnsafe(
            answer,
            Effect.succeed(Exit.isSuccess(exit) ? exit.value : undefined),
          );
        }),
      ),
    );
  });

  const url = `${FCM_ORIGIN}/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`;
  const attempt = Effect.fnUntraced(function* (push: AvalonFcmPush, token: string) {
    const answer = yield* post(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyJsonUnsafe({
          message: {
            token: push.token,
            data: push.data,
            // Never delivered once the host has forgotten it sent it.
            android: { priority: push.priority, ttl: `${AVALON_PUSH_KEPT_MS / 1000}s` },
          },
        }),
      ),
    ).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Avalon push couldn't reach FCM.", { error: String(error) }).pipe(
          Effect.as(undefined),
        ),
      ),
    );
    if (answer === undefined) return unreachable;
    if (answer.status === 200) return { status: 200, reason: undefined } satisfies AvalonFcmResult;
    return {
      status: answer.status,
      reason: fcmReason(answer.body),
      ...(answer.retryAfter === undefined ? {} : { retryAfter: answer.retryAfter }),
    } satisfies AvalonFcmResult;
  });

  return AvalonFcmTransport.of({
    status: "ready",
    send: Effect.fn("AvalonFcmTransport.send")(function* (
      push: AvalonFcmPush,
      slot: PushSlot = noSlot,
      wanted?: StillWanted,
    ) {
      const token = yield* accessToken;
      if (token === undefined) return { status: 0, reason: "auth" };
      return yield* retryPush(
        slot(attempt(push, token)),
        Effect.fnUntraced(function* (result: AvalonFcmResult) {
          if (result.status !== 401) return result;
          if (access?.value === token) access = undefined;
          const renewed = yield* accessToken;
          return renewed === undefined ? result : yield* slot(attempt(push, renewed));
        }),
        wanted,
      );
    }),
  });
});

const make = Effect.gen(function* () {
  const loaded = yield* Effect.result(loadFcmCredentials());
  if (loaded._tag === "Failure") {
    yield* Effect.logInfo(`Avalon push to Android is off: ${loaded.failure}.`);
    return AvalonFcmTransport.of({
      status: "unconfigured",
      send: Effect.fn("AvalonFcmTransport.sendUnconfigured")(function* () {
        return yield* Effect.succeed({ status: 0, reason: "unconfigured" });
      }),
    });
  }
  yield* Effect.logInfo("Avalon push to Android is on.", { projectId: loaded.success.projectId });
  return yield* makeFcmTransport(loaded.success);
});

export const layer = Layer.effect(AvalonFcmTransport, make).pipe(
  Layer.provide(FetchHttpClient.layer),
);
