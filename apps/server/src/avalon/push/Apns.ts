// oxlint-disable effecttsgo/node-builtin-import -- The .p8 file and APNs' HTTP/2 API.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp2 from "node:http2";

import {
  AVALON_PUSH_KEPT_MS,
  type AvalonApsEnvironment,
  type AvalonPushSendingStatus,
  type AvalonPushToken,
} from "@t3tools/contracts/avalonPush";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { signJwt } from "../signJwt.ts";
import {
  isRetryablePushServerError,
  noSlot,
  type PushSlot,
  retryPush,
  type StillWanted,
} from "./retryPush.ts";

const ORIGINS: Record<AvalonApsEnvironment, string> = {
  development: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};
// APNs refuses tokens older than an hour and throttles ones renewed more often than every 20 minutes.
const JWT_TTL_MS = 40 * 60 * 1000;
const JWT_MIN_RENEW_MS = 20 * 60 * 1000;
const REQUEST_TIMEOUT = "10 seconds";

export type AvalonApnsCredentials = {
  readonly keyId: string;
  readonly teamId: string;
  /** The Avalon build's bundle id, sent as `apns-topic`. */
  readonly topic: string;
  readonly key: NodeCrypto.KeyObject;
};

export type AvalonApnsPush = {
  readonly token: AvalonPushToken;
  readonly environment: AvalonApsEnvironment;
  readonly payload: unknown;
  /** `apns-collapse-id`: a newer push with the same id replaces the shown one. At most 64 bytes. */
  readonly collapseId?: string;
  /**
   * Apple's background push (`apns-push-type: background`, priority 5): `content-available` alone
   * in `aps`, waking the app if iOS lets it, never alerting by itself.
   */
  readonly background?: true;
};

/**
 * `status` 0 means APNs never answered (network, timeout); nothing was delivered.
 * `timestamp` is when APNs last knew the token was valid, sent with a 410.
 */
export type AvalonApnsResult = {
  readonly status: number;
  readonly reason: string | undefined;
  readonly timestamp?: number;
};

export class AvalonApnsTransport extends Context.Service<
  AvalonApnsTransport,
  {
    readonly status: AvalonPushSendingStatus;
    /** `wanted` is asked before each retry after a wait; false keeps the last answer. */
    readonly send: (
      push: AvalonApnsPush,
      slot?: PushSlot,
      wanted?: StillWanted,
    ) => Effect.Effect<AvalonApnsResult>;
  }
>()("t3/avalon/push/Apns/AvalonApnsTransport") {}

export const apnsProviderToken = (credentials: AvalonApnsCredentials, nowMs: number) =>
  signJwt(
    { alg: "ES256", kid: credentials.keyId, key: credentials.key },
    { iss: credentials.teamId, iat: Math.floor(nowMs / 1000) },
  );

export const apnsRequestHeaders = (
  credentials: AvalonApnsCredentials,
  push: AvalonApnsPush,
  jwt: string,
  nowMs: number,
) => ({
  ":method": "POST",
  ":path": `/3/device/${push.token}`,
  authorization: `bearer ${jwt}`,
  "apns-topic": credentials.topic,
  "apns-push-type": push.background === true ? "background" : "alert",
  "apns-priority": push.background === true ? "5" : "10",
  // Never delivered once the host has forgotten it sent it.
  "apns-expiration": String(Math.floor((nowMs + AVALON_PUSH_KEPT_MS) / 1000)),
  "content-type": "application/json",
  ...(push.collapseId === undefined ? {} : { "apns-collapse-id": push.collapseId }),
});

/**
 * Reads `AVALON_APNS_KEY_FILE` (the `.p8` from Apple, kept outside the repo), `AVALON_APNS_KEY_ID`,
 * `AVALON_APNS_TEAM_ID` and `AVALON_APNS_TOPIC`. Anything missing or unreadable leaves push off;
 * it never stops Avalon from starting.
 */
export const loadApnsCredentials = Effect.fn("AvalonApns.loadCredentials")(function* () {
  const config = yield* Config.all({
    keyFile: Config.String("AVALON_APNS_KEY_FILE").pipe(Config.option),
    keyId: Config.String("AVALON_APNS_KEY_ID").pipe(Config.option),
    teamId: Config.String("AVALON_APNS_TEAM_ID").pipe(Config.option),
    topic: Config.String("AVALON_APNS_TOPIC").pipe(Config.option),
  }).pipe(Effect.orElseSucceed(() => undefined));
  if (config === undefined) return yield* Effect.fail("invalid APNs configuration");
  const values = [config.keyFile, config.keyId, config.teamId, config.topic];
  if (values.every(Option.isNone)) return yield* Effect.fail("no APNs key is configured");
  if (
    Option.isNone(config.keyFile) ||
    Option.isNone(config.keyId) ||
    Option.isNone(config.teamId) ||
    Option.isNone(config.topic)
  )
    return yield* Effect.fail(
      "set all of AVALON_APNS_KEY_FILE, AVALON_APNS_KEY_ID, AVALON_APNS_TEAM_ID and AVALON_APNS_TOPIC",
    );
  const path = config.keyFile.value;
  const key = yield* Effect.try({
    try: () => NodeCrypto.createPrivateKey(NodeFS.readFileSync(path, "utf8")),
    // The message would name the file's contents on a parse error; say only what failed.
    catch: () => "AVALON_APNS_KEY_FILE isn't a readable .p8 key",
  });
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1")
    return yield* Effect.fail("AVALON_APNS_KEY_FILE isn't an APNs (P-256) key");
  return {
    keyId: config.keyId.value,
    teamId: config.teamId.value,
    topic: config.topic.value,
    key,
  } satisfies AvalonApnsCredentials;
});

const post = (
  session: NodeHttp2.ClientHttp2Session,
  headers: NodeHttp2.OutgoingHttpHeaders,
  body: string,
) =>
  Effect.callback<AvalonApnsResult, Error>((resume) => {
    const request = session.request(headers);
    let status = 0;
    const chunks: Array<Buffer> = [];
    request.on("response", (response) => {
      status = Number(response[":status"] ?? 0);
    });
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let parsed: unknown;
      try {
        parsed = text.length > 0 ? JSON.parse(text) : undefined;
      } catch {
        parsed = undefined;
      }
      const fields = typeof parsed === "object" && parsed !== null ? parsed : {};
      const reason = "reason" in fields ? String(fields.reason) : undefined;
      const timestamp =
        "timestamp" in fields && typeof fields.timestamp === "number"
          ? fields.timestamp
          : undefined;
      resume(Effect.succeed({ status, reason, ...(timestamp === undefined ? {} : { timestamp }) }));
    });
    request.on("error", (error: Error) => resume(Effect.fail(error)));
    request.end(body);
    return Effect.sync(() => request.close(NodeHttp2.constants.NGHTTP2_CANCEL));
  });

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const unconfigured = (reason: string) =>
  Effect.logInfo(`Avalon push is off: ${reason}.`).pipe(
    Effect.as(
      AvalonApnsTransport.of({
        status: "unconfigured",
        send: Effect.fn("AvalonApnsTransport.sendUnconfigured")(function* () {
          return yield* Effect.succeed({ status: 0, reason: "unconfigured" });
        }),
      }),
    ),
  );

const unreachable: AvalonApnsResult = { status: 0, reason: "transport" };
// An idle HTTP/2 connection can be dead without erroring, so one unused this long is replaced.
const SESSION_IDLE_MS = 5 * 60 * 1000;

/** The ready transport. `origin` exists so tests can point it at a local HTTP/2 server. */
export const makeApnsTransport = Effect.fn("AvalonApns.makeTransport")(function* (
  credentials: AvalonApnsCredentials,
  origin: (environment: AvalonApsEnvironment) => string = (environment) => ORIGINS[environment],
) {
  type Open = { readonly session: NodeHttp2.ClientHttp2Session; usedAt: number };
  const sessions = new Map<AvalonApsEnvironment, Open>();
  let jwt: { readonly value: string; readonly at: number } | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const open of sessions.values()) open.session.close();
      sessions.clear();
    }),
  );

  const sessionFor = Effect.fnUntraced(function* (environment: AvalonApsEnvironment) {
    const now = yield* Clock.currentTimeMillis;
    const open = sessions.get(environment);
    if (open !== undefined && !open.session.closed && !open.session.destroyed) {
      if (now - open.usedAt < SESSION_IDLE_MS) {
        open.usedAt = now;
        return open.session;
      }
      sessions.delete(environment);
      open.session.close();
    }
    const session = NodeHttp2.connect(origin(environment));
    const drop = () => {
      if (sessions.get(environment)?.session === session) sessions.delete(environment);
    };
    session.on("error", drop);
    session.on("close", drop);
    session.on("goaway", drop);
    session.unref();
    sessions.set(environment, { session, usedAt: now });
    return session;
  });

  // A dead connection never errors on its own, so a timeout must end it or every push stalls.
  const discard = (environment: AvalonApsEnvironment, session: NodeHttp2.ClientHttp2Session) =>
    Effect.sync(() => {
      if (sessions.get(environment)?.session === session) sessions.delete(environment);
      session.destroy();
    });

  const providerToken = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (jwt === undefined || now - jwt.at >= JWT_TTL_MS)
      jwt = { value: apnsProviderToken(credentials, now), at: now };
    return jwt;
  });

  const attempt = Effect.fnUntraced(function* (push: AvalonApnsPush, body: string, token: string) {
    const session = yield* sessionFor(push.environment);
    const now = yield* Clock.currentTimeMillis;
    const result = yield* post(
      session,
      apnsRequestHeaders(credentials, push, token, now),
      body,
    ).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.tapError(() => discard(push.environment, session)),
      Effect.catch((error) =>
        Effect.logWarning("Avalon push couldn't reach APNs.", { error: String(error) }).pipe(
          Effect.as(unreachable),
        ),
      ),
    );
    if (isRetryablePushServerError(result.status)) yield* discard(push.environment, session);
    return result;
  });

  return AvalonApnsTransport.of({
    status: "ready",
    send: Effect.fn("AvalonApnsTransport.send")(function* (
      push: AvalonApnsPush,
      slot: PushSlot = noSlot,
      wanted?: StillWanted,
    ) {
      const body = yield* encodeJson(push.payload).pipe(Effect.option);
      if (Option.isNone(body)) {
        yield* Effect.logWarning("Avalon push payload isn't JSON.");
        return { status: 0, reason: "payload" };
      }
      const token = yield* providerToken;
      const send = (bearer: string) => slot(attempt(push, body.value, bearer));
      return yield* retryPush(
        send(token.value),
        Effect.fnUntraced(function* (result: AvalonApnsResult) {
          if (result.reason === "InvalidProviderToken")
            yield* Effect.logError(
              "APNs refused the Avalon provider token: check AVALON_APNS_KEY_ID, AVALON_APNS_TEAM_ID and the key.",
            );
          if (result.reason !== "ExpiredProviderToken") return result;
          // A concurrent send already renewed it; reuse that instead of signing another.
          if (jwt !== undefined && jwt.at > token.at) return yield* send(jwt.value);
          const now = yield* Clock.currentTimeMillis;
          // APNs throttles provider tokens renewed more often than every 20 minutes.
          if (now - token.at < JWT_MIN_RENEW_MS) {
            yield* Effect.logWarning("APNs called a fresh Avalon provider token expired.");
            return result;
          }
          jwt = { value: apnsProviderToken(credentials, now), at: now };
          return yield* send(jwt.value);
        }),
        wanted,
      );
    }),
  });
});

const make = Effect.gen(function* () {
  const loaded = yield* Effect.result(loadApnsCredentials());
  if (loaded._tag === "Failure") return yield* unconfigured(loaded.failure);
  const credentials = loaded.success;
  yield* Effect.logInfo("Avalon push is on.", {
    topic: credentials.topic,
    keyId: credentials.keyId,
  });
  return yield* makeApnsTransport(credentials);
});

export const layer = Layer.effect(AvalonApnsTransport, make);
