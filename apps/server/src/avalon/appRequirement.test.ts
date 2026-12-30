import { assert, it } from "@effect/vitest";
import {
  AuthStandardClientScopes,
  type EnvironmentAuthorizationError,
} from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import type { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "./persistence/migratedSqlite.testkit.ts";
import {
  gateFor,
  AVALON_REQUIRED_PHONE_LEVEL,
  gateAvalonFile,
  loadAppHelp,
  loadAppRequirement,
  recordClientBuild,
  TOO_OLD,
  type AvalonAppClient,
  type AvalonAppConnection,
} from "./appRequirement.ts";
import { pairSession } from "./auth/ProofKeySessions.testkit.ts";
import { AvalonIdentity } from "./chat/AvalonIdentity.ts";
import * as Chat from "./chat/layer.ts";
import * as Avalon from "./layer.ts";
import { avalonHostDependencies } from "./lead/layer.testkit.ts";
import { makeAvalonHandlers } from "./rpcHandlers.ts";

const links = {
  ios: "https://testflight.example.com/join/invented",
  android: "https://downloads.example.com/avalon.apk",
};
const atMinimum = (minimumLevel: number | null, client: AvalonAppClient): AvalonAppConnection => ({
  client,
  requirement: { minimumLevel, ...links },
});

it("gates only a phone below the minimum, and nothing without one", () => {
  for (const [minimum, client, gate] of [
    [null, { surface: "mobile" }, "open"],
    [null, { surface: "mobile", avalonLevel: 1 }, "open"],
    [3, { surface: "mobile", avalonLevel: 3 }, "open"],
    [3, { surface: "mobile", avalonLevel: 4 }, "open"],
    [3, { surface: "mobile", avalonLevel: 2 }, "tooOld"],
    [3, { surface: "mobile" }, "tooOld"],
    [3, { surface: "web" }, "open"],
    [3, { surface: "desktop" }, "open"],
    [3, {}, "open"],
  ] as const) {
    assert.strictEqual(
      gateFor(atMinimum(minimum, client)),
      gate,
      JSON.stringify([minimum, client]),
    );
  }
  assert.strictEqual(gateFor(undefined), "open");
});

it.effect(
  "a gated phone gets no new URL for an Avalon file, and other files are not Avalon's",
  () =>
    Effect.gen(function* () {
      const avalonFile = `${STORED_ID.attachmentDash}0b7c4f2e-91d3-4a8b-b6f0-2c5e8d1a7f34-jpg`;
      const gated = atMinimum(3, { surface: "mobile", avalonLevel: 2 });
      for (const [connection, attachmentId, refused] of [
        [gated, avalonFile, true],
        // Found by the same file name on a case-insensitive disk.
        [gated, `./${avalonFile.toUpperCase()}`, true],
        [gated, "thread-1f6a-0b7c4f2e-91d3-4a8b-b6f0-2c5e8d1a7f34-png", false],
        [atMinimum(3, { surface: "mobile", avalonLevel: 3 }), avalonFile, false],
        [atMinimum(3, { surface: "web" }), avalonFile, false],
        [undefined, avalonFile, false],
      ] as const) {
        const exit = yield* Effect.exit(
          gateAvalonFile(connection, { _tag: "attachment", attachmentId }),
        );
        const label = JSON.stringify([connection?.client ?? null, attachmentId]);
        if (!refused) {
          assert.isTrue(Exit.isSuccess(exit), label);
          continue;
        }
        assert.isTrue(Exit.isFailure(exit), label);
        const refusal = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
        assert.deepInclude(refusal, { _tag: "EnvironmentAuthorizationError", message: TOO_OLD });
      }
    }),
);

const session = {
  sessionId: AuthSessionId.make("phone-session"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const avalon = Avalon.layer.pipe(
  Layer.provideMerge(avalonHostDependencies),
  Layer.provideMerge(Chat.layer),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);
// The gate refuses before a payload is decoded, so the refused calls need none.
const call = (handlers: object, tag: string) =>
  Reflect.apply(Reflect.get(handlers, tag) as (payload: unknown) => unknown, undefined, [{}]);

it.effect("a gated phone is refused everything but finding its host and the requirement", () =>
  Effect.gen(function* () {
    yield* pairSession(session.sessionId);
    const handlers = yield* makeAvalonHandlers(
      session,
      undefined,
      atMinimum(3, { surface: "mobile", os: "iOS", avalonLevel: 2 }),
    );
    const subscribed = yield* Stream.runDrain(
      call(handlers, "avalon.chats.subscribe") as Stream.Stream<
        never,
        EnvironmentAuthorizationError
      >,
    ).pipe(Effect.flip);
    const acted = yield* (
      call(handlers, "avalon.widgets.act") as Effect.Effect<never, EnvironmentAuthorizationError>
    ).pipe(Effect.flip);
    for (const refusal of [subscribed, acted]) {
      assert.deepStrictEqual(
        [refusal._tag, refusal.message, refusal.appTooOld],
        ["EnvironmentAuthorizationError", TOO_OLD, true],
      );
    }
    assert.strictEqual(
      TOO_OLD,
      "This app is too old for this company's Avalon Flow. Update this app, then open it again.",
    );
    // A phone app from before the rename asks by the old names; answering only one leaves it on
    // "isn't running at that address" instead of "update".
    for (const name of ["avalon", "kin"]) {
      const orgs = yield* call(handlers, `${name}.orgs.list`) as Effect.Effect<{
        me: Array<unknown>;
      }>;
      assert.lengthOf(orgs.me, 1);
      const requirement = yield* call(handlers, `${name}.app.requirement`) as Effect.Effect<{
        minimumLevel: number | null;
        link: string | null;
        hostVersion: string;
      }>;
      assert.deepInclude(requirement, { minimumLevel: 3, link: links.ios });
      assert.isNotEmpty(requirement.hostVersion);
    }
    const oldWeb = yield* makeAvalonHandlers(session, undefined, atMinimum(3, { surface: "web" }));
    assert.include(
      yield* (call(oldWeb, "kin.orgs.list") as Effect.Effect<never, AvalonChatError>).pipe(
        Effect.flip,
      ),
      { reason: "disabled" },
    );
  }).pipe(Effect.provide(avalon)),
);

it.effect("an invalid minimum falls back to the level this host needs, and logs once", () =>
  Effect.gen(function* () {
    const logs: Array<unknown> = [];
    const requirement = yield* loadAppRequirement().pipe(
      Effect.provide(
        Layer.merge(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              AVALON_MIN_PHONE_LEVEL: "three",
              AVALON_PHONE_UPDATE_LINK_IOS: links.ios,
            }),
          ),
          Logger.layer([Logger.make((entry) => void logs.push(entry.message))]),
        ),
      ),
    );
    assert.deepStrictEqual(requirement, {
      minimumLevel: AVALON_REQUIRED_PHONE_LEVEL,
      ios: links.ios,
      android: null,
    });
    assert.lengthOf(logs, 1);
    assert.include(JSON.stringify(logs), "AVALON_MIN_PHONE_LEVEL");
    // A level-5 phone asks for lists and records this host no longer has: it is told to update.
    assert.strictEqual(
      gateFor({ client: { surface: "mobile", avalonLevel: 5 }, requirement }),
      "tooOld",
    );
    assert.strictEqual(
      gateFor({
        client: { surface: "mobile", avalonLevel: AVALON_REQUIRED_PHONE_LEVEL },
        requirement,
      }),
      "open",
    );
    assert.strictEqual(gateFor({ client: { surface: "web" }, requirement }), "open");
  }),
);

const builds = (handlers: object) =>
  call(handlers, "avalon.app.builds") as Effect.Effect<{
    minimumLevel: number | null;
    phones: Array<{ person: string | null; level: number | null; below: boolean }>;
  }>;

it.effect("the owner sees each phone in use, its person, level and whether it is below", () =>
  Effect.gen(function* () {
    yield* pairSession(session.sessionId);
    const sql = yield* SqlClient.SqlClient;
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    const { orgId } = Context.get(services, AvalonIdentity).owner;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('meera', ${orgId}, 'meera', 'Meera', '2026-11-15T00:00:00.000Z', 'member')`;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES ('meera-phone', ${orgId}, 'meera', 0)`;
    const member = (sessionId: string) => ({
      ...session,
      sessionId: AuthSessionId.make(sessionId),
      subject: STORED_ID.memberSubject,
      scopes: [AuthAvalonChatScope],
    });
    for (const [connected, surface, clientOs, avalonLevel, at] of [
      [member("meera-phone"), "mobile", "Android", 2, 2_000],
      [member("unbound-phone"), "mobile", "iOS", undefined, 1_000],
      [member("meera-web"), "web", "macOS", undefined, 3_000],
    ] as const) {
      yield* TestClock.setTime(at);
      yield* recordClientBuild(connected, {
        surface,
        appVersion: "1.4.0",
        clientOs,
        ...(avalonLevel === undefined ? {} : { avalonLevel }),
      });
    }
    const handlers = yield* makeAvalonHandlers(
      session,
      undefined,
      atMinimum(2, { surface: "web", avalonLevel: 1 }),
    );
    assert.deepStrictEqual(yield* call(handlers, "avalon.app.builds") as Effect.Effect<unknown>, {
      minimumLevel: 2,
      links: { ios: true, android: true },
      phones: [
        {
          person: "Meera",
          os: "Android",
          version: "1.4.0",
          level: 2,
          lastSeenAt: "1970-01-01T00:00:02.000Z",
          below: false,
        },
        {
          person: null,
          os: "iOS",
          version: "1.4.0",
          level: null,
          lastSeenAt: "1970-01-01T00:00:01.000Z",
          below: true,
        },
      ],
    });
  }).pipe(Effect.provide(avalon)),
);

it.effect("the owner's own phone, paired the standard way, is listed under the owner", () =>
  Effect.gen(function* () {
    yield* pairSession(session.sessionId);
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    const owner = Context.get(services, AvalonIdentity).owner;
    const sql = yield* SqlClient.SqlClient;
    const [name] = yield* sql<{ display_name: string }>`SELECT display_name FROM avalon_people
      WHERE org_id = ${owner.orgId} AND person_id = ${owner.personId}`;
    // The socket's step for an ordinary standard pairing: no `kin:chat` among its scopes.
    yield* recordClientBuild(session, {
      surface: "mobile",
      appVersion: "1.4.0",
      clientOs: "iOS",
      avalonLevel: 1,
    });
    const handlers = yield* makeAvalonHandlers(
      session,
      undefined,
      atMinimum(null, { surface: "web" }),
    );
    // Before raising the minimum to 2, the owner must see their own level-1 phone.
    assert.deepStrictEqual(
      (yield* builds(handlers)).phones.map(({ person, level }) => ({ person, level })),
      [{ person: name?.display_name ?? "(no owner name)", level: 1 }],
    );
  }).pipe(Effect.provide(avalon)),
);

const helpWith = (env: Record<string, string>) =>
  loadAppHelp().pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

it.effect(
  "Get help shows the host's support contact only when it is a plain email or web link",
  () =>
    Effect.gen(function* () {
      const set = yield* helpWith({
        AVALON_SUPPORT_EMAIL: " help@example.com ",
        AVALON_SUPPORT_URL: "https://support.example.com/avalon",
        AVALON_BUILD_COMMIT: "a".repeat(40),
      });
      assert.deepStrictEqual(set.support, {
        email: "help@example.com",
        url: "https://support.example.com/avalon",
      });
      assert.strictEqual(set.hostCommit, "a".repeat(40));
      assert.deepStrictEqual((yield* helpWith({})).support, { email: null, url: null });
      for (const [email, url] of [
        ["help@example.com?subject=hi", "javascript:alert(1)"],
        ["mailto:help@example.com", "data:text/html,hi"],
        ["Help Desk <help@example.com>", "file:///etc/passwd"],
        ["not an address", "support.example.com"],
      ] as const) {
        const help = yield* helpWith({ AVALON_SUPPORT_EMAIL: email, AVALON_SUPPORT_URL: url });
        assert.deepStrictEqual(help.support, { email: null, url: null }, `${email} ${url}`);
      }
      assert.isNull((yield* helpWith({ AVALON_BUILD_COMMIT: "$(rm -rf ~)" })).hostCommit);
    }),
);

it.effect("every signed-in person reads Get help, with the host's migration level", () =>
  Effect.gen(function* () {
    yield* pairSession(session.sessionId);
    const handlers = yield* makeAvalonHandlers(
      session,
      undefined,
      atMinimum(null, { surface: "web" }),
    );
    const help = yield* call(handlers, "avalon.app.help") as Effect.Effect<{
      hostVersion: string;
      migrationLevel: number | null;
    }>;
    assert.isNotEmpty(help.hostVersion);
    assert.isAbove(help.migrationLevel ?? 0, 0);
  }).pipe(Effect.provide(avalon)),
);
