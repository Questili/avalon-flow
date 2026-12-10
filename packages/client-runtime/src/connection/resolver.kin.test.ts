import {
  AuthKinChatScope,
  AuthStandardClientScopes,
  EnvironmentId,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import * as RpcHttp from "../rpc/http.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  type ConnectionCredential,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import { BearerConnectionTarget } from "./model.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import * as ConnectionResolver from "./resolver.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-studio");
const HTTP = "https://studio.example.test";
const CONNECTION_ID = `bearer:${ENVIRONMENT_ID}:${HTTP}`;

interface HostRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly dpop: boolean;
}

/** A host with renewal that answers as the server does for a session holding `scopes`. */
function fakeHost(input: {
  readonly scopes: ReadonlyArray<string>;
  readonly refuseExchange?: boolean;
}) {
  const requests: Array<HostRequest> = [];
  const fetch = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(resource, init);
    const path = new URL(request.url).pathname;
    const text = await request.text();
    requests.push({
      method: request.method,
      path,
      body:
        request.headers.get("content-type")?.includes("json") === true ? JSON.parse(text) : text,
      dpop: request.headers.has("dpop"),
    });
    switch (path) {
      case "/api/auth/session":
        return Response.json({
          authenticated: true,
          auth: {
            policy: "remote-reachable",
            bootstrapMethods: ["one-time-token"],
            sessionMethods: ["bearer-access-token", "dpop-access-token"],
            sessionCookieName: "t3_session",
          },
          scopes: input.scopes,
          permissions: input.scopes,
          sessionMethod: "bearer-access-token",
        });
      case "/api/auth/pairing-token":
        return Response.json({
          id: "link-1",
          credential: "invented-link-secret",
          expiresAt: "2026-12-10T10:05:00.000Z",
        });
      case "/oauth/token":
        return input.refuseExchange === true
          ? Response.json(
              { _tag: "EnvironmentAuthInvalidError", reason: "invalid_credential" },
              { status: 401 },
            )
          : Response.json({
              access_token: "invented-key-bound-token",
              issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
              token_type: "DPoP",
              expires_in: 3600,
              scope: "orchestration:read",
            });
      case "/api/auth/pairing-links/revoke":
        return Response.json({ revoked: true });
      default:
        return new Response(null, { status: 404 });
    }
  }) satisfies typeof globalThis.fetch;
  return { requests, fetch };
}

function resolverFor(host: ReturnType<typeof fakeHost>) {
  const credentials = new Map<string, ConnectionCredential>([
    [CONNECTION_ID, new BearerConnectionCredential({ token: "invented-bearer-token" })],
  ]);
  const authorized = (
    httpAuthorization: RemoteEnvironmentAuthorization.AuthorizedRemoteEnvironment["httpAuthorization"],
  ) => ({
    environmentId: ENVIRONMENT_ID,
    label: "Studio Mac",
    httpBaseUrl: HTTP,
    socketUrl: "wss://studio.example.test/ws",
    httpAuthorization,
    descriptor: {
      environmentId: ENVIRONMENT_ID,
      label: "Studio Mac",
      platform: { os: "darwin" as const, arch: "arm64" as const },
      serverVersion: "0.0.0-test",
      orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
      capabilities: { repositoryIdentity: true, accessTokenRenewal: true },
    },
  });
  const remote = RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization.of({
    authorizeBearer: (input) =>
      Effect.succeed(authorized({ _tag: "Bearer", token: input.bearerToken })),
    authorizeDirectDpop: (input) =>
      Effect.sync(() => {
        const stored = credentials.get(input.connectionId);
        return authorized({
          _tag: "Dpop",
          accessToken: stored?._tag === "DpopConnectionCredential" ? stored.accessToken : "none",
          expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        });
      }),
    authorizeDpop: () => Effect.die("unused"),
    authorizeDpopHttp: () => Effect.die("unused"),
    authorizeDirectDpopHttp: () => Effect.die("unused"),
    rememberCheckedDescriptor: () => Effect.void,
    renewDpopBeforeExpiry: () => Effect.die("unused"),
  });
  const layer = ConnectionResolver.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        RpcHttp.layerRemoteHttpClient(host.fetch),
        Layer.succeed(
          ConnectionProfileStore.ConnectionProfileStore,
          ConnectionProfileStore.ConnectionProfileStore.of({
            get: () => Effect.succeedNone,
            put: () => Effect.void,
            remove: () => Effect.void,
          }),
        ),
        Layer.succeed(
          ConnectionCredentialStore.ConnectionCredentialStore,
          ConnectionCredentialStore.ConnectionCredentialStore.of({
            get: (id) => Effect.succeed(Option.fromNullishOr(credentials.get(id))),
            put: (id, credential) => Effect.sync(() => void credentials.set(id, credential)),
            remove: (id) => Effect.sync(() => void credentials.delete(id)),
          }),
        ),
        Layer.succeed(
          ClientCapabilities.PrimaryEnvironmentAuth,
          ClientCapabilities.PrimaryEnvironmentAuth.of({
            bearerToken: Effect.succeedNone,
          }),
        ),
        Layer.succeed(
          ClientCapabilities.ClientPresentation,
          ClientCapabilities.ClientPresentation.of({
            metadata: { label: "Test Phone", deviceType: "mobile", surface: "mobile" },
          }),
        ),
        Layer.succeed(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization, remote),
        Layer.succeed(
          ClientCapabilities.SshEnvironmentGateway,
          ClientCapabilities.SshEnvironmentGateway.of({
            provision: () => Effect.die("unused"),
            prepare: () => Effect.die("unused"),
            disconnect: () => Effect.void,
          }),
        ),
        Layer.succeed(
          ManagedRelay.ManagedRelayDpopSigner,
          ManagedRelay.ManagedRelayDpopSigner.of({
            thumbprint: Effect.succeed("invented-device-key"),
            createProof: (proof) => Effect.succeed(`proof:${proof.method}:${proof.url}`),
          }),
        ),
      ),
    ),
  );
  const entry = {
    target: new BearerConnectionTarget({
      environmentId: ENVIRONMENT_ID,
      label: "Studio Mac",
      connectionId: CONNECTION_ID,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: CONNECTION_ID,
        environmentId: ENVIRONMENT_ID,
        label: "Studio Mac",
        httpBaseUrl: HTTP,
        wsBaseUrl: "wss://studio.example.test",
      }),
    ),
    enabled: true,
  };
  const prepare = ConnectionResolver.ConnectionResolver.pipe(
    Effect.flatMap((resolver) => Effect.all([resolver.prepare(entry), resolver.prepare(entry)])),
    Effect.provide(layer),
  );
  return { credentials, prepare };
}

describe("a phone paired with a fixed bearer session", () => {
  it.effect("moves onto a key-bound session with exactly its own scopes, once", () =>
    Effect.gen(function* () {
      const host = fakeHost({ scopes: AuthStandardClientScopes });
      const { credentials, prepare } = resolverFor(host);

      const [first, second] = yield* prepare;

      expect(credentials.get(CONNECTION_ID)).toMatchObject({
        _tag: "DpopConnectionCredential",
        accessToken: "invented-key-bound-token",
      });
      expect(first.httpAuthorization).toMatchObject({
        _tag: "Dpop",
        accessToken: "invented-key-bound-token",
      });
      expect(second.httpAuthorization?._tag).toBe("Dpop");
      // The link asks for the session's own scopes, the exchange carries the device's proof,
      // and the old session is not signed out.
      expect(host.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
        "GET /api/auth/session",
        "POST /api/auth/pairing-token",
        "POST /oauth/token",
      ]);
      expect(host.requests[1]?.body).toEqual({ scopes: AuthStandardClientScopes });
      expect(host.requests[2]?.dpop).toBe(true);
    }),
  );

  it.effect("keeps a session that may not mint a link as it is, and asks the host once", () =>
    Effect.gen(function* () {
      const host = fakeHost({ scopes: [AuthKinChatScope] });
      const { credentials, prepare } = resolverFor(host);

      const [first, second] = yield* prepare;

      expect(credentials.get(CONNECTION_ID)?._tag).toBe("BearerConnectionCredential");
      expect(first.httpAuthorization?._tag).toBe("Bearer");
      expect(second.httpAuthorization?._tag).toBe("Bearer");
      expect(host.requests.map((request) => request.path)).toEqual(["/api/auth/session"]);
    }),
  );

  it.effect("ends the link it minted when the exchange is refused, and stays on bearer", () =>
    Effect.gen(function* () {
      const host = fakeHost({
        scopes: AuthStandardClientScopes,
        refuseExchange: true,
      });
      const { credentials, prepare } = resolverFor(host);

      const [first] = yield* prepare;

      expect(credentials.get(CONNECTION_ID)?._tag).toBe("BearerConnectionCredential");
      expect(first.httpAuthorization?._tag).toBe("Bearer");
      expect(host.requests.map((request) => request.path)).toEqual([
        "/api/auth/session",
        "/api/auth/pairing-token",
        "/oauth/token",
        "/api/auth/pairing-links/revoke",
      ]);
      expect(host.requests[3]?.body).toEqual({ id: "link-1" });
    }),
  );
});
