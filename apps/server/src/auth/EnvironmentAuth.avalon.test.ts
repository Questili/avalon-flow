import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { deviceBlockState, letBackIn } from "../avalon/auth/ProofKeySessions.ts";
import { layerAvalonAuthTest } from "../avalon/auth/ProofKeySessions.testkit.ts";
import { filesRequestSession } from "../avalon/files/http.ts";
import { makeDpopKey } from "./dpop.testkit.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";

import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as SessionStore from "./SessionStore.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";

const TEST_SERVER_PORT = 13_773;

const layerServerConfig = (overrides?: Partial<ServerConfig.ServerConfig["Service"]>) =>
  Layer.effect(
    ServerConfig.ServerConfig,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      return {
        ...config,
        ...overrides,
        port: TEST_SERVER_PORT,
      } satisfies ServerConfig.ServerConfig["Service"];
    }),
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-auth-server-test-" })));

const layerEnvironmentAuth = (overrides?: Partial<ServerConfig.ServerConfig["Service"]>) =>
  EnvironmentAuth.layer.pipe(
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ServerEnvironment.layerIdentity),
    Layer.provide(layerServerConfig(overrides)),
  );

const requestMetadata = {
  deviceType: "desktop" as const,
  os: "macOS",
  browser: "Chrome",
  ipAddress: "192.168.1.23",
};

it.layer(Layer.mergeAll(NodeServices.layer, NodePlatformCrypto.layer))(
  "EnvironmentAuth.layer",
  (it) => {
    it.effect("renews a startup-link DPoP session like a pairing link", () =>
      Effect.gen(function* () {
        const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const key = makeDpopKey();
        const exchange = (credential: string, proofKeyThumbprint?: string) =>
          serverAuth.exchangeBootstrapCredentialForAccessToken(
            credential,
            undefined,
            requestMetadata,
            proofKeyThumbprint ? { proofKeyThumbprint } : undefined,
          );
        const startup = () =>
          serverAuth
            .issueStartupPairingCredential()
            .pipe(Effect.map((pairing) => pairing.credential));
        const refused = (token: string) =>
          serverAuth
            .renewAccessToken(token, key.thumbprint, Effect.die("Refused before the proof."))
            .pipe(
              Effect.flip,
              Effect.map((error) => error._tag),
            );

        // A client without a device key keeps the bearer session it always got.
        const bearer = yield* exchange(yield* startup());
        expect(bearer.expires_in).toBe(30 * 24 * 60 * 60);
        expect(yield* refused(bearer.access_token)).toBe("ServerAuthInvalidCredentialError");
        const desktop = yield* exchange("desktop-bootstrap-token", key.thumbprint);
        expect(desktop.expires_in).toBe(60 * 60);
        expect(yield* refused(desktop.access_token)).toBe("ServerAuthInvalidCredentialError");

        const paired = yield* exchange(yield* startup(), key.thumbprint);
        expect(paired.expires_in).toBe(60 * 60);
        const { sessionId } = yield* sessions.verify(paired.access_token);
        yield* TestClock.adjust("2 hours");
        const renewed = yield* serverAuth.renewAccessToken(
          paired.access_token,
          key.thumbprint,
          Effect.void,
        );
        expect((yield* sessions.verify(renewed.access_token)).sessionId).toBe(sessionId);
        yield* TestClock.adjust("31 days");
        expect(yield* refused(renewed.access_token)).toBe("ServerAuthInvalidCredentialError");
      }).pipe(
        Effect.provide(
          layerEnvironmentAuth({
            mode: "web",
            host: "192.168.1.50",
            desktopBootstrapToken: "desktop-bootstrap-token",
          }),
        ),
      ),
    );

    it.effect(
      "lets a token connection download an Avalon file with a media ticket on the link",
      () =>
        Effect.gen(function* () {
          const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
          const bearer = yield* serverAuth.issueSession();
          const media = yield* serverAuth.issueWebSocketTicket(
            { sessionId: bearer.sessionId },
            { use: "media" },
          );
          const rpc = yield* serverAuth.issueWebSocketTicket(
            { sessionId: bearer.sessionId },
            { use: "rpc" },
          );
          const host = "192.168.1.50:3773";
          const download = (ticket: string) =>
            filesRequestSession(
              serverAuth,
              HttpServerRequest.fromWeb(
                new Request(`http://${host}/api/avalon/files/org-1/F-2?wsTicket=${ticket}`, {
                  headers: { host },
                }),
              ),
            );
          expect((yield* download(Redacted.value(media.ticket))).sessionId).toBe(bearer.sessionId);
          expect((yield* Effect.flip(download(Redacted.value(rpc.ticket))))._tag).toBe(
            "ServerAuthInvalidCredentialError",
          );
        }).pipe(Effect.provide(layerEnvironmentAuth({ mode: "web", host: "192.168.1.50" }))),
    );

    it.effect(
      "reads no session cookie from a cross-site request but a page load or a trusted app",
      () =>
        Effect.gen(function* () {
          const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const pairing = yield* serverAuth.issuePairingCredential();
          const exchanged = yield* serverAuth.createBrowserSession(
            pairing.credential,
            requestMetadata,
          );
          const bearer = yield* serverAuth.issueSession();
          const host = "192.168.1.50:3773";
          const cookie = `${sessions.cookieName}=${exchanged.sessionToken}`;
          const request = (headers: Record<string, string>) =>
            HttpServerRequest.fromWeb(
              new Request(`http://${host}/ws`, { headers: { host, cookie, ...headers } }),
            );
          const cross = (mode: string, dest: string, origin?: string) => ({
            "sec-fetch-site": "cross-site",
            "sec-fetch-mode": mode,
            "sec-fetch-dest": dest,
            ...(origin === undefined ? {} : { origin }),
          });
          for (const headers of [
            cross("navigate", "iframe"),
            cross("no-cors", "image"),
            cross("cors", "font", "null"),
            cross("no-cors", "track"),
            cross("no-cors", "video"),
            cross("cors", "empty", "https://elsewhere.example"),
          ]) {
            const refused = yield* Effect.flip(
              serverAuth.authenticateHttpRequest(request(headers)),
            );
            expect(refused._tag, JSON.stringify(headers)).toBe("ServerAuthMissingCredentialError");
            expect((yield* serverAuth.getSessionState(request(headers))).authenticated).toBe(false);
            // A bearer token beside the ignored cookie still counts.
            const withBearer = request({ ...headers, authorization: `Bearer ${bearer.token}` });
            expect((yield* serverAuth.authenticateHttpRequest(withBearer)).sessionId).toBe(
              bearer.sessionId,
            );
          }
          for (const headers of [
            {},
            cross("navigate", "document"),
            cross("cors", "empty", "t3code://app"),
            cross("websocket", "websocket", "t3code://app"),
            cross("cors", "empty", "http://localhost:5733"),
            { "sec-fetch-site": "same-origin", "sec-fetch-dest": "image" },
            {
              "sec-fetch-site": "none",
              "sec-fetch-mode": "navigate",
              "sec-fetch-dest": "document",
            },
            { origin: "http://192.168.1.50:3773", "sec-fetch-site": "same-origin" },
          ]) {
            expect(
              (yield* serverAuth.authenticateHttpRequest(request(headers))).method,
              JSON.stringify(headers),
            ).toBe("browser-session-cookie");
            expect(
              (yield* serverAuth.authenticateWebSocketUpgrade(request(headers), "media")).method,
            ).toBe("browser-session-cookie");
          }
        }).pipe(
          Effect.provide(
            layerEnvironmentAuth({
              mode: "web",
              host: "192.168.1.50",
              devUrl: new URL("http://localhost:5733"),
            }),
          ),
        ),
    );

    it.effect(
      "enforces matching scheme and refuses spoofed X-Forwarded-Host/Proto in isBrowserOriginAllowed",
      () =>
        Effect.gen(function* () {
          const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
          const req = (
            headers: Record<string, string>,
            options?: { readonly url?: string; readonly peer?: string },
          ) =>
            ({
              url: options?.url ?? "http://192.168.1.50:3773/api/avalon/invites/browser-accept",
              headers: { host: "192.168.1.50:3773", ...headers },
              ...(options?.peer === undefined ? {} : { source: { remoteAddress: options.peer } }),
            }) as never;

          // Matching scheme on direct host is allowed; explicit scheme mismatch is refused.
          expect(
            yield* serverAuth.isBrowserOriginAllowed(req({ origin: "http://192.168.1.50:3773" })),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                { origin: "http://192.168.1.50:3773" },
                { url: "https://192.168.1.50:3773/api/avalon/invites/browser-accept" },
              ),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                { origin: "https://192.168.1.50:3773" },
                { url: "https://192.168.1.50:3773/api/avalon/invites/browser-accept" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req({
                origin: "https://192.168.1.50:3773",
                "x-forwarded-proto": "http",
              }),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req({
                origin: "https://192.168.1.50:3773",
                "x-forwarded-proto": "ws",
              }),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(req({ origin: "ftp://192.168.1.50:3773" })),
          ).toBe(false);

          // Docker / non-loopback TLS proxy forwarding direct Host (including Traefik wss and
          // omitted X-Forwarded-Proto) does not lock out WebSocket upgrades, while still refusing
          // explicit http:/https: mismatches.
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "avalon.example",
                  origin: "https://avalon.example",
                  "x-forwarded-proto": "https",
                },
                { peer: "172.17.0.2" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "avalon.example",
                  origin: "https://avalon.example",
                  "x-forwarded-proto": "wss",
                },
                { peer: "172.17.0.2" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "avalon.example",
                  origin: "http://avalon.example",
                  "x-forwarded-proto": "wss",
                },
                { peer: "172.17.0.2" },
              ),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "avalon.example",
                  origin: "https://avalon.example",
                },
                { peer: "172.17.0.2" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "avalon.example",
                  origin: "https://avalon.example",
                },
                { peer: "127.0.0.1" },
              ),
            ),
          ).toBe(true);
          // Direct tailnet peer over plain HTTP at its .ts.net name is allowed when no
          // X-Forwarded-Proto contradicts it, while Tailscale Serve (X-Forwarded-Proto: https)
          // still refuses http: origins.
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "box.tail1234.ts.net:3773",
                  origin: "http://box.tail1234.ts.net:3773",
                },
                { peer: "100.101.1.2" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  host: "box.tail1234.ts.net",
                  origin: "http://box.tail1234.ts.net",
                  "x-forwarded-proto": "https",
                },
                { peer: "127.0.0.1" },
              ),
            ),
          ).toBe(false);

          // Direct remote or non-loopback peers cannot spoof X-Forwarded-Host.
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  origin: "https://evil.example",
                  "x-forwarded-host": "evil.example",
                  "x-forwarded-proto": "https",
                },
                { peer: "203.0.113.5" },
              ),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  origin: "https://avalon.example",
                  "x-forwarded-host": "avalon.example",
                  "x-forwarded-proto": "wss",
                },
                { peer: "172.17.0.2" },
              ),
            ),
          ).toBe(false);
          // Unconfigured forwarded host without a loopback peer or proto is refused.
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req({
                origin: "https://evil.example",
                "x-forwarded-host": "evil.example",
              }),
            ),
          ).toBe(false);

          // Loopback proxy (e.g., Caddy / nginx / Traefik / Tailscale Serve) with matching scheme
          // (including ws/wss) is allowed; scheme mismatch through the proxy is still refused.
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  origin: "https://avalon.example",
                  "x-forwarded-host": "avalon.example",
                  "x-forwarded-proto": "https",
                },
                { peer: "127.0.0.1" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  origin: "https://avalon.example",
                  "x-forwarded-host": "avalon.example",
                  "x-forwarded-proto": "wss",
                },
                { peer: "127.0.0.1" },
              ),
            ),
          ).toBe(true);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req(
                {
                  origin: "http://avalon.example",
                  "x-forwarded-host": "avalon.example",
                  "x-forwarded-proto": "wss",
                },
                { peer: "127.0.0.1" },
              ),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req({
                origin: "http://box.tail1234.ts.net",
                "x-forwarded-host": "box.tail1234.ts.net",
              }),
            ),
          ).toBe(false);
          expect(
            yield* serverAuth.isBrowserOriginAllowed(
              req({
                origin: "https://box.tail1234.ts.net",
                "x-forwarded-host": "box.tail1234.ts.net",
              }),
            ),
          ).toBe(true);
        }).pipe(
          Effect.provide(
            layerEnvironmentAuth({
              mode: "web",
              host: "192.168.1.50",
            }),
          ),
        ),
    );
  },
);

it.layer(
  Layer.mergeAll(
    NodeServices.layer,
    NodePlatformCrypto.layer,
    layerAvalonAuthTest("avalon-phone-key-"),
  ),
)("A phone on an Avalon host", (it) => {
  it.effect(
    "an MCP sign-in is refused, leaving no session, once its approver ends: before, as it is issued, or by running out",
    () =>
      Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const sql = yield* SqlClient.SqlClient;
        const signIn = (approvedBy: AuthSessionId) =>
          auth.issueMcpClientSession({
            label: "Claude Code",
            access: "read-only",
            peerLink: false,
            client: { deviceType: "bot" },
            approvedBy,
          });
        const liveMcp = sql<{ n: number }>`SELECT COUNT(*) AS n FROM auth_sessions
          WHERE subject = 'mcp-client' AND revoked_at IS NULL`.pipe(
          Effect.map((rows) => rows[0]?.n ?? 0),
        );
        const refused = (approvedBy: AuthSessionId) =>
          signIn(approvedBy).pipe(
            Effect.flip,
            Effect.map((error) => error._tag),
          );

        const kept = yield* auth.issueSession({ label: "Approver" });
        yield* signIn(kept.sessionId);
        const before = yield* liveMcp;

        // Signed out as the app's session is being written: that session is signed out too.
        const racing = yield* auth.issueSession({ label: "Racing approver" });
        yield* sql`CREATE TEMP TRIGGER test_mcp_race AFTER INSERT ON auth_sessions
          WHEN NEW.subject = 'mcp-client' BEGIN
            UPDATE auth_sessions SET revoked_at = '1970-01-01T00:00:00.000Z'
            WHERE session_id = ${sql.literal(`'${racing.sessionId}'`)};
          END`;
        expect(yield* refused(racing.sessionId)).toBe("ServerAuthInvalidCredentialError");
        yield* sql`DROP TRIGGER test_mcp_race`;
        expect(yield* liveMcp).toBe(before);

        // Ran out within the code's minute: refused the same way.
        const brief = yield* auth.issueSession({ label: "Brief", ttl: Duration.minutes(1) });
        yield* TestClock.adjust(Duration.minutes(2));
        expect(yield* refused(brief.sessionId)).toBe("ServerAuthInvalidCredentialError");
        expect(yield* liveMcp).toBe(before);
      }),
  );
  it.effect(
    "a T3 Connect phone signed out on purpose, let back in, waits for approval once approval is on, even after retrying while it was off",
    () =>
      Effect.gen(function* () {
        const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const sql = yield* SqlClient.SqlClient;
        const phone = { deviceType: "mobile" as const, os: "iOS" };
        const key = makeDpopKey();
        const owner = yield* serverAuth.issueSession({ label: "Owner" });
        const connect = (requireApproval: boolean) =>
          serverAuth.issueConnectCredential({
            proofKeyThumbprint: key.thumbprint,
            requireApproval,
          });
        const exchange = (credential: string) =>
          serverAuth.exchangeBootstrapCredentialForAccessToken(credential, undefined, phone, {
            proofKeyThumbprint: key.thumbprint,
          });
        const trusted = () =>
          serverAuth
            .listConnectDevices()
            .pipe(Effect.map((devices) => devices.map((device) => device.proofKeyThumbprint)));

        // In through T3 Connect while approval is off, then signed out on purpose.
        const first = yield* exchange((yield* connect(false)).credential);
        const { sessionId } = yield* sessions.verify(first.access_token);
        expect(yield* serverAuth.revokeClientSession(owner.sessionId, sessionId)).toBe(true);
        expect(yield* trusted()).toEqual([]);
        // It retries through the relay while approval is still off: kept out, and yet trusted
        // again, as T3 remembers every Connect key that gets that far.
        expect((yield* exchange((yield* connect(false)).credential).pipe(Effect.flip))._tag).toBe(
          "ServerAuthInvalidCredentialError",
        );
        expect(yield* trusted()).toEqual([key.thumbprint]);

        // The owner lets it back in (as Settings does), then turns Connect device approval on.
        const kept = yield* deviceBlockState(sessionId);
        expect(kept.state).toBe("blocked");
        expect(
          yield* sql.withTransaction(
            letBackIn(sessionId, kept.state === "blocked" ? kept.since : null),
          ),
        ).toBe("lifted");
        expect(yield* trusted()).toEqual([]);
        // It waits for an approval like any new device, instead of signing straight in.
        expect((yield* exchange((yield* connect(true)).credential).pipe(Effect.flip))._tag).toBe(
          "ServerAuthConnectApprovalPendingError",
        );
      }),
  );
  it.effect(
    "keeps a key-bound phone signed in while used, and no longer once idle or revoked",
    () =>
      Effect.gen(function* () {
        const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const sql = yield* SqlClient.SqlClient;
        const phone = { deviceType: "mobile" as const, os: "iOS" };
        const key = makeDpopKey();
        const exchange = (credential: string, proofKeyThumbprint?: string) =>
          serverAuth.exchangeBootstrapCredentialForAccessToken(
            credential,
            undefined,
            phone,
            proofKeyThumbprint ? { proofKeyThumbprint } : undefined,
          );
        const renew = (token: string) =>
          serverAuth.renewAccessToken(token, key.thumbprint, Effect.void);
        const refusal = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
          effect.pipe(
            Effect.flip,
            Effect.map((error) => error._tag),
          );
        const keyBound = Effect.gen(function* () {
          const link = yield* serverAuth.issuePairingCredential({
            scopes: AuthStandardClientScopes,
          });
          return yield* exchange(link.credential, key.thumbprint);
        });

        // A pairing without a key keeps its fixed 30 days.
        const old = yield* exchange((yield* serverAuth.issuePairingCredential()).credential);
        expect(old.token_type).toBe("Bearer");
        expect(old.expires_in).toBe(30 * 24 * 60 * 60);

        const paired = yield* keyBound;
        expect(paired.token_type).toBe("DPoP");
        const { sessionId } = yield* sessions.verify(paired.access_token);
        // Recorded as paired, so Avalon still knows it as the owner's device.
        expect(
          yield* sql`SELECT via FROM avalon_auth_paired_sessions WHERE session_id = ${sessionId}`,
        ).toEqual([{ via: "one-time-token" }]);

        // Used every few weeks, it is still signed in long after a keyless pairing ended.
        yield* TestClock.adjust("20 days");
        const day20 = yield* renew(paired.access_token);
        yield* TestClock.adjust("20 days");
        expect(yield* refusal(sessions.verify(old.access_token))).toBe("SessionTokenExpiredError");
        const day40 = yield* renew(day20.access_token);
        expect((yield* sessions.verify(day40.access_token)).sessionId).toBe(sessionId);

        // Left unused for the whole window, it pairs again.
        yield* TestClock.adjust("31 days");
        expect(yield* refusal(renew(day40.access_token))).toBe("ServerAuthInvalidCredentialError");

        // Revoked, a live one is refused at once, its token and its renewal both.
        const owner = yield* serverAuth.issueSession({ label: "Owner" });
        const revoked = yield* keyBound;
        const revokedId = (yield* sessions.verify(revoked.access_token)).sessionId;
        expect(yield* serverAuth.revokeClientSession(owner.sessionId, revokedId)).toBe(true);
        expect(yield* refusal(sessions.verify(revoked.access_token))).toBe(
          "SessionTokenRevokedError",
        );
        expect(yield* refusal(renew(revoked.access_token))).toBe(
          "ServerAuthInvalidCredentialError",
        );
      }),
  );
});
