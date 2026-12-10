// A bearer session from before key-bound pairing moves onto this device's key: a one-time link
// for exactly its own scopes, which `access:write` already allows, redeemed with the key. The old
// session is not revoked, as that also ends Kin's coding-agent keys made on it (docs/kin/auth.md).
import {
  AuthAccessWriteScope,
  AuthGrantScope,
  type ExecutionEnvironmentDescriptor,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import { exchangeRemoteDpopAccessToken, fetchRemoteSessionState } from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import { DpopConnectionCredential } from "../connection/catalog.ts";
import * as ConnectionCredentialStore from "../connection/credentialStore.ts";
import { environmentEndpointUrl } from "../environment/endpoint.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { executeEnvironmentHttpRequest, makeEnvironmentHttpApiGroupClient } from "../rpc/http.ts";

const REQUEST_TIMEOUT_MS = 8_000;
const isGrantScope = Schema.is(AuthGrantScope);

interface KeyBoundMoveInput {
  /** The credential store key of the saved direct route. */
  readonly connectionId: string;
  readonly httpBaseUrl: string;
  readonly bearerToken: string;
}

/**
 * `authorizeBearer` for a saved direct route. Once a bearer authorization works and the
 * key-bound credential is saved in its place, it authorizes with that instead; anything that
 * stops the move keeps the bearer one. One try per route for the life of the resolver, so a
 * session that can't move asks the host once.
 */
export const makeAuthorizeBearer = Effect.gen(function* () {
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const httpClient = yield* HttpClient.HttpClient;
  const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const tried = new Set<string>();

  const move = Effect.fn("kin.keyBoundSession.move")(function* (
    input: KeyBoundMoveInput,
    descriptor: ExecutionEnvironmentDescriptor | undefined,
  ) {
    if (Option.isNone(signer) || descriptor?.capabilities.accessTokenRenewal !== true) {
      return false;
    }
    const session = yield* fetchRemoteSessionState({
      httpBaseUrl: input.httpBaseUrl,
      bearerToken: input.bearerToken,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    const scopes = (session.permissions ?? session.scopes ?? []).filter(isGrantScope);
    if (
      !session.authenticated ||
      session.sessionMethod !== "bearer-access-token" ||
      !scopes.includes(AuthAccessWriteScope)
    ) {
      return false;
    }
    const tokenUrl = environmentEndpointUrl(input.httpBaseUrl, "/oauth/token");
    // Signed before the link exists, so a device that can't sign mints nothing.
    const proof = yield* signer.value.createProof({ method: "POST", url: tokenUrl });
    const auth = yield* makeEnvironmentHttpApiGroupClient(input.httpBaseUrl, "auth");
    const headers = { authorization: `Bearer ${input.bearerToken}` };
    const link = yield* executeEnvironmentHttpRequest(
      environmentEndpointUrl(input.httpBaseUrl, "/api/auth/pairing-token"),
      REQUEST_TIMEOUT_MS,
      auth.pairingCredential({ headers, payload: { scopes } }),
    );
    const access = yield* exchangeRemoteDpopAccessToken({
      httpBaseUrl: input.httpBaseUrl,
      credential: link.credential,
      clientMetadata: presentation.metadata,
      dpopProof: proof,
      timeoutMs: REQUEST_TIMEOUT_MS,
    }).pipe(
      // An unspent link is a credential; end it rather than leave it for its few minutes.
      Effect.tapError(() =>
        executeEnvironmentHttpRequest(
          environmentEndpointUrl(input.httpBaseUrl, "/api/auth/pairing-links/revoke"),
          REQUEST_TIMEOUT_MS,
          auth.revokePairingLink({ headers, payload: { id: link.id } }),
        ).pipe(Effect.ignore),
      ),
    );
    yield* credentials.put(
      input.connectionId,
      new DpopConnectionCredential({
        accessToken: access.access_token,
        expiresAtEpochMs: (yield* Clock.currentTimeMillis) + access.expires_in * 1_000,
      }),
    );
    return true;
  });

  const moved = (
    input: KeyBoundMoveInput,
    descriptor: ExecutionEnvironmentDescriptor | undefined,
  ): Effect.Effect<boolean> =>
    move(input, descriptor).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      // Only the failure's kind is logged: an HTTP error can carry the request and its token.
      Effect.catchCause((cause) => {
        const failure = Cause.squash(cause);
        return Effect.logWarning("Could not move this device onto a key-bound session.", {
          failure: Predicate.hasProperty(failure, "_tag") ? String(failure._tag) : "defect",
        }).pipe(Effect.as(false));
      }),
    );

  return Effect.fn("kin.keyBoundSession.authorizeBearer")(function* (
    input: Parameters<
      RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization["Service"]["authorizeBearer"]
    >[0] & {
      readonly connectionId: string;
    },
  ) {
    const { connectionId, ...bearerInput } = input;
    const bearer = yield* remote.authorizeBearer(bearerInput);
    if (tried.has(connectionId)) return bearer;
    tried.add(connectionId);
    const move = { connectionId, httpBaseUrl: input.httpBaseUrl, bearerToken: input.bearerToken };
    if (!(yield* moved(move, bearer.descriptor))) return bearer;
    return yield* remote
      .authorizeDirectDpop({
        expectedEnvironmentId: input.expectedEnvironmentId,
        connectionId,
        httpBaseUrl: input.httpBaseUrl,
        wsBaseUrl: input.wsBaseUrl,
      })
      .pipe(Effect.orElseSucceed(() => bearer));
  });
});
