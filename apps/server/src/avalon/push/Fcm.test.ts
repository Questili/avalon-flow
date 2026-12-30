// oxlint-disable effecttsgo/node-builtin-import -- a throwaway RSA key on disk, as a service-account file is.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import type { AvalonPushToken } from "@t3tools/contracts/avalonPush";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import { assertSignedJwt } from "../signJwt.testkit.ts";
import { withRetryWaits } from "./pushClock.testkit.ts";
import {
  FCM_TOKEN_URL,
  AvalonFcmTransport,
  layer,
  loadFcmCredentials,
  makeFcmTransport,
} from "./Fcm.ts";

const NOW = Date.parse("2026-11-08T00:00:00Z");
const token = "fcm-phone:APA91b-test_token-0123456789" as AvalonPushToken;

const keyFile = Effect.acquireRelease(
  Effect.sync(() => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-fcm-"));
    const pair = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const write = (name: string, value: unknown) => {
      const path = NodePath.join(dir, name);
      NodeFS.writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
      return path;
    };
    const account = {
      type: "service_account",
      project_id: "ambermill-avalon",
      client_email: "avalon-push@ambermill-avalon.iam.gserviceaccount.example",
      private_key: pair.privateKey.export({ type: "pkcs8", format: "pem" }),
    };
    const ec = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    return {
      dir,
      good: write("service-account.json", account),
      notJson: write("not-json.json", "{"),
      notAccount: write("other.json", { type: "authorized_user", client_id: "x" }),
      ecKey: write("ec.json", {
        ...account,
        private_key: ec.privateKey.export({ type: "pkcs8", format: "pem" }),
      }),
      publicKey: pair.publicKey,
    };
  }),
  ({ dir }) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const load = (env: Record<string, string>) =>
  Effect.result(loadFcmCredentials()).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
  );

/** A fake Google: answers the token endpoint and FCM as told, and records every request. */
const fakeGoogle = (
  answer: (
    url: string,
    calls: number,
  ) => { status: number; body: unknown; headers?: Record<string, string> },
) => {
  const requests: Array<{ url: string; authorization: string | undefined; body: string }> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      requests.push({ url: request.url, authorization: request.headers.authorization, body });
      const calls = requests.filter((one) => one.url === request.url).length;
      const reply = answer(request.url, calls);
      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(reply.body), {
          status: reply.status,
          ...(reply.headers === undefined ? {} : { headers: reply.headers }),
        }),
      );
    }),
  );
  return { requests, client };
};

it.effect("loads the service account only from its file, and never says what is in it", () =>
  Effect.gen(function* () {
    const file = yield* keyFile;
    const failures = [
      [{}, "no FCM service account is configured"],
      [
        { AVALON_FCM_SERVICE_ACCOUNT_FILE: NodePath.join(file.dir, "missing.json") },
        "can't be read",
      ],
      [{ AVALON_FCM_SERVICE_ACCOUNT_FILE: file.notJson }, "isn't a service-account key"],
      [{ AVALON_FCM_SERVICE_ACCOUNT_FILE: file.notAccount }, "isn't a service-account key"],
      [{ AVALON_FCM_SERVICE_ACCOUNT_FILE: file.ecKey }, "isn't an RSA key"],
    ] as const;
    for (const [env, reason] of failures) {
      const result = yield* load(env);
      assert.isTrue(result._tag === "Failure" && result.failure.includes(reason), reason);
      if (result._tag === "Failure") assert.notInclude(result.failure, "PRIVATE KEY");
    }
    const loaded = yield* load({ AVALON_FCM_SERVICE_ACCOUNT_FILE: file.good });
    assert.isTrue(loaded._tag === "Success" && loaded.success.projectId === "ambermill-avalon");
    // Unset, the server starts as before: Android push is off, said once, and nothing is sent.
    const said: Array<unknown> = [];
    const off = yield* Effect.gen(function* () {
      const fcm = yield* AvalonFcmTransport;
      return { status: fcm.status, sent: yield* fcm.send({ token, data: {}, priority: "HIGH" }) };
    }).pipe(
      Effect.provide(
        layer.pipe(
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
          Layer.provideMerge(
            Logger.layer([Logger.make(({ message }) => said.push(message))], {
              mergeWithExisting: false,
            }),
          ),
        ),
      ),
    );
    assert.deepStrictEqual(off, {
      status: "unconfigured",
      sent: { status: 0, reason: "unconfigured" },
    });
    assert.deepStrictEqual(said.flat(), [
      "Avalon push to Android is off: no FCM service account is configured.",
    ]);
  }),
);

it.effect("signs the token exchange, keeps the access token until near its end, and renews", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const file = yield* keyFile;
    const loaded = yield* load({ AVALON_FCM_SERVICE_ACCOUNT_FILE: file.good });
    if (loaded._tag !== "Success") return assert.fail("no credentials");
    const send = `https://fcm.googleapis.com/v1/projects/ambermill-avalon/messages:send`;
    let refuse = false;
    const google = fakeGoogle((url, calls) =>
      url === FCM_TOKEN_URL
        ? { status: 200, body: { access_token: `access-${calls}`, expires_in: 3600 } }
        : refuse
          ? ((refuse = false),
            { status: 401, body: { error: { status: "UNAUTHENTICATED", code: 401 } } })
          : { status: 200, body: { name: "projects/ambermill-avalon/messages/1" } },
    );
    const fcm = yield* makeFcmTransport(loaded.success).pipe(
      Effect.provideService(HttpClient.HttpClient, google.client),
    );
    const push = {
      token,
      data: { title: "Finance · Update", message: "Hi" },
      priority: "HIGH",
    } as const;
    assert.deepStrictEqual(yield* fcm.send(push), { status: 200, reason: undefined });

    const [exchange, sent] = google.requests;
    assert.strictEqual(exchange?.url, FCM_TOKEN_URL);
    const form = new URLSearchParams(exchange?.body);
    assert.strictEqual(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
    const assertion = form.get("assertion");
    assert.isNotNull(assertion);
    if (assertion === null) return;
    assertSignedJwt(
      assertion,
      file.publicKey,
      { alg: "RS256", typ: "JWT" },
      {
        iss: "avalon-push@ambermill-avalon.iam.gserviceaccount.example",
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: "https://oauth2.googleapis.com/token",
        iat: NOW / 1000,
        exp: NOW / 1000 + 3600,
      },
    );
    assert.strictEqual(sent?.url, send);
    assert.strictEqual(sent?.authorization, "Bearer access-1");
    assert.deepStrictEqual(JSON.parse(sent?.body ?? ""), {
      // Never delivered after the host forgets it sent it: seven days.
      message: { token, data: push.data, android: { priority: "HIGH", ttl: "604800s" } },
    });

    // Kept for the hour less five minutes, then exchanged again.
    yield* TestClock.adjust("54 minutes");
    yield* fcm.send(push);
    yield* TestClock.adjust("2 minutes");
    yield* fcm.send(push);
    const exchanges = () => google.requests.filter((one) => one.url === FCM_TOKEN_URL).length;
    assert.strictEqual(exchanges(), 2);
    assert.strictEqual(google.requests.at(-1)?.authorization, "Bearer access-2");

    // A token Google stopped taking is renewed once, and the push goes with the new one.
    refuse = true;
    assert.deepStrictEqual(yield* fcm.send(push), { status: 200, reason: undefined });
    assert.strictEqual(exchanges(), 3);
    assert.deepStrictEqual(
      google.requests.slice(-3).map((one) => [one.url, one.authorization]),
      [
        [send, "Bearer access-2"],
        [FCM_TOKEN_URL, undefined],
        [send, "Bearer access-3"],
      ],
    );
  }),
);

it.effect(
  "reads FCM's error code, tries twice more after Google's own trouble or throttling, and says when it refuses",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const file = yield* keyFile;
      const loaded = yield* load({ AVALON_FCM_SERVICE_ACCOUNT_FILE: file.good });
      if (loaded._tag !== "Success") return assert.fail("no credentials");
      const unavailable = { status: 503, body: { error: { status: "UNAVAILABLE" } } };
      const internal = { status: 500, body: { error: { status: "INTERNAL" } } };
      const unauthenticated = { status: 401, body: { error: { status: "UNAUTHENTICATED" } } };
      const answers = [
        {
          status: 404,
          body: {
            error: {
              status: "NOT_FOUND",
              details: [
                {
                  "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                  errorCode: "UNREGISTERED",
                },
              ],
            },
          },
        },
        unavailable,
        unavailable,
        internal,
        {
          status: 429,
          body: { error: { status: "RESOURCE_EXHAUSTED" } },
          headers: { "retry-after": "2" },
        },
        { status: 200, body: {} },
        internal,
        unauthenticated,
        unauthenticated,
        internal,
      ];
      const google = fakeGoogle((url) =>
        url === FCM_TOKEN_URL
          ? { status: 200, body: { access_token: "access", expires_in: 3600 } }
          : (answers.shift() ?? { status: 200, body: {} }),
      );
      const fcm = yield* makeFcmTransport(loaded.success).pipe(
        Effect.provideService(HttpClient.HttpClient, google.client),
      );
      const push = { token, data: { body: "{}" }, priority: "NORMAL" } as const;
      const sends = () => google.requests.filter((one) => one.url !== FCM_TOKEN_URL).length;
      const exchanges = () => google.requests.filter((one) => one.url === FCM_TOKEN_URL).length;
      // A token Google no longer knows is never tried again.
      assert.deepStrictEqual(yield* fcm.send(push), { status: 404, reason: "UNREGISTERED" });
      assert.strictEqual(sends(), 1);
      // Three tries at most, a second then four apart: the third answer stands.
      assert.deepStrictEqual(yield* withRetryWaits(fcm.send(push), 2), {
        result: { status: 500, reason: "INTERNAL" },
        waits: [1000, 4000],
      });
      assert.strictEqual(sends(), 4);
      // Throttled: tried again when Google says, and it lands.
      assert.deepStrictEqual(yield* withRetryWaits(fcm.send(push), 1), {
        result: { status: 200, reason: undefined },
        waits: [2000],
      });
      assert.strictEqual(sends(), 6);

      // A retry's answer never sets off a renewal, and a renewal's answer is never retried.
      assert.deepStrictEqual(yield* withRetryWaits(fcm.send(push), 1), {
        result: { status: 401, reason: "UNAUTHENTICATED" },
        waits: [1000],
      });
      assert.strictEqual(exchanges(), 1);
      assert.deepStrictEqual(yield* fcm.send(push), { status: 500, reason: "INTERNAL" });
      assert.strictEqual(exchanges(), 2);
      assert.strictEqual(sends(), 10);

      // A service account Google refuses sends nothing, is never asked again in the same send,
      // and Google is asked again next time.
      for (const status of [400, 401, 403]) {
        const said: Array<unknown> = [];
        const refused = fakeGoogle(() => ({ status, body: { error: "invalid_grant" } }));
        const off = yield* makeFcmTransport(loaded.success).pipe(
          Effect.provideService(HttpClient.HttpClient, refused.client),
        );
        const sent = yield* off
          .send(push)
          .pipe(Effect.provide(Logger.layer([Logger.make(({ message }) => said.push(message))])));
        assert.deepStrictEqual(sent, { status: 0, reason: "auth" });
        assert.deepStrictEqual(yield* off.send(push), { status: 0, reason: "auth" });
        assert.deepStrictEqual(
          refused.requests.map((one) => one.url),
          [FCM_TOKEN_URL, FCM_TOKEN_URL],
        );
        assert.deepStrictEqual(said, [
          [
            "Google refused Avalon's FCM service account: check AVALON_FCM_SERVICE_ACCOUNT_FILE.",
            { status },
          ],
        ]);
      }
      // Sends that wait on one exchange take its answer: Google is asked three times in all, not
      // three times for each of them, and a send after it has ended asks again.
      const down = fakeGoogle((url) =>
        url === FCM_TOKEN_URL ? unavailable : { status: 200, body: {} },
      );
      const stalled = yield* makeFcmTransport(loaded.success).pipe(
        Effect.provideService(HttpClient.HttpClient, down.client),
      );
      assert.deepStrictEqual(
        yield* withRetryWaits(
          Effect.all(
            Array.from({ length: 4 }, () => stalled.send(push)),
            {
              concurrency: "unbounded",
            },
          ),
          2,
        ),
        {
          result: Array.from({ length: 4 }, () => ({ status: 0, reason: "auth" })),
          waits: [1000, 4000],
        },
      );
      assert.strictEqual(down.requests.length, 3);
      assert.deepStrictEqual((yield* withRetryWaits(stalled.send(push), 2)).result, {
        status: 0,
        reason: "auth",
      });
      assert.strictEqual(down.requests.length, 6);

      // Google's own trouble getting the access token is asked again, as a push is.
      const tokenAnswers = [unavailable];
      const flaky = fakeGoogle((url) =>
        url === FCM_TOKEN_URL
          ? (tokenAnswers.shift() ?? {
              status: 200,
              body: { access_token: "late", expires_in: 3600 },
            })
          : { status: 200, body: {} },
      );
      const later = yield* makeFcmTransport(loaded.success).pipe(
        Effect.provideService(HttpClient.HttpClient, flaky.client),
      );
      assert.deepStrictEqual(yield* withRetryWaits(later.send(push), 1), {
        result: { status: 200, reason: undefined },
        waits: [1000],
      });
      assert.deepStrictEqual(
        flaky.requests.map((one) => [one.url, one.authorization]),
        [
          [FCM_TOKEN_URL, undefined],
          [FCM_TOKEN_URL, undefined],
          [`https://fcm.googleapis.com/v1/projects/ambermill-avalon/messages:send`, "Bearer late"],
        ],
      );
    }),
);
