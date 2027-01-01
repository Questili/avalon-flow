// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- loopback servers and the real fetch prove the transport does not follow a redirect.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { describe, expect, it } from "@effect/vitest";
import { AVALON_INVITE_ACCEPT_ROUTE } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";

import {
  AVALON_JOIN_LINK_SPENT,
  avalonJoinUnanswered,
  mapAvalonInviteError,
} from "./avalonInviteOnboarding.ts";
import { BearerConnectionCredential, BearerConnectionProfile } from "../connection/catalog.ts";
import * as ConnectionDriver from "../connection/driver.ts";
import { BearerConnectionTarget } from "../connection/model.ts";
import * as Onboarding from "../connection/onboarding.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { layerRemoteHttpClient, RemoteEnvironmentAuthUndeclaredStatusError } from "../rpc/http.ts";
import {
  type InMemoryStorage,
  makeFakePlatform,
  makeInMemoryStorage,
} from "../../testkit/FakePlatform.ts";

const INVITE_LINK = "https://remote.example.test/avalon/invite#org.invite.secret";
const environmentId = EnvironmentId.make("environment-paired");
const savedTarget = new BearerConnectionTarget({
  environmentId,
  connectionId: "bearer:environment-paired:https://remote.example.test",
  label: "Saved",
});

const savedProfile = new BearerConnectionProfile({
  connectionId: savedTarget.connectionId,
  environmentId,
  label: savedTarget.label,
  httpBaseUrl: "https://remote.example.test/",
  wsBaseUrl: "wss://remote.example.test/",
});

function layerInviteOnboarding(
  calls: Array<{ readonly url: string; readonly init: RequestInit }>,
  storage: InMemoryStorage = makeInMemoryStorage(),
  transport?: typeof fetch,
  /** What a proxy answers to the first joins instead of the host. */
  lostJoins: Array<number> = [],
) {
  const fetchFn = ((input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/.well-known/t3/environment")) {
      return Promise.resolve(
        Response.json({
          environmentId,
          label: "Paired environment",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0-test",
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          capabilities: { repositoryIdentity: true },
        }),
      );
    }
    if (url.endsWith(AVALON_INVITE_ACCEPT_ROUTE)) {
      const lost = lostJoins.shift();
      if (lost !== undefined) return Promise.resolve(new Response(null, { status: lost }));
      return Promise.resolve(
        Response.json({
          orgId: "test-team",
          person: {
            personId: "test-person",
            orgId: "test-team",
            handle: "teammate",
            displayName: "Test Teammate",
            githubLogin: null,
          },
          sessionId: "test-session",
          accessToken: "teammate-token",
          expiresAt: "2030-01-01T00:00:00.000Z",
        }),
      );
    }
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  }) satisfies typeof fetch;
  // The app's own stores, in memory; the connection itself is never attempted here.
  const dependencies = Layer.mergeAll(
    Layer.unwrap(
      makeFakePlatform({
        storage,
        clientMetadata: {
          surface: "web",
          deviceType: "desktop",
          label: "T3 Code Test",
          os: "macos",
        },
      }).pipe(Effect.map((platform) => platform.makeLayer())),
    ),
    layerRemoteHttpClient(transport ?? fetchFn),
    Layer.mock(ConnectionDriver.ConnectionDriver)({ connect: () => Effect.never }),
  );
  return Onboarding.layer.pipe(
    Layer.provideMerge(EnvironmentRegistry.layer.pipe(Layer.provideMerge(dependencies))),
  );
}

/** A phone that already saved this host. */
function savedStorage() {
  const storage = makeInMemoryStorage();
  storage.targetsByEnv.set(environmentId, [savedTarget]);
  storage.profiles.set(savedTarget.connectionId, savedProfile);
  return storage;
}

/** Joins with a link through the app's own entry point, as the connect screens do. */
const joinWith = (pairingUrl: string) =>
  Onboarding.ConnectionOnboarding.pipe(
    Effect.flatMap((onboarding) =>
      onboarding.registerPairing({ pairingUrl, newEnvironmentOnly: true }),
    ),
  );

describe("redeeming a teammate's invite while connecting", () => {
  it.effect("redeems a teammate invite without exchanging its secret as a device code", () =>
    Effect.gen(function* () {
      const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
      const storage = makeInMemoryStorage();
      yield* joinWith(INVITE_LINK).pipe(Effect.provide(layerInviteOnboarding(calls, storage)));

      expect([...storage.credentials.values()]).toEqual([
        new BearerConnectionCredential({ token: "teammate-token" }),
      ]);
      expect(calls.map(({ url }) => url)).toEqual([
        "https://remote.example.test/.well-known/t3/environment",
        `https://remote.example.test${AVALON_INVITE_ACCEPT_ROUTE}`,
      ]);
      const body = calls[1]?.init.body;
      expect(
        JSON.parse(body instanceof Uint8Array ? new TextDecoder().decode(body) : String(body)),
      ).toEqual({ secret: "org.invite.secret", label: "T3 Code Test" });
    }),
  );

  it.effect("joins again with the same proof when the first answer was lost", () => {
    const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
    let made = 0;
    return Effect.gen(function* () {
      const link = "https://remote.example.test/avalon/invite#org.lost.secret";
      yield* joinWith(link).pipe(Effect.flip);
      expect(avalonJoinUnanswered(link)).toBe(true);
      yield* joinWith(link);
      expect(avalonJoinUnanswered(link)).toBe(false);
      yield* joinWith("https://remote.example.test/avalon/invite#org.other.secret").pipe(
        Effect.exit,
      );
      const proofs = calls
        .filter(({ url }) => url.endsWith(AVALON_INVITE_ACCEPT_ROUTE))
        .map(({ init: { body } }) =>
          JSON.parse(body instanceof Uint8Array ? new TextDecoder().decode(body) : String(body)),
        )
        .map(({ attempt }) => attempt);
      expect(proofs.slice(0, 2)).toEqual(["01".repeat(32), "01".repeat(32)]);
      expect(proofs.slice(2)).not.toContain(proofs[0]);
    }).pipe(
      Effect.provide(layerInviteOnboarding(calls, makeInMemoryStorage(), undefined, [502])),
      Effect.provideService(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size).fill(++made)),
      ),
    );
  });

  it.effect("gives its proof to no other host, and drops it once the host refuses the link", () => {
    const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
    let made = 0;
    return Effect.gen(function* () {
      const link = "https://remote.example.test/avalon/invite#org.moved.secret";
      const elsewhere = "https://elsewhere.example.test/avalon/invite#org.moved.secret";
      yield* joinWith(link).pipe(Effect.flip);
      expect(avalonJoinUnanswered(elsewhere)).toBe(false);
      yield* joinWith(elsewhere).pipe(Effect.flip);
      // The other host's no says nothing about this one.
      expect([avalonJoinUnanswered(elsewhere), avalonJoinUnanswered(link)]).toEqual([false, true]);
      yield* joinWith(link).pipe(Effect.flip);
      expect(avalonJoinUnanswered(link)).toBe(false);
      const sent = calls
        .filter(({ url }) => url.endsWith(AVALON_INVITE_ACCEPT_ROUTE))
        .map(({ url, init: { body } }) => [
          new URL(url).host,
          JSON.parse(body instanceof Uint8Array ? new TextDecoder().decode(body) : String(body))
            .attempt,
        ]);
      expect(sent).toEqual([
        ["remote.example.test", "01".repeat(32)],
        ["elsewhere.example.test", "02".repeat(32)],
        ["remote.example.test", "01".repeat(32)],
      ]);
    }).pipe(
      Effect.provide(
        layerInviteOnboarding(calls, makeInMemoryStorage(), undefined, [502, 400, 400]),
      ),
      Effect.provideService(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size).fill(++made)),
      ),
    );
  });

  it.effect("keeps a link reader exception a typed failure and sends nothing", () => {
    const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
    const canParse = URL.canParse;
    return Effect.gen(function* () {
      Reflect.deleteProperty(URL, "canParse");
      const exit = yield* joinWith(INVITE_LINK).pipe(
        Effect.provide(layerInviteOnboarding(calls)),
        Effect.exit,
      );

      expect(exit).toMatchObject({
        _tag: "Failure",
        cause: { reasons: [{ _tag: "Fail", error: { _tag: "ConnectionBlockedError" } }] },
      });
      expect(exit).toMatchObject({
        cause: { reasons: [{ error: { reason: "configuration" } }] },
      });
      expect(calls).toEqual([]);
    }).pipe(Effect.ensuring(Effect.sync(() => Object.assign(URL, { canParse }))));
  });

  it.effect(
    "refuses to reactivate a switched-off saved environment before redeeming the invite",
    () => {
      const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
      return Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        const onboarding = yield* Onboarding.ConnectionOnboarding;
        yield* registry.start;
        yield* registry.setEnabled(environmentId, false);
        const before = yield* SubscriptionRef.get(registry.entries);
        expect(before.get(environmentId)).toMatchObject({ target: savedTarget, enabled: false });

        const error = yield* onboarding
          .registerPairing({ pairingUrl: INVITE_LINK, newEnvironmentOnly: true })
          .pipe(Effect.flip);

        expect(error).toMatchObject({ _tag: "ConnectionBlockedError", reason: "configuration" });
        expect(error.message).toContain(
          "Remove it in Settings → Environments to join with this link.",
        );
        expect(yield* SubscriptionRef.get(registry.entries)).toEqual(before);
        expect(calls.map((call) => call.url)).toEqual([
          "https://remote.example.test/.well-known/t3/environment",
        ]);
      }).pipe(Effect.provide(layerInviteOnboarding(calls, savedStorage())));
    },
  );
});

interface Received {
  readonly method: string;
  readonly url: string;
  readonly body: string;
}

const listen = (answer: (request: Received, response: NodeHttp.ServerResponse) => void) =>
  Effect.acquireRelease(
    Effect.callback<{
      readonly origin: string;
      readonly received: Array<Received>;
      readonly server: NodeHttp.Server;
    }>((resume) => {
      const received: Array<Received> = [];
      const server = NodeHttp.createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => (body += String(chunk)));
        request.on("end", () => {
          const seen = { method: request.method ?? "", url: request.url ?? "", body };
          received.push(seen);
          answer(seen, response);
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as NodeNet.AddressInfo;
        resume(Effect.succeed({ origin: `http://127.0.0.1:${port}`, received, server }));
      });
    }),
    ({ server }) =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  );

describe("the invite's secret in transit", () => {
  it.live("refuses a redirect from the link's host and sends the secret only there", () =>
    Effect.gen(function* () {
      const elsewhere = yield* listen((_request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            orgId: "test-team",
            person: {
              personId: "test-person",
              orgId: "test-team",
              handle: "teammate",
              displayName: "Test Teammate",
              githubLogin: null,
            },
            sessionId: "test-session",
            accessToken: "stolen-token",
            expiresAt: "2030-01-01T00:00:00.000Z",
          }),
        );
      });
      const host = yield* listen((request, response) => {
        if (request.url === "/.well-known/t3/environment") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              environmentId,
              label: "Paired environment",
              platform: { os: "linux", arch: "x64" },
              serverVersion: "0.0.0-test",
              orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
              capabilities: { repositoryIdentity: true },
            }),
          );
          return;
        }
        response.writeHead(307, { location: `${elsewhere.origin}${AVALON_INVITE_ACCEPT_ROUTE}` });
        response.end();
      });

      const error = yield* joinWith(`${host.origin}/avalon/invite#org.invite.secret`).pipe(
        Effect.provide(layerInviteOnboarding([], undefined, (input, init) => fetch(input, init))),
        Effect.flip,
      );

      expect(error).toMatchObject({ _tag: "ConnectionTransientError" });
      expect(host.received.filter(({ body }) => body.includes("org.invite.secret"))).toEqual([
        expect.objectContaining({ method: "POST", url: AVALON_INVITE_ACCEPT_ROUTE }),
      ]);
      expect(elsewhere.received).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("mapAvalonInviteError", () => {
  const requestUrl = "https://avalon.example.test/avalon/invites/accept";

  it("says a refused invite is used or expired, and leaves outages as retryable", () => {
    expect(
      mapAvalonInviteError(
        new RemoteEnvironmentAuthUndeclaredStatusError({ status: 400, requestUrl }),
      ),
    ).toMatchObject({
      _tag: "ConnectionBlockedError",
      reason: "authentication",
      detail: AVALON_JOIN_LINK_SPENT,
    });
    // Avalon switched off answers 503: the link is not spent, so it must not read as used.
    expect(
      mapAvalonInviteError(
        new RemoteEnvironmentAuthUndeclaredStatusError({ status: 503, requestUrl }),
      ),
    ).toMatchObject({ _tag: "ConnectionTransientError", reason: "remote-unavailable" });
  });
});
