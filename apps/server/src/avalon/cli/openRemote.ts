import {
  AuthAccessTokenType,
  AuthEnvironmentBootstrapTokenType,
  AuthStandardClientScopes,
  AuthTokenExchangeGrantType,
} from "@t3tools/contracts/auth";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@t3tools/contracts/environment";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Rpc from "effect/rpc/Rpc";
import * as Socket from "effect/socket/Socket";
import * as ServerConfig from "../../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuthRuntime.ts";
import { AVALON_HOST_SUBJECT } from "../auth/sessionHooks.ts";

/**
 * What `openRemote` runs on: the host's auth over the running server's database as it stands,
 * no setup or migration of it, and fetch for the token exchange.
 */
export const remoteLayer = (config: ServerConfig.ServerConfig["Service"]) =>
  Layer.merge(
    EnvironmentAuth.layerServerCli.pipe(
      Layer.provide(ServerConfig.layer(config)),
      Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn")),
    ),
    FetchHttpClient.layer,
  );

const AccessToken = Schema.Struct({ access_token: Schema.String });
const Ticket = Schema.Struct({ ticket: Schema.String });

/** Pairs a short-lived owner session with the running server; the scope revokes it. */
export const openRemote = Effect.fn("avalon.cli.openRemote")(function* <R extends Rpc.Any, E>(
  origin: string,
  group: RpcGroup.RpcGroup<R>,
  labelPrefix: string,
  unreachable: E,
) {
  // No cause: socket and fetch errors can carry the one-use ticket in their URL.
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const tag = Buffer.from(yield* (yield* SecureRandom.SecureRandom).randomBytes(4)).toString("hex");
  const label = `${labelPrefix} ${tag}`;
  const pairing = yield* auth.createPairingLink({
    label,
    subject: AVALON_HOST_SUBJECT,
    scopes: AuthStandardClientScopes,
  });
  yield* Effect.addFinalizer(() =>
    Effect.andThen(
      Effect.ignore(auth.revokePairingLink(pairing.id)),
      auth.listSessions().pipe(
        Effect.flatMap((sessions) =>
          Effect.forEach(
            sessions.filter((session) => session.client.label === label),
            (session) => auth.revokeSession(session.sessionId),
            { discard: true },
          ),
        ),
        Effect.ignore,
      ),
    ),
  );
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const post = <A>(request: HttpClientRequest.HttpClientRequest, schema: Schema.Decoder<A>) =>
    http.execute(request).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.mapError(() => unreachable),
    );
  const { access_token } = yield* post(
    HttpClientRequest.post(new URL("/oauth/token", origin)).pipe(
      HttpClientRequest.bodyUrlParams({
        grant_type: AuthTokenExchangeGrantType,
        subject_token: pairing.credential,
        subject_token_type: AuthEnvironmentBootstrapTokenType,
        requested_token_type: AuthAccessTokenType,
      }),
    ),
    AccessToken,
  );
  const { ticket } = yield* post(
    HttpClientRequest.post(new URL("/api/auth/websocket-ticket/rpc", origin)).pipe(
      HttpClientRequest.setHeaders({
        authorization: `Bearer ${access_token}`,
        [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
      }),
    ),
    Ticket,
  );
  const wsUrl = new URL("/ws", origin);
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
  wsUrl.searchParams.set(ORCHESTRATION_PROTOCOL_QUERY_PARAM, ORCHESTRATION_PROTOCOL_VERSION_TEXT);
  wsUrl.searchParams.set("wsTicket", ticket);
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(Socket.layerWebSocket(wsUrl.href)),
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
  const client = yield* RpcClient.make(group).pipe(Effect.provideContext(protocol));
  return client;
});
