import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthAccessWriteScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import { layerAuth } from "../../server.ts";
import * as CliAuth from "./EnvironmentAuthRuntime.ts";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as Exit from "effect/Exit";
import * as PairingGrantStore from "../../auth/PairingGrantStore.ts";
import * as Fiber from "effect/Fiber";
import * as Deferred from "effect/Deferred";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Command from "effect/cli/Command";
import * as RepairPairing from "./repairPairing.ts";
import * as TestClock from "effect/testing/TestClock";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../../config.ts";
import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../../auth/http.ts";
import { makeDpopKey } from "../../auth/dpop.testkit.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { SessionHooks } from "./sessionHooks.ts";
import { seedMigratedSqliteFile } from "../persistence/migratedSqlite.testkit.ts";
import * as ProofKeySessions from "./ProofKeySessions.ts";
import { madeBySignedOutSession, recordLinkMaker } from "./linkMakers.ts";
import { signOutOwnSession } from "./signOut.ts";

class AuthRoutes extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

const configProvider = (enabled: boolean) =>
  Layer.succeed(
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnv({ env: { AVALON_ENABLED: String(enabled) } }),
  );

const makeLayer = (enabled: boolean, overrides?: Partial<ServerConfig.ServerConfig["Service"]>) =>
  layerAuth.pipe(
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provide(configProvider(enabled)),
    Layer.provideMerge(
      enabled
        ? Sqlite.layerConfig.pipe(
            Layer.provide(
              Layer.effect(
                ServerConfig.ServerConfig,
                Effect.gen(function* () {
                  const config = yield* ServerConfig.ServerConfig;
                  yield* seedMigratedSqliteFile(config.dbPath);
                  return config;
                }),
              ),
            ),
          )
        : Sqlite.layerConfig,
    ),
    Layer.provide(
      Layer.effect(
        ServerConfig.ServerConfig,
        Effect.map(ServerConfig.ServerConfig, (config) => ({ ...config, ...overrides })),
      ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-auth-keys-" }))),
    ),
  );
const layer = makeLayer(true);
const avalonOffCli = <A, E, R>(runtime: Layer.Layer<A, E, R>) =>
  runtime.pipe(
    Layer.provide(
      Layer.succeed(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
    ),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-auth-cli-off-" })),
    Layer.orDie,
  );
const metadata = { deviceType: "mobile" } as const;

const recordRepair = (thumbprint: string, linkId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_auth_key_repairs (thumbprint, pairing_link_id, created_at) VALUES (${thumbprint}, ${linkId}, 0)`;
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))(
  "Avalon proof key sessions",
  (it) => {
    it.effect("rejects invalid repair thumbprints before issuing a pairing link", () =>
      Effect.gen(function* () {
        const command = Command.make("repair", RepairPairing.flags).pipe(
          Command.withHandler(() => Effect.void),
        );
        for (const [thumbprint, valid] of [
          ["A".repeat(43), true],
          ["A".repeat(42), false],
          ["A".repeat(44), false],
          ["A".repeat(42) + "B", false],
          ["A".repeat(42) + "=", false],
          ["+".repeat(43), false],
        ] as const) {
          const exit = yield* Command.runWith(command, { version: "0" })([
            "--repair-proof-key",
            thumbprint,
          ]).pipe(Effect.exit);
          expect(Exit.isSuccess(exit)).toBe(valid);
        }
      }),
    );

    it.effect(
      "records the configured reusable dev session as paired during server auth setup",
      () => {
        const token = "reusable-dev-auth-token-that-is-long-enough";
        return Effect.gen(function* () {
          const sessions = yield* SessionStore.SessionStore;
          const session = yield* sessions.verify(token);
          const sql = yield* SqlClient.SqlClient;
          const paired = yield* sql<{ via: string; pairing_link_id: string | null }>`
        SELECT via, pairing_link_id FROM avalon_auth_paired_sessions WHERE session_id = ${session.sessionId}
      `;
          expect(paired).toEqual([{ via: "reusable-dev-token", pairing_link_id: null }]);
        }).pipe(
          Effect.provide(
            makeLayer(true, {
              devUrl: new URL("http://127.0.0.1:5173"),
              devAuthToken: Redacted.make(token),
            }),
          ),
        );
      },
    );

    it.effect.each([
      { enabled: true, label: "teammate web", scopes: [AuthAvalonChatScope], cookie: true },
      { enabled: true, label: "teammate phone", scopes: [AuthAvalonChatScope], cookie: false },
      { enabled: true, label: "full owner", scopes: AuthStandardClientScopes, cookie: true },
      { enabled: true, label: "scoped T3 client", scopes: ["orchestration:read"], cookie: false },
      { enabled: false, label: "full T3 client", scopes: AuthStandardClientScopes, cookie: true },
      {
        enabled: false,
        label: "retained chat grant",
        scopes: [AuthAvalonChatScope],
        cookie: false,
      },
      {
        enabled: true,
        label: "key-bound owner phone",
        scopes: AuthStandardClientScopes,
        cookie: false,
        keyBound: true,
      },
    ] as const)(
      "signs out only the caller through the served auth routes ($label)",
      ({ enabled, scopes, cookie, ...row }) =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const key = "keyBound" in row ? makeDpopKey() : undefined;
          const caller =
            key === undefined
              ? yield* sessions.issue({
                  scopes,
                  method: cookie ? "browser-session-cookie" : "bearer-access-token",
                  subject:
                    scopes[0] === AuthAvalonChatScope ? STORED_ID.memberSubject : "paired-client",
                })
              : yield* auth
                  .exchangeBootstrapCredentialForAccessToken(
                    (yield* auth.createPairingLink()).credential,
                    undefined,
                    metadata,
                    { proofKeyThumbprint: key.thumbprint },
                  )
                  .pipe(
                    Effect.flatMap((issued) =>
                      sessions
                        .verify(issued.access_token)
                        .pipe(
                          Effect.map((session) => ({ ...session, token: issued.access_token })),
                        ),
                    ),
                  );
          const other = yield* auth.issueSession();
          const services = yield* Effect.context<
            | EnvironmentAuth.EnvironmentAuth
            | SessionStore.SessionStore
            | Digest.Digest
            | SqlClient.SqlClient
          >();
          const routes = HttpApiBuilder.layer(AuthRoutes).pipe(
            Layer.provide(AuthHttp.layer),
            Layer.provide(AuthHttp.layerAuthenticatedAuth),
            Layer.provideMerge(Layer.succeedContext(services)),
            Layer.provideMerge(Layer.mock(ServerSecretStore.ServerSecretStore)({})),
            Layer.provide(configProvider(enabled)),
            Layer.provide(HttpServer.layerServices),
          );
          const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
          yield* Effect.addFinalizer(() => Effect.promise(dispose));
          const headers = cookie
            ? { cookie: `${sessions.cookieName}=${caller.token}` }
            : { authorization: `Bearer ${caller.token}` };
          const iat = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
          const post = (path: string) =>
            handler(
              new Request(`http://avalon.example${path}`, {
                method: "POST",
                headers: {
                  ...(key === undefined
                    ? headers
                    : {
                        host: "avalon.example",
                        authorization: `DPoP ${caller.token}`,
                        dpop: key.sign({
                          method: "POST",
                          url: `http://avalon.example${path}`,
                          token: caller.token,
                          iat,
                        }),
                      }),
                  "content-type": "application/json",
                },
                body: JSON.stringify({ sessionId: other.sessionId }),
              }),
            );

          const revokeOther = !scopes.some((scope) => scope === AuthAccessWriteScope)
            ? yield* Effect.promise(() => post("/api/auth/clients/revoke"))
            : undefined;
          if (revokeOther) {
            expect(revokeOther.status).toBe(403);
            expect(yield* Effect.promise(() => revokeOther.json())).toMatchObject({
              code: "insufficient_scope",
              requiredScope: "access:write",
            });
          }

          const response = yield* Effect.promise(() => post("/api/auth/sign-out"));
          if (revokeOther && !(enabled && scopes[0] === AuthAvalonChatScope)) {
            expect(response.status).toBe(500);
            expect(response.headers.getSetCookie()).toEqual([]);
            expect(yield* Effect.promise(() => response.json())).toMatchObject({
              code: "internal_error",
              reason: "client_session_revoke_failed",
              detail: expect.stringContaining("access:write"),
            });
            expect((yield* sessions.verify(caller.token)).sessionId).toBe(caller.sessionId);
            expect((yield* sessions.verify(other.token)).sessionId).toBe(other.sessionId);
            return;
          }
          expect(response.status).toBe(200);
          expect(yield* Effect.promise(() => response.json())).toEqual({ revoked: true });
          const expired = response.headers.getSetCookie();
          expect(sessions.legacyCookieName).toBeDefined();
          expect(expired.map((value) => value.split("=", 1)[0])).toEqual([
            sessions.cookieName,
            sessions.legacyCookieName,
          ]);
          for (const value of expired) expect(value).toMatch(/=;.*Max-Age=0/);
          expect(yield* sessions.verify(caller.token).pipe(Effect.flip)).toMatchObject({
            _tag: "SessionTokenRevokedError",
          });
          expect((yield* sessions.verify(other.token)).sessionId).toBe(other.sessionId);
          // Signed out by itself through the route, the phone pairs again with a new link.
          if (key !== undefined)
            yield* auth.exchangeBootstrapCredentialForAccessToken(
              (yield* auth.createPairingLink()).credential,
              undefined,
              metadata,
              { proofKeyThumbprint: key.thumbprint },
            );
        }).pipe(
          Effect.scoped,
          Effect.provide(makeLayer(enabled, { mode: "web", host: "0.0.0.0" })),
        ),
    );

    it.effect.each([true, false])(
      "enforces browser origins on HTTP and socket authentication (Avalon %s)",
      (enabled) => {
        const devToken = "reusable-dev-auth-token-that-is-long-enough";
        const app = "http://avalon.example:3773";
        const dev = "http://localhost:5173";
        return Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const browser = yield* sessions.issue({ method: "browser-session-cookie" });
          const devBrowser = yield* auth.createBrowserSession(devToken, metadata);
          const bearer = yield* auth.issueSession();
          const key = makeDpopKey();
          const dpop = yield* sessions.issue({
            method: "dpop-access-token",
            proofKeyThumbprint: key.thumbprint,
          });
          const request = (path: string, headers: Record<string, string>) =>
            HttpServerRequest.fromWeb(
              new Request(`${app}${path}`, {
                headers: { host: new URL(app).host, ...headers },
              }),
            );
          const otherPort = { origin: "http://avalon.example:8080", "sec-fetch-site": "same-site" };
          const otherSite = { origin: "http://other.example", "sec-fetch-site": "cross-site" };
          const check = Effect.fnUntraced(function* (
            headers: Record<string, string>,
            accepted: boolean,
          ) {
            const operations = [
              auth.authenticateHttpRequest(request("/api/auth/session", headers)),
              auth.authenticateWebSocketUpgrade(request("/ws", headers), "rpc"),
            ];
            for (const operation of operations) {
              expect(Exit.isSuccess(yield* Effect.exit(operation))).toBe(accepted);
            }
          });
          for (const cookie of [
            `${sessions.cookieName}=${browser.token}`,
            `${devBrowser.cookieName}=${devToken}`,
          ]) {
            yield* check({ cookie, origin: app }, true);
            yield* check({ cookie, ...otherPort }, false);
            yield* check({ cookie, ...otherSite }, false);
            yield* check({ cookie, ...otherSite, origin: dev }, true);
            yield* check({ cookie, ...otherSite, authorization: `Bearer ${bearer.token}` }, true);
          }
          yield* check({ ...otherPort, authorization: `Bearer ${bearer.token}` }, true);

          const path = "/api/auth/session";
          const iat = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
          const authenticated = yield* auth.authenticateHttpRequest(
            request(path, {
              ...otherSite,
              cookie: `${sessions.cookieName}=${browser.token}`,
              authorization: `DPoP ${dpop.token}`,
              dpop: key.sign({ method: "GET", url: `${app}${path}`, token: dpop.token, iat }),
            }),
          );
          expect(authenticated.sessionId).toBe(dpop.sessionId);
          const { ticket } = yield* auth.issueWebSocketTicket(authenticated);
          const token = Redacted.value(ticket);
          const socket = yield* auth.authenticateWebSocketUpgrade(
            request(`/ws?wsTicket=${token}`, {
              ...otherSite,
              dpop: key.sign({ method: "GET", url: `${app}/ws`, token, iat }),
            }),
            "rpc",
          );
          expect(socket.sessionId).toBe(dpop.sessionId);
        }).pipe(
          Effect.provide(
            makeLayer(enabled, {
              mode: "web",
              host: "0.0.0.0",
              devUrl: new URL(dev),
              devAuthToken: Redacted.make(devToken),
            }),
          ),
        );
      },
    );

    it.effect("enabled store initialization failure cannot select allow-all hooks", () =>
      Effect.gen(function* () {
        const brokenSql = Layer.effectDiscard(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`CREATE TABLE avalon_orgs (bad_schema TEXT)`;
          }),
        ).pipe(Layer.provideMerge(Sqlite.layerMemory));
        const exit = yield* Effect.gen(function* () {
          yield* (yield* SessionHooks).checkExchange("device", { method: "one-time-token" });
        }).pipe(
          Effect.provide(
            ProofKeySessions.layer.pipe(
              Layer.provide(brokenSql),
              Layer.provide(
                Layer.succeed(
                  ConfigProvider.ConfigProvider,
                  ConfigProvider.fromEnv({ env: { AVALON_ENABLED: "true" } }),
                ),
              ),
            ),
          ),
          Effect.exit,
        );
        expect(Exit.isFailure(exit)).toBe(true);
      }),
    );

    // `cli` is Avalon's host CLI runtime; `t3` is T3's, which `t3 thread` and `t3 feedback` take.
    it.effect.each(["server", "cli", "t3"] as const)(
      "Avalon disabled %s neither migrates nor blocks revoked keys",
      (runtime) =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const exchange = () =>
            auth.createPairingLink({ proofKeyThumbprint: "device" }).pipe(
              Effect.flatMap((link) =>
                auth.exchangeBootstrapCredentialForAccessToken(
                  link.credential,
                  undefined,
                  metadata,
                  {
                    proofKeyThumbprint: "device",
                  },
                ),
              ),
            );
          expect(
            Exit.isFailure(
              yield* RepairPairing.create(auth, { repairProofKey: Option.some("device") }, {}).pipe(
                Effect.exit,
              ),
            ),
          ).toBe(true);
          expect(yield* auth.listPairingLinks()).toEqual([]);
          const first = yield* exchange();
          yield* sessions.revoke((yield* sessions.verify(first.access_token)).sessionId);
          yield* exchange();
          expect(yield* sql`SELECT name FROM sqlite_master WHERE name GLOB 'avalon_*'`).toEqual([]);
        }).pipe((test) =>
          runtime === "server"
            ? Effect.provide(test, makeLayer(false))
            : runtime === "cli"
              ? Effect.provide(test, avalonOffCli(CliAuth.layerRuntime))
              : Effect.provide(test, avalonOffCli(EnvironmentAuth.layerRuntime)),
        ),
    );

    // `t3 thread` and `t3 feedback` take T3's runtime; Avalon's other host CLIs take Avalon's.
    it.effect.each(["avalon", "t3"] as const)(
      "Avalon-off CLI revoke through the %s runtime blocks exchanges on an Avalon-on server sharing its database",
      (runtime) =>
        Effect.gen(function* () {
          const server = yield* Layer.build(
            layerAuth.pipe(
              Layer.provide(ManagedPolicy.layerTest()),
              Layer.provide(
                Layer.succeed(
                  ConfigProvider.ConfigProvider,
                  ConfigProvider.fromEnv({ env: { AVALON_ENABLED: "true" } }),
                ),
              ),
            ),
          );
          const auth = Context.get(server, EnvironmentAuth.EnvironmentAuth);
          const sessions = Context.get(server, SessionStore.SessionStore);
          const first = yield* sessions.issue({ proofKeyThumbprint: "device" });
          const sql = Context.get(server, SqlClient.SqlClient);
          yield* sql`DROP TABLE avalon_sql_migrations`;
          const cli = yield* Layer.build(
            (runtime === "avalon" ? CliAuth.layerRuntime : EnvironmentAuth.layerRuntime).pipe(
              Layer.provide(
                Layer.succeed(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
              ),
            ),
          );
          yield* Context.get(cli, EnvironmentAuth.EnvironmentAuth).revokeSession(first.sessionId);
          expect(
            yield* sql`SELECT name FROM sqlite_master WHERE name = 'avalon_sql_migrations'`,
          ).toEqual([]);
          const link = yield* auth.createPairingLink({ proofKeyThumbprint: "device" });
          expect(
            (yield* auth
              .exchangeBootstrapCredentialForAccessToken(link.credential, undefined, metadata, {
                proofKeyThumbprint: "device",
              })
              .pipe(Effect.flip))._tag,
          ).toBe("ServerAuthInvalidCredentialError");
        }).pipe(
          Effect.scoped,
          Effect.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-auth-cli-" })),
        ),
    );

    it.effect.each([
      "other-devices",
      "other-devices-live",
      "other-key",
      "other-key-expired",
      "expired-revocation",
      "expired-revocation-live-sibling",
      "individual",
      "individual-connected-expired",
      "individual-connected-expired-original",
      "individual-connected-expired-alone",
      "same-key-caller",
      "same-key-caller-connected-expired",
      "same-key-caller-expired",
      "other-key-caller",
      "insert-race",
    ] as const)("%s", (action) =>
      Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const exchange = () =>
          auth.createPairingLink({ subject: "one-time-token", proofKeyThumbprint: "device" }).pipe(
            Effect.flatMap((link) =>
              auth.exchangeBootstrapCredentialForAccessToken(link.credential, undefined, metadata, {
                proofKeyThumbprint: "device",
              }),
            ),
          );
        const first = yield* exchange();
        const original = yield* sessions.verify(first.access_token);
        if (action === "other-key" || action === "other-key-expired") {
          const other = yield* sessions.issue({
            proofKeyThumbprint: "other",
            ttl: Duration.hours(1),
          });
          let caller = original;
          if (action === "other-key-expired") {
            yield* TestClock.adjust(Duration.minutes(61));
            caller = yield* sessions.verify((yield* exchange()).access_token);
          }
          yield* auth.revokeOtherClientSessions(caller.sessionId);
          const link = yield* auth.createPairingLink({ proofKeyThumbprint: "other" });
          expect(
            (yield* auth
              .exchangeBootstrapCredentialForAccessToken(link.credential, undefined, metadata, {
                proofKeyThumbprint: "other",
              })
              .pipe(Effect.flip))._tag,
          ).toBe("ServerAuthInvalidCredentialError");
          expect(Exit.isFailure(yield* sessions.verify(other.token).pipe(Effect.exit))).toBe(true);
          yield* exchange();
          expect(
            (yield* sessions.verify((yield* exchange()).access_token)).proofKeyThumbprint,
          ).toBe("device");
        } else if (action === "other-devices" || action === "other-devices-live") {
          if (action === "other-devices") yield* TestClock.adjust(Duration.minutes(61));
          const current = yield* sessions.verify((yield* exchange()).access_token);
          yield* auth.revokeOtherClientSessions(current.sessionId);
          expect(
            (yield* sessions.verify((yield* exchange()).access_token)).proofKeyThumbprint,
          ).toBe("device");
        } else if (action === "expired-revocation") {
          // A pairing link's session renews, so it lapses only once its renewal window has passed.
          yield* TestClock.adjust(Duration.sum(Duration.days(30), Duration.minutes(1)));
          yield* sessions.revoke(original.sessionId);
          yield* exchange();
        } else if (
          action === "expired-revocation-live-sibling" ||
          action === "individual-connected-expired-original" ||
          action === "individual-connected-expired-alone"
        ) {
          if (action !== "expired-revocation-live-sibling")
            yield* sessions.markConnected(original.sessionId);
          yield* TestClock.adjust(Duration.minutes(61));
          if (action !== "individual-connected-expired-alone") yield* exchange();
          yield* sessions.revoke(original.sessionId);
          const link = yield* auth.createPairingLink({
            subject: "cloud-connect",
            proofKeyThumbprint: "device",
          });
          expect(
            (yield* auth
              .exchangeBootstrapCredentialForAccessToken(link.credential, undefined, metadata, {
                proofKeyThumbprint: "device",
              })
              .pipe(Effect.flip))._tag,
          ).toBe("ServerAuthInvalidCredentialError");
        } else if (action.startsWith("same-key-caller") || action === "other-key-caller") {
          if (action === "same-key-caller-connected-expired")
            yield* sessions.markConnected(original.sessionId);
          if (action.endsWith("expired")) yield* TestClock.adjust(Duration.minutes(61));
          const callerToken =
            action === "other-key-caller"
              ? (yield* sessions.issue({ proofKeyThumbprint: "desktop" })).token
              : (yield* exchange()).access_token;
          const caller = yield* sessions.verify(callerToken);
          expect(yield* auth.revokeClientSession(caller.sessionId, original.sessionId)).toBe(true);
          const sql = yield* SqlClient.SqlClient;
          expect(
            yield* sql`SELECT revoked_at FROM auth_sessions WHERE session_id = ${original.sessionId}`,
          ).toEqual([{ revoked_at: expect.any(String) }]);
          const link = yield* auth.createPairingLink({
            subject: "cloud-connect",
            proofKeyThumbprint: "device",
          });
          const mint = yield* auth
            .exchangeBootstrapCredentialForAccessToken(link.credential, undefined, metadata, {
              proofKeyThumbprint: "device",
            })
            .pipe(Effect.exit);
          expect(Exit.isSuccess(mint)).toBe(action !== "other-key-caller");
          if (action !== "other-key-caller")
            expect((yield* sessions.verify(callerToken)).sessionId).toBe(caller.sessionId);
        } else if (action === "individual") {
          const sibling = yield* exchange();
          yield* sessions.revoke(original.sessionId);
          expect(
            Exit.isFailure(yield* sessions.verify(sibling.access_token).pipe(Effect.exit)),
          ).toBe(true);
        } else if (action === "individual-connected-expired") {
          yield* sessions.markConnected(original.sessionId);
          yield* TestClock.adjust(Duration.minutes(61));
          const renewed = yield* sessions.verify((yield* exchange()).access_token);
          const changes = yield* Queue.unbounded<SessionStore.SessionCredentialChange>();
          yield* sessions.streamChanges.pipe(
            Stream.runForEach((change) => Queue.offer(changes, change)),
            Effect.forkScoped({ startImmediately: true }),
          );
          yield* sessions.revoke(renewed.sessionId);
          const sql = yield* SqlClient.SqlClient;
          expect(
            yield* sql`SELECT revoked_at FROM auth_sessions WHERE session_id = ${original.sessionId}`,
          ).toEqual([{ revoked_at: expect.any(String) }]);
          expect([yield* Queue.take(changes), yield* Queue.take(changes)]).toEqual(
            expect.arrayContaining([
              { type: "clientRemoved", sessionId: original.sessionId },
              { type: "clientRemoved", sessionId: renewed.sessionId },
            ]),
          );
          expect(
            (yield* sessions.listActive()).some(
              (session) => session.sessionId === original.sessionId,
            ),
          ).toBe(false);
        } else {
          yield* (yield* SessionHooks).checkExchange("device", { method: "one-time-token" });
          yield* sessions.revoke(original.sessionId);
          const control = yield* sessions.issue();
          const changes = yield* Queue.unbounded<SessionStore.SessionCredentialChange>();
          yield* sessions.streamChanges.pipe(
            Stream.runForEach((change) => Queue.offer(changes, change)),
            Effect.forkScoped({ startImmediately: true }),
          );
          const late = yield* sessions.issue({ proofKeyThumbprint: "device" }).pipe(Effect.flip);
          expect(late._tag).toBe("SessionCredentialIssueError");
          if (late._tag !== "SessionCredentialIssueError") return yield* Effect.die(late);
          yield* sessions.markConnected(control.sessionId);
          expect((yield* Queue.take(changes)).type).toBe("clientUpserted");
          expect(yield* Queue.take(changes)).toEqual({
            type: "clientRemoved",
            sessionId: late.sessionId,
          });
          const sql = yield* SqlClient.SqlClient;
          expect(
            yield* sql`SELECT revoked_at FROM auth_sessions WHERE session_id = ${late.sessionId}`,
          ).toEqual([{ revoked_at: expect.any(String) }]);
        }
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.effect.each([
      "wrong-link",
      "spent",
      "bulk-after-repair",
      "issued-before-revoke",
      "issued-before-revoke-at-expiry",
      "issued-before-bulk",
    ] as const)("repair guard: %s", (guard) =>
      Effect.gen(function* () {
        const sessions = yield* SessionStore.SessionStore;
        const sql = yield* SqlClient.SqlClient;
        const hooks = yield* SessionHooks.pipe(
          Effect.provide(
            ProofKeySessions.layer.pipe(
              Layer.provide(
                Layer.succeed(
                  ConfigProvider.ConfigProvider,
                  ConfigProvider.fromEnv({ env: { AVALON_ENABLED: "true" } }),
                ),
              ),
            ),
          ),
        );
        const bulkFromDesktop = sessions
          .issue({ proofKeyThumbprint: "desktop" })
          .pipe(Effect.flatMap((desktop) => sessions.revokeAllExcept(desktop.sessionId)));
        const first = yield* sessions.issue({
          proofKeyThumbprint: "device",
          ttl: Duration.hours(1),
        });
        const issuedBefore = guard.startsWith("issued-before");
        if (issuedBefore) yield* hooks.recordRepair("device", "A");
        if (guard === "issued-before-revoke-at-expiry") yield* TestClock.adjust(Duration.hours(1));
        if (guard === "issued-before-bulk") yield* bulkFromDesktop;
        else yield* sessions.revoke(first.sessionId);
        if (!issuedBefore) yield* hooks.recordRepair("device", "A");
        const grant = {
          method: "one-time-token",
          proofKeyThumbprint: "device",
          pairingLinkId: "A",
        };
        if (guard === "spent") {
          expect(yield* hooks.checkExchange("device", grant)).toBe(true);
          const next = yield* sessions.issue({ proofKeyThumbprint: "device" });
          yield* sessions.revoke(next.sessionId);
        } else if (guard === "bulk-after-repair") {
          expect(yield* hooks.checkExchange("device", grant)).toBe(true);
          yield* bulkFromDesktop;
        }
        expect(
          yield* hooks.checkExchange("device", {
            ...grant,
            pairingLinkId: guard === "wrong-link" ? "B" : "A",
          }),
        ).toBe(false);
        if (guard === "wrong-link")
          expect(
            yield* sql`SELECT consumed_at FROM avalon_auth_key_repairs WHERE pairing_link_id = 'A'`,
          ).toEqual([{ consumed_at: null }]);
      }).pipe(Effect.provide(layer)),
    );

    it.effect(
      "failed revocation rolls back without publishing removals or disconnecting clients",
      () =>
        Effect.gen(function* () {
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const first = yield* sessions.issue({ proofKeyThumbprint: "device" });
          const sibling = yield* sessions.issue({ proofKeyThumbprint: "device" });
          yield* sessions.markConnected(first.sessionId);
          const changes = yield* Queue.unbounded<SessionStore.SessionCredentialChange>();
          yield* sessions.streamChanges.pipe(
            Stream.runForEach((change) => Queue.offer(changes, change)),
            Effect.forkScoped({ startImmediately: true }),
          );
          yield* sql`CREATE TABLE reject_revoke_ids (session_id TEXT)`;
          yield* sql`INSERT INTO reject_revoke_ids VALUES (${sibling.sessionId})`;
          yield* sql`CREATE TRIGGER reject_revoke BEFORE UPDATE ON auth_sessions WHEN NEW.session_id IN (SELECT session_id FROM reject_revoke_ids) BEGIN SELECT RAISE(ABORT, 'cannot revoke'); END`;
          expect(Exit.isFailure(yield* sessions.revoke(first.sessionId).pipe(Effect.exit))).toBe(
            true,
          );
          expect(yield* Queue.size(changes)).toBe(0);
          expect(
            (yield* sessions.listActive()).find((session) => session.sessionId === first.sessionId)
              ?.connected,
          ).toBe(true);
          expect((yield* sessions.verify(first.token)).sessionId).toBe(first.sessionId);
          yield* sql`DROP TRIGGER reject_revoke`;
          yield* sessions.revoke(first.sessionId);
          const removed = [yield* Queue.take(changes), yield* Queue.take(changes)];
          expect(removed).toEqual(
            expect.arrayContaining([
              { type: "clientRemoved", sessionId: first.sessionId },
              { type: "clientRemoved", sessionId: sibling.sessionId },
            ]),
          );

          // Replacement and proof-key revoke run the plain store inside Avalon's own write, so a
          // failure later in that write must take back what the store would have announced.
          const phone = yield* sessions.issue({ proofKeyThumbprint: "phone" });
          const linked = yield* sessions.issue({ proofKeyThumbprint: "linked" });
          const keyMade = yield* sessions.issue({ subject: "avalon-tasks-tasks" });
          yield* sessions.markConnected(phone.sessionId);
          for (let i = 0; i < 4; i++)
            expect((yield* Queue.take(changes)).type).toBe("clientUpserted");
          yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES ('org', 'Org', '')`;
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('asha', 'org', 'asha', 'Asha', '', 'member')`;
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at, parent_session_id)
          VALUES (${phone.sessionId}, 'org', 'asha', 0, NULL), (${linked.sessionId}, 'org', 'asha', 0, ${phone.sessionId})`;
          yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
          VALUES (${keyMade.sessionId}, 'org', 'asha', 'Key', 0, 9999999999999, ${phone.sessionId})`;
          yield* sql`DELETE FROM reject_revoke_ids`;
          yield* sql`INSERT INTO reject_revoke_ids VALUES (${keyMade.sessionId})`;
          yield* sql`CREATE TRIGGER reject_revoke BEFORE UPDATE ON auth_sessions WHEN NEW.session_id IN (SELECT session_id FROM reject_revoke_ids) BEGIN SELECT RAISE(ABORT, 'cannot revoke'); END`;
          expect(
            Exit.isFailure(
              yield* sessions
                .issue({ proofKeyThumbprint: "phone", replaceSessionId: phone.sessionId })
                .pipe(Effect.exit),
            ),
          ).toBe(true);
          expect(Exit.isFailure(yield* sessions.revokeByProofKey("phone").pipe(Effect.exit))).toBe(
            true,
          );
          expect(yield* Queue.size(changes)).toBe(0);
          expect(
            (yield* sessions.listActive()).find((session) => session.sessionId === phone.sessionId)
              ?.connected,
          ).toBe(true);
          // Without the failure, revoking phone ends its own key but never cascades to linked.
          yield* sql`DROP TRIGGER reject_revoke`;
          yield* sessions.revokeByProofKey("phone");
          expect(Exit.isFailure(yield* sessions.verify(keyMade.token).pipe(Effect.exit))).toBe(
            true,
          );
          expect((yield* sessions.verify(linked.token)).sessionId).toBe(linked.sessionId);
        }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.effect(
      "finds a renewed revoked device without revoking another device or mapping unbound sessions",
      () =>
        Effect.gen(function* () {
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const original = yield* sessions.issue({
            proofKeyThumbprint: "device",
            ttl: Duration.hours(1),
          });
          const other = yield* sessions.issue({
            proofKeyThumbprint: "other",
            ttl: Duration.hours(2),
          });
          const unbound = yield* sessions.issue();
          yield* TestClock.adjust(Duration.minutes(59));
          const renewed = yield* sessions.issue({ proofKeyThumbprint: "device" });
          yield* TestClock.adjust(Duration.minutes(2));
          yield* sessions.revoke(renewed.sessionId);
          const revoked = (proofKey: string) =>
            sql`SELECT ${ProofKeySessions.proofKeyRevoked(sql, proofKey)} AS revoked`;
          expect(yield* revoked("device")).toEqual([{ revoked: 1 }]);
          expect(yield* revoked("other")).toEqual([{ revoked: 0 }]);
          expect(
            yield* sql`SELECT * FROM avalon_auth_session_keys WHERE session_id = ${unbound.sessionId}`,
          ).toEqual([]);
          expect(
            yield* sql`SELECT revoked_at FROM auth_sessions WHERE session_id = ${original.sessionId}`,
          ).toEqual([{ revoked_at: null }]);
          expect((yield* sessions.verify(other.token)).sessionId).toBe(other.sessionId);
          yield* sql`CREATE TRIGGER reject_key_mapping BEFORE INSERT ON avalon_auth_session_keys
        BEGIN SELECT RAISE(ABORT, 'mapping unavailable'); END`;
          expect(
            (yield* sessions.issue({ proofKeyThumbprint: "failed-mapping" }).pipe(Effect.flip))
              ._tag,
          ).toBe("SessionCredentialIssueError");
          expect(
            yield* sql`SELECT * FROM auth_sessions WHERE session_id NOT IN (SELECT session_id FROM avalon_auth_session_keys) AND session_id != ${unbound.sessionId}`,
          ).toEqual([]);
          yield* sql`DROP TRIGGER reject_key_mapping`;
          yield* sql`CREATE TRIGGER reject_session BEFORE INSERT ON auth_sessions
        BEGIN SELECT RAISE(ABORT, 'session unavailable'); END`;
          expect(
            (yield* sessions.issue({ proofKeyThumbprint: "orphan" }).pipe(Effect.flip))._tag,
          ).toBe("SessionCredentialIssueError");
          expect(
            yield* sql`SELECT m.proof_key_thumbprint FROM avalon_auth_session_keys m
        LEFT JOIN auth_sessions s ON s.session_id = m.session_id WHERE s.session_id IS NULL`,
          ).toEqual([]);
        }).pipe(Effect.provide(layer)),
    );

    it.effect.each(["individual", "bulk-expired"] as const)(
      "blocks fresh cloud mints after %s revoke until an owner uses a bound repair pairing",
      (revocation) =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const mint = (subject = "cloud-connect", bound = "device") =>
            Effect.gen(function* () {
              const link = yield* auth.createPairingLink({
                subject: subject === "repair" ? "one-time-token" : subject,
                proofKeyThumbprint: bound,
              });
              if (subject === "repair") yield* recordRepair(bound, link.id);
              return link;
            });
          const exchange = (credential: string, thumbprint = "device") =>
            auth.exchangeBootstrapCredentialForAccessToken(credential, undefined, metadata, {
              proofKeyThumbprint: thumbprint,
            });
          const first = yield* exchange((yield* mint()).credential);
          const issued = yield* sessions.verify(first.access_token);
          if (revocation === "individual") yield* sessions.revoke(issued.sessionId);
          else {
            yield* TestClock.adjust(Duration.minutes(61));
            const desktop = yield* exchange(
              (yield* mint("cloud-connect", "desktop")).credential,
              "desktop",
            );
            const caller = yield* exchange(
              (yield* mint("cloud-connect", "desktop")).credential,
              "desktop",
            );
            yield* auth.revokeOtherClientSessions(
              (yield* sessions.verify(caller.access_token)).sessionId,
            );
            expect(
              Exit.isFailure(yield* sessions.verify(desktop.access_token).pipe(Effect.exit)),
            ).toBe(true);
            yield* exchange((yield* mint("cloud-connect", "desktop")).credential, "desktop");
          }
          const denied = yield* exchange((yield* mint()).credential).pipe(Effect.exit);
          expect(Exit.isFailure(denied)).toBe(true);
          const unboundRepair = yield* auth.createPairingLink({ subject: "one-time-token" });
          yield* recordRepair("device", unboundRepair.id);
          expect((yield* exchange(unboundRepair.credential).pipe(Effect.flip))._tag).toBe(
            "ServerAuthInvalidCredentialError",
          );
          const other = yield* exchange(
            (yield* mint("cloud-connect", "other")).credential,
            "other",
          );
          expect((yield* sessions.verify(other.access_token)).proofKeyThumbprint).toBe("other");
          const repair = yield* mint("repair");
          expect(
            Exit.isFailure(yield* exchange(repair.credential, "other").pipe(Effect.exit)),
          ).toBe(true);
          const sql = yield* SqlClient.SqlClient;
          const wrongLink = yield* mint("one-time-token");
          expect((yield* exchange(wrongLink.credential).pipe(Effect.flip))._tag).toBe(
            "ServerAuthInvalidCredentialError",
          );
          expect(
            yield* sql`SELECT consumed_at FROM avalon_auth_key_repairs WHERE pairing_link_id = ${repair.id}`,
          ).toEqual([{ consumed_at: null }]);
          const repaired = yield* exchange(repair.credential);
          expect((yield* sessions.verify(repaired.access_token)).subject).toBe("one-time-token");
          expect(Exit.isFailure(yield* exchange(repair.credential).pipe(Effect.exit))).toBe(true);
          expect(
            yield* sql`SELECT thumbprint, pairing_link_id, typeof(created_at) AS created_type, typeof(consumed_at) AS consumed_type FROM avalon_auth_key_repairs WHERE pairing_link_id = ${repair.id}`,
          ).toEqual([
            {
              thumbprint: "device",
              pairing_link_id: repair.id,
              created_type: "integer",
              consumed_type: "integer",
            },
          ]);
          expect((yield* sessions.verify(repaired.access_token)).proofKeyThumbprint).toBe("device");
          yield* exchange((yield* mint()).credential);
          yield* sessions.revoke((yield* sessions.verify(repaired.access_token)).sessionId);
          // A spent repair cannot acknowledge a subsequent revocation, even without grant replay protection.
          const retryHooks = yield* SessionHooks.pipe(
            Effect.provide(
              ProofKeySessions.layer.pipe(
                Layer.provide(
                  Layer.succeed(
                    ConfigProvider.ConfigProvider,
                    ConfigProvider.fromEnv({ env: { AVALON_ENABLED: "true" } }),
                  ),
                ),
              ),
            ),
          );
          expect(
            yield* retryHooks.checkExchange("device", {
              method: "one-time-token",
              proofKeyThumbprint: "device",
              pairingLinkId: repair.id,
            }),
          ).toBe(false);
          expect((yield* exchange((yield* mint()).credential).pipe(Effect.flip))._tag).toBe(
            "ServerAuthInvalidCredentialError",
          );
        }).pipe(Effect.provide(layer)),
    );
    /** Avalon Flow's auth routes as the server serves them, on this test's database. */
    const serveAuth = Effect.fnUntraced(function* () {
      const services = yield* Effect.context<
        | EnvironmentAuth.EnvironmentAuth
        | SessionStore.SessionStore
        | Digest.Digest
        | SqlClient.SqlClient
      >();
      const routes = HttpApiBuilder.layer(AuthRoutes).pipe(
        Layer.provide(AuthHttp.layer),
        Layer.provide(AuthHttp.layerAuthenticatedAuth),
        Layer.provideMerge(Layer.succeedContext(services)),
        Layer.provideMerge(
          ServerSecretStore.layer.pipe(
            Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-link-routes-" })),
            Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          ),
        ),
        Layer.provide(configProvider(true)),
        Layer.provide(HttpServer.layerServices),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      return (path: string, body: object, headers: Record<string, string> = {}) =>
        Effect.promise(() =>
          handler(
            new Request(`http://avalon.example${path}`, {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify(body),
            }),
          ),
        );
    });
    const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
    const liveLinks = (sql: SqlClient.SqlClient) =>
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM auth_pairing_links
      WHERE revoked_at IS NULL AND consumed_at IS NULL`.pipe(Effect.map((rows) => rows[0]?.n ?? 0));
    const liveSessions = (sql: SqlClient.SqlClient) =>
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM auth_sessions WHERE revoked_at IS NULL`.pipe(
        Effect.map((rows) => rows[0]?.n ?? 0),
      );
    const ownerSession = (
      sessions: SessionStore.SessionStore["Service"],
      ttl?: Duration.Duration,
    ) =>
      sessions.issue({
        scopes: AuthStandardClientScopes,
        method: "bearer-access-token",
        subject: "paired-client",
        ...(ttl === undefined ? {} : { ttl }),
      });

    it.effect(
      "the pairing-token route records each link's maker; a maker gone meanwhile gets nothing; a spend racing its maker's sign-out is refused",
      () =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const post = yield* serveAuth();
          const mint = (token: string, body: object = {}) =>
            post("/api/auth/pairing-token", body, bearer(token)).pipe(
              Effect.flatMap((response) =>
                Effect.promise(async () => ({
                  status: response.status,
                  link: (response.ok ? await response.json() : null) as {
                    readonly id: string;
                    readonly credential: string;
                  } | null,
                })),
              ),
            );

          // Recorded: the maker is the session that asked.
          const a = yield* ownerSession(sessions);
          const made = yield* mint(a.token);
          expect(made.status).toBe(200);
          expect(
            yield* sql`SELECT maker_session_id FROM avalon_auth_pairing_link_makers
            WHERE pairing_link_id = ${made.link!.id}`,
          ).toEqual([{ maker_session_id: a.sessionId }]);

          // Signed out while the link was being made: no credential, and no live link left.
          const b = yield* ownerSession(sessions);
          const linksBefore = yield* liveLinks(sql);
          yield* sql.unsafe(`CREATE TEMP TRIGGER avalon_maker_leaves AFTER INSERT ON auth_pairing_links
          BEGIN UPDATE auth_sessions SET revoked_at = '1970-01-01T00:00:00.000Z'
            WHERE session_id = '${b.sessionId}'; END`);
          const refusedMint = yield* mint(b.token);
          yield* sql.unsafe("DROP TRIGGER avalon_maker_leaves");
          expect(refusedMint.status).toBe(500);
          expect(refusedMint.link).toBeNull();
          expect(yield* liveLinks(sql)).toBe(linksBefore);

          // "Sign out other devices" ends the links the other devices made.
          const c = yield* ownerSession(sessions);
          const fromC = yield* mint(c.token);
          const keeper = yield* ownerSession(sessions);
          yield* auth.revokeOtherClientSessions(keeper.sessionId);
          expect(
            yield* sql`SELECT revoked_at IS NOT NULL AS revoked FROM auth_pairing_links
            WHERE id = ${fromC.link!.id}`,
          ).toEqual([{ revoked: 1 }]);

          // Spent while its maker signs out: refused as a bad credential, and no session left.
          const d = yield* ownerSession(sessions);
          const fromD = yield* mint(d.token);
          const sessionsBefore = yield* liveSessions(sql);
          yield* sql.unsafe(`CREATE TEMP TRIGGER avalon_maker_leaves AFTER INSERT ON auth_sessions
          BEGIN UPDATE auth_sessions SET revoked_at = '1970-01-01T00:00:00.000Z'
            WHERE session_id = '${d.sessionId}'; END`);
          const spent = yield* post("/api/auth/browser-session", {
            credential: fromD.link!.credential,
          });
          yield* sql.unsafe("DROP TRIGGER avalon_maker_leaves");
          expect(spent.status).toBe(401);
          // The maker went (one fewer) and nothing new stayed signed in.
          expect(yield* liveSessions(sql)).toBe(sessionsBefore - 1);
        }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.effect("a browser re-pairing itself keeps the links it made, still usable", () =>
      Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const post = yield* serveAuth();
        const browser = yield* auth.createBrowserSession(
          (yield* auth.createPairingLink()).credential,
          metadata,
        );
        const cookie = { cookie: `${sessions.cookieName}=${browser.sessionToken}` };
        const made = yield* post("/api/auth/pairing-token", {}, cookie);
        expect(made.status).toBe(200);
        const link = (yield* Effect.promise(() => made.json())) as { readonly credential: string };
        // The same browser pairs again: its session is replaced.
        const again = yield* post(
          "/api/auth/browser-session",
          { credential: (yield* auth.createPairingLink()).credential },
          cookie,
        );
        expect(again.status).toBe(200);
        expect(yield* sessions.verify(browser.sessionToken).pipe(Effect.flip)).toMatchObject({
          _tag: "SessionTokenRevokedError",
        });
        // The link it made before still signs a new device in.
        const spent = yield* post("/api/auth/browser-session", { credential: link.credential });
        expect(spent.status).toBe(200);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.effect("a desktop re-bootstrapping keeps the links it made, still usable", () =>
      Effect.gen(function* () {
        const sessions = yield* SessionStore.SessionStore;
        const post = yield* serveAuth();
        const desktop = () =>
          sessions.issue({
            subject: "desktop-bootstrap",
            method: "bearer-access-token",
            scopes: AuthStandardClientScopes,
            replaceActiveForSubjectAndMethod: true,
          });
        const before = yield* desktop();
        const made = yield* post("/api/auth/pairing-token", {}, bearer(before.token));
        expect(made.status).toBe(200);
        const link = (yield* Effect.promise(() => made.json())) as { readonly credential: string };
        // The desktop bootstraps again: its earlier session is replaced.
        yield* desktop();
        expect(yield* sessions.verify(before.token).pipe(Effect.flip)).toMatchObject({
          _tag: "SessionTokenRevokedError",
        });
        const spent = yield* post("/api/auth/browser-session", { credential: link.credential });
        expect(spent.status).toBe(200);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.effect("an MCP approval code whose maker signed out is refused at the decision", () =>
      Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const sql = yield* SqlClient.SqlClient;
        const post = yield* serveAuth();
        const a = yield* ownerSession(sessions);
        const made = yield* post(
          "/api/auth/pairing-token",
          { access: "full-access" },
          bearer(a.token),
        );
        expect(made.status).toBe(200);
        const code = (yield* Effect.promise(() => made.json())) as { readonly credential: string };
        // Signed out as the code is being spent (the link itself still unspent).
        yield* sql`UPDATE auth_sessions SET revoked_at = ${"1970-01-01T00:00:00.000Z"}
        WHERE session_id = ${a.sessionId}`;
        expect(
          (yield* auth.consumeMcpApprovalCode(code.credential, "full-access").pipe(Effect.flip))
            ._tag,
        ).toBe("ServerAuthMcpApprovalCodeError");
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.effect("removing a device ends the links an older, run-out session on its key made", () =>
      Effect.gen(function* () {
        const sessions = yield* SessionStore.SessionStore;
        const sql = yield* SqlClient.SqlClient;
        const older = yield* sessions.issue({
          method: "dpop-access-token",
          proofKeyThumbprint: "shared-key",
          scopes: AuthStandardClientScopes,
          ttl: Duration.minutes(1),
        });
        const link = yield* (yield* EnvironmentAuth.EnvironmentAuth).issuePairingCredential();
        yield* sql`INSERT INTO avalon_auth_pairing_link_makers (pairing_link_id, maker_session_id, made_at)
          VALUES (${link.id}, ${older.sessionId}, 0)`;
        yield* TestClock.adjust(Duration.minutes(2));
        // A maker that ran out counts as signed out: its link can't be spent either.
        expect(yield* madeBySignedOutSession(sql, link.id)).toBe(true);
        const newer = yield* sessions.issue({
          method: "dpop-access-token",
          proofKeyThumbprint: "shared-key",
          scopes: AuthStandardClientScopes,
        });
        const owner = yield* ownerSession(sessions);
        yield* sessions.revoke(newer.sessionId, owner.sessionId);
        expect(
          yield* sql`SELECT revoked_at IS NOT NULL AS revoked FROM auth_pairing_links
            WHERE id = ${link.id}`,
        ).toEqual([{ revoked: 1 }]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
    it.effect(
      "a device that signs itself out pairs again with a new link; one removed elsewhere stays out",
      () =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const pair = (thumbprint: string) =>
            Effect.gen(function* () {
              const link = yield* auth.createPairingLink();
              const issued = yield* auth.exchangeBootstrapCredentialForAccessToken(
                link.credential,
                undefined,
                metadata,
                { proofKeyThumbprint: thumbprint },
              );
              const session = yield* sessions.verify(issued.access_token);
              return { ...session, token: issued.access_token };
            });
          const refused = (thumbprint: string) =>
            pair(thumbprint).pipe(
              Effect.exit,
              Effect.map((exit) => Exit.isFailure(exit)),
            );
          const linkFrom = (sessionId: string) =>
            auth
              .issuePairingCredential()
              .pipe(Effect.tap((link) => recordLinkMaker(sql, link.credential, sessionId)));
          const cancelled = (link: { readonly id: string }) =>
            sql<{ revoked: number }>`SELECT revoked_at IS NOT NULL AS revoked
            FROM auth_pairing_links WHERE id = ${link.id}`.pipe(
              Effect.map((rows) => rows[0]?.revoked === 1),
            );

          // (1) Signing itself out ends the session and the links it made, and a new link works
          // on the same key at once.
          const phone = yield* pair("phone");
          const fromPhone = yield* linkFrom(phone.sessionId);
          expect(yield* signOutOwnSession(auth, phone.sessionId)).toBe(true);
          expect(yield* cancelled(fromPhone)).toBe(true);
          expect(yield* sessions.verify(phone.token).pipe(Effect.flip)).toMatchObject({
            _tag: "SessionTokenRevokedError",
          });
          expect((yield* ProofKeySessions.deviceBlockState(phone.sessionId)).state).not.toBe(
            "blocked",
          );
          const again = yield* pair("phone");

          // (2) Removed from another session, the same device is still kept out.
          const desk = yield* pair("desk");
          yield* auth.revokeClientSession(desk.sessionId, again.sessionId);
          expect(yield* refused("phone")).toBe(true);

          // (3) A key already kept out by another sign-out stays out after one of its sessions
          // signs itself out (made directly: the host never leaves a session live on such a key).
          const tablet = yield* pair("tablet");
          const older = yield* pair("tablet");
          yield* sql`UPDATE auth_sessions SET revoked_at = ${"1970-01-01T00:00:00.000Z"}
          WHERE session_id = ${older.sessionId}`;
          yield* sql`UPDATE avalon_auth_session_keys SET individually_revoked = 2, marked_at = 1
          WHERE session_id = ${older.sessionId}`;
          expect(yield* signOutOwnSession(auth, tablet.sessionId)).toBe(true);
          expect(yield* refused("tablet")).toBe(true);

          // (5) A browser's cookie session has no key: it signs out as before and marks nothing.
          const browser = yield* sessions.issue({
            method: "browser-session-cookie",
            scopes: AuthStandardClientScopes,
          });
          const fromBrowser = yield* linkFrom(browser.sessionId);
          expect(yield* signOutOwnSession(auth, browser.sessionId)).toBe(true);
          expect(yield* cancelled(fromBrowser)).toBe(true);
          expect(
            yield* sql`SELECT 1 FROM avalon_auth_session_keys WHERE session_id = ${browser.sessionId}`,
          ).toEqual([]);
        }).pipe(Effect.provide(layer)),
    );
    it.effect(
      "a sign-out waits for a key-bound exchange in flight, which leaves no session and no Connect trust",
      () =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const grants = yield* PairingGrantStore.PairingGrantStore;
          const sql = yield* SqlClient.SqlClient;
          const phone = yield* auth.exchangeBootstrapCredentialForAccessToken(
            (yield* auth.createPairingLink()).credential,
            undefined,
            metadata,
            { proofKeyThumbprint: "connect-phone" },
          );
          const old = yield* sessions.verify(phone.access_token);
          // The part of a Connect exchange after it spent its credential, under the lock it holds.
          const spent = yield* Deferred.make<void>();
          const exchange = yield* auth
            .withConnectTrustLock(
              Effect.gen(function* () {
                yield* Deferred.await(spent);
                yield* grants.trustConnectDevice("connect-phone", metadata);
                return yield* sessions.issue({
                  method: "dpop-access-token",
                  proofKeyThumbprint: "connect-phone",
                });
              }),
            )
            .pipe(Effect.forkChild);
          yield* Effect.yieldNow;
          const signOut = yield* signOutOwnSession(auth, old.sessionId).pipe(Effect.forkChild);
          yield* Effect.yieldNow;
          // The sign-out waits for the exchange; the old session is still in.
          expect((yield* sessions.verify(phone.access_token)).sessionId).toBe(old.sessionId);
          yield* Deferred.succeed(spent, undefined);
          const fresh = yield* Fiber.join(exchange);
          expect(yield* Fiber.join(signOut)).toBe(true);
          // It ended the session the exchange made on the same key, and the Connect trust it set.
          expect(yield* sessions.verify(fresh.token).pipe(Effect.flip)).toMatchObject({
            _tag: "SessionTokenRevokedError",
          });
          expect(
            yield* sql`SELECT 1 FROM auth_connect_devices WHERE proof_key_thumbprint = 'connect-phone'`,
          ).toEqual([]);
        }).pipe(Effect.provide(layer)),
    );

    it.effect(
      "a sign-out that fails after its revoke leaves the session in and nothing half-done",
      () =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const issued = yield* auth.exchangeBootstrapCredentialForAccessToken(
            (yield* auth.createPairingLink()).credential,
            undefined,
            metadata,
            { proofKeyThumbprint: "failing-phone" },
          );
          const phone = yield* sessions.verify(issued.access_token);
          yield* sql`INSERT INTO auth_connect_devices (proof_key_thumbprint, approved_at)
          VALUES ('failing-phone', ${"1970-01-01T00:00:00.000Z"})`;
          // The clean-up after the revoke fails.
          yield* sql`CREATE TEMP TRIGGER fail_sign_out BEFORE DELETE ON auth_connect_devices
          BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`;
          expect(
            Exit.isFailure(yield* signOutOwnSession(auth, phone.sessionId).pipe(Effect.exit)),
          ).toBe(true);
          yield* sql`DROP TRIGGER fail_sign_out`;
          expect((yield* sessions.verify(issued.access_token)).sessionId).toBe(phone.sessionId);
          expect(
            yield* sql`SELECT individually_revoked FROM avalon_auth_session_keys
            WHERE session_id = ${phone.sessionId}`,
          ).toEqual([{ individually_revoked: 0 }]);
          expect(
            yield* sql`SELECT 1 FROM auth_connect_devices WHERE proof_key_thumbprint = 'failing-phone'`,
          ).toEqual([{ 1: 1 }]);
        }).pipe(Effect.provide(layer)),
    );

    it.effect(
      "a session that ran out on the way still drops its device's Connect trust when it signs out",
      () =>
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const sessions = yield* SessionStore.SessionStore;
          const sql = yield* SqlClient.SqlClient;
          const phone = yield* sessions.issue({
            method: "dpop-access-token",
            proofKeyThumbprint: "late-phone",
            ttl: Duration.minutes(1),
          });
          yield* sql`INSERT INTO auth_connect_devices (proof_key_thumbprint, approved_at)
          VALUES ('late-phone', ${"1970-01-01T00:00:00.000Z"})`;
          yield* TestClock.adjust(Duration.minutes(2));
          yield* signOutOwnSession(auth, phone.sessionId);
          expect(
            yield* sql`SELECT 1 FROM auth_connect_devices WHERE proof_key_thumbprint = 'late-phone'`,
          ).toEqual([]);
          expect((yield* ProofKeySessions.deviceBlockState(phone.sessionId)).state).not.toBe(
            "blocked",
          );
        }).pipe(Effect.provide(layer)),
    );
  },
);
