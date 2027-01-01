import {
  AVALON_INVITE_ACCEPT_ROUTE,
  AvalonInviteAcceptResult,
} from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveAvalonInviteTarget } from "@t3tools/shared/avalonJoinLink";
import { msg } from "gt-i18n";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { BearerConnectionCredential, BearerConnectionRegistration } from "../connection/catalog.ts";
import { mapRemoteEnvironmentError } from "../connection/errors.ts";
import { ConnectionBlockedError, type ConnectionAttemptError } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { environmentEndpointUrl } from "../environment/endpoint.ts";
import { detailFromError, translatableDetail } from "../errors/translatable.ts";
import { executeEnvironmentHttpRequest, type RemoteEnvironmentRequestError } from "../rpc/http.ts";

export const AVALON_JOIN_LINK_SPENT =
  "This link has already been used or has expired. Ask your team for a new one.";

const linkRefused = (error: RemoteEnvironmentRequestError) =>
  error._tag === "RemoteEnvironmentAuthUndeclaredStatusError" && error.status === 400;

/** The host answers 400 for a used, expired or revoked invite alike, so one sentence covers them. */
export function mapAvalonInviteError(error: RemoteEnvironmentRequestError): ConnectionAttemptError {
  if (linkRefused(error)) {
    return new ConnectionBlockedError({
      reason: "authentication",
      detail: AVALON_JOIN_LINK_SPENT,
      hop: "server",
    });
  }
  return mapRemoteEnvironmentError(error);
}

/** A web-pasted invite may only add a new environment; checked before the invite is spent. */
export const refuseSavedEnvironment = Effect.fn("avalon.refuseSavedEnvironment")(function* (
  input: { readonly newEnvironmentOnly?: true },
  environmentId: EnvironmentId,
) {
  if (!input.newEnvironmentOnly) return;
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const saved = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
  if (saved !== undefined) {
    return yield* EnvironmentRegistry.environmentAlreadySavedError(
      saved.target._tag === "PrimaryConnectionTarget",
    );
  }
});

// React Native's own fetch follows redirects whatever it is asked, so the phone sends with Expo's.
let inviteFetch: typeof globalThis.fetch | undefined;
export const sendInvitesWith = (fetchFn: typeof globalThis.fetch) => {
  inviteFetch = fetchFn;
};

// What proves a repeated join comes from the device that asked first: the host gives that device its
// first answer again if it never arrived. Kept per host and link, so no other host is ever sent it.
const attempts = new Map<string, string>();
const attemptKey = (requestUrl: string, secret: string) => `${requestUrl}\0${secret}`;
const attemptFor = Effect.fn("avalon.joinAttempt")(function* (key: string) {
  const known = attempts.get(key);
  if (known !== undefined) return known;
  const random = yield* Effect.serviceOption(SecureRandom.SecureRandom);
  if (Option.isNone(random)) return undefined;
  const attempt = Hex.encode(yield* random.value.randomBytes(32));
  attempts.set(key, attempt);
  return attempt;
});

/** A teammate's invite link, redeemed for a chat-only session instead of a device code. */
export const readTarget = (pairingUrl: string | undefined) =>
  Effect.try({
    try: () => inviteTarget(pairingUrl),
    catch: (cause) =>
      new ConnectionBlockedError({
        reason: "configuration",
        ...(cause instanceof Error
          ? detailFromError(cause)
          : translatableDetail(msg("The pairing details are invalid."))),
      }),
  });

function inviteTarget(pairingUrl: string | undefined) {
  const target = resolveAvalonInviteTarget(pairingUrl);
  if (target === null) return null;
  const requestUrl = environmentEndpointUrl(target.httpBaseUrl, AVALON_INVITE_ACCEPT_ROUTE);
  return {
    ...target,
    redeem: Effect.fn("clientRuntime.authorization.acceptRemoteAvalonInvite")(function* (
      route: Pick<BearerConnectionRegistration, "target" | "profile">,
      label?: string,
    ) {
      // Never fall back to React Native's fetch: it would follow a redirect with the secret.
      if (inviteFetch === undefined && globalThis.navigator?.product === "ReactNative") {
        return yield* new ConnectionBlockedError({
          reason: "configuration",
          ...translatableDetail(msg("The pairing details are invalid.")),
        });
      }
      const key = attemptKey(requestUrl, target.credential);
      const attempt = yield* attemptFor(key);
      const { accessToken } = yield* executeEnvironmentHttpRequest(
        requestUrl,
        10_000,
        HttpClientRequest.post(requestUrl).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            secret: target.credential,
            ...(label ? { label: label.slice(0, 80) } : {}),
            ...(attempt === undefined ? {} : { attempt }),
          }),
          (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk).execute,
          Effect.flatMap(HttpClientResponse.schemaBodyJson(AvalonInviteAcceptResult)),
          // A redirect would carry the secret elsewhere; unfollowed, it fails as any other status.
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
          inviteFetch === undefined
            ? (request) => request
            : Effect.provideService(FetchHttpClient.Fetch, inviteFetch),
        ),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (linkRefused(error)) attempts.delete(key);
          }),
        ),
        Effect.mapError(mapAvalonInviteError),
      );
      attempts.delete(key);
      return new BearerConnectionRegistration({
        ...route,
        credential: new BearerConnectionCredential({ token: accessToken }),
      });
    }),
  };
}

/** This device pressed Join on the link and never heard back, so a used link may be its own doing. */
export function avalonJoinUnanswered(link: string) {
  const target = resolveAvalonInviteTarget(link);
  if (target === null) return false;
  const requestUrl = environmentEndpointUrl(target.httpBaseUrl, AVALON_INVITE_ACCEPT_ROUTE);
  return attempts.has(attemptKey(requestUrl, target.credential));
}

type AvalonInviteTarget = NonNullable<ReturnType<typeof inviteTarget>>;
export const isTarget = (target: object): target is AvalonInviteTarget => "redeem" in target;
