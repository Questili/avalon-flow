// oxlint-disable effecttsgo/node-builtin-import -- the route test starts the real server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { onTestFinished } from "vite-plus/test";
import { AuthAvalonTasksScope } from "@t3tools/contracts/avalonAuth";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonTasksKey, AvalonTasksKeysIssueInput } from "@t3tools/contracts/avalonTasksKey";
import { type AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  EnvironmentAuthenticatedAuth,
  EnvironmentHttpApi,
} from "@t3tools/contracts/environmentHttp";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Etag from "effect/http/Etag";
import * as FileSystem from "effect/FileSystem";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { type AuthenticatedSession, EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../../auth/http.ts";
import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { CloudLink } from "../../cloud/CloudLink.ts";
import * as ServerConfig from "../../config.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as People from "../people/AvalonPeople.ts";
import { TasksKeyAudience } from "./audience.ts";
import { admitted, layer, layerAt, team } from "./tasksKey.testkit.ts";
import * as TasksKeys from "./TasksKeys.ts";
import { AVALON_GITHUB_HOOK_ROUTE } from "../github/appHook.ts";
import * as AvalonGitHubHookHttp from "../github/hookHttp.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { ROUTE_TABLE_LOG } from "../http/routeTable.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import * as McpClientOAuth from "../../mcp/McpClientOAuth.ts";
import * as McpGateway from "../../mcp/McpGateway.ts";
import * as McpGatewayHttp from "../../mcp/McpGatewayHttp.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as McpSignInNotices from "../../mcp/McpSignInNotices.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as CliAuth from "../auth/EnvironmentAuthRuntime.ts";
import { layerAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { cliCommits } from "../cli/announce.ts";
import { spaceMap } from "./spaces.ts";

const reason = <A, E extends { readonly reason?: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );

it.effect("a key nobody saw ends by itself, and one that arrived stands for its full time", () =>
  Effect.gen(function* () {
    const { orgId, zoya, arjun } = yield* team;
    const mine = Effect.map(TasksKeys.list(zoya.app, { orgId }), ({ keys }) =>
      keys.map((key) => key.label).toSorted(),
    );
    const make = (label: string) => TasksKeys.issue(zoya.app, { orgId, label, untilSeen: true });
    const opens = (secret: string) => Effect.map(TasksKeys.admit(secret), Option.isSome);
    const got = (app: AuthenticatedSession, { key }: { readonly key: AvalonTasksKey }) =>
      TasksKeys.received(app, { orgId, sessionId: key.sessionId });

    const lost = yield* make("Lost");
    assert.isTrue(yield* opens(lost.secret));
    // Trying again ends the one that never arrived.
    const seen = yield* make("Seen");
    assert.isFalse(yield* opens(lost.secret));
    assert.deepStrictEqual(yield* got(arjun.app, seen), { works: false });
    assert.deepStrictEqual(yield* got(zoya.app, seen), { works: true });
    assert.deepStrictEqual(yield* got(zoya.app, seen), { works: true });
    const late = yield* make("Late");
    assert.deepStrictEqual(yield* mine, ["Late", "Seen"]);

    yield* TestClock.adjust("10 minutes");
    assert.deepStrictEqual(yield* mine, ["Seen"]);
    assert.isFalse(yield* opens(late.secret));
    assert.deepStrictEqual(yield* got(zoya.app, late), { works: false });
    const [kept] = (yield* TasksKeys.list(zoya.app, { orgId })).keys;
    assert.strictEqual(kept?.expiresAt, seen.key.expiresAt);
  }).pipe(Effect.provide(layer)),
);

it.effect("a person makes keys only for themself, as many as they like, even two at once", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya, arjun } = yield* team;
    const sessions = yield* SessionStore;
    // Whoever the call names, the key is the caller's.
    const claimed = { orgId, label: "Invented laptop", personId: arjun.personId };
    const input: AvalonTasksKeysIssueInput = claimed;
    const first = yield* TasksKeys.issue(zoya.app, input);
    assert.deepInclude(first, { path: "/avalon/you/mcp" });
    assert.deepInclude(first.key, { personId: zoya.personId, label: "Invented laptop" });
    assert.isNull(first.key.lastUsedAt);
    const issued = yield* sessions
      .verify(first.secret)
      .pipe(Effect.provideService(TasksKeyAudience, true));
    assert.deepStrictEqual(issued.scopes, [AuthAvalonTasksScope]);
    assert.strictEqual(issued.subject, "avalon-coding-agent-spaces");

    const second = yield* TasksKeys.issue(zoya.app, { orgId });
    // Two at once: both are made.
    const both = yield* Effect.forEach(
      [zoya.app, zoya.app],
      (app) => Effect.result(TasksKeys.issue(app, { orgId })),
      { concurrency: 2 },
    );
    assert.deepStrictEqual(both.map((one) => one._tag).toSorted(), ["Success", "Success"]);
    // Past the three once refused.
    yield* TasksKeys.issue(zoya.app, { orgId });
    assert.lengthOf((yield* TasksKeys.list(zoya.app, { orgId })).keys, 5);
    const keyRows = yield* (yield* SqlClient.SqlClient)<{ n: number }>`SELECT COUNT(*) AS n
      FROM avalon_tasks_keys WHERE person_id = ${zoya.personId}`;
    assert.strictEqual(keyRows[0]?.n, 5);
    // Her keys are hers: Arjun makes his own.
    yield* TasksKeys.issue(arjun.app, { orgId });

    // A session that is no person in Avalon, as an agent's or a script's is, makes none.
    const script = yield* (yield* EnvironmentAuth).issueSession({ subject: "script" });
    const unpaired = yield* sessions.verify(script.token);
    assert.strictEqual(yield* reason(TasksKeys.issue(unpaired, { orgId })), "not_allowed");
    // Nor does a key make a key.
    assert.strictEqual(yield* reason(TasksKeys.issue(issued, { orgId })), "not_allowed");

    // Only the owner level reads another person's keys.
    assert.strictEqual(
      yield* reason(TasksKeys.list(zoya.app, { orgId, personId: arjun.personId })),
      "not_found",
    );
    assert.lengthOf((yield* TasksKeys.list(rhea.app, { orgId, personId: zoya.personId })).keys, 5);
    // A use is shown in the list, and an open list hears of it, once a minute at most.
    const touched: Array<string> = [];
    const observed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(RefreshHub.AvalonRefreshObserver, {
          touch: (_org, topic) => Effect.sync(() => void touched.push(topic)),
        }),
      );
    yield* observed(admitted(first.secret));
    yield* observed(admitted(first.secret));
    assert.deepStrictEqual(touched, ["people"]);
    const used = (yield* TasksKeys.list(zoya.app, { orgId })).keys.find(
      (one) => one.sessionId === first.key.sessionId,
    );
    assert.isNotNull(used?.lastUsedAt);
    // Last use is bookkeeping: when it can't be written, a live key still gets in.
    yield* (yield* SqlClient.SqlClient)`CREATE TRIGGER invented_last_use_fails
      BEFORE UPDATE OF last_used_at ON avalon_tasks_keys
      BEGIN SELECT RAISE(ABORT, 'invented write failure'); END`;
    assert.strictEqual((yield* admitted(second.secret)).personId, zoya.personId);
    const unrecorded = (yield* TasksKeys.list(zoya.app, { orgId })).keys.find(
      (one) => one.sessionId === second.key.sessionId,
    );
    assert.isNull(unrecorded?.lastUsedAt);
  }).pipe(Effect.provide(layer)),
);

it.effect("a session subject that key admission refuses is omitted from the key list", () =>
  Effect.gen(function* () {
    const { orgId, rhea } = yield* team;
    const { key } = yield* TasksKeys.issue(rhea.app, { orgId });
    const odd = yield* (yield* EnvironmentAuth).issueSession({
      subject: "browser",
      scopes: [AuthAvalonTasksScope],
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at,
        expires_at, made_by_session_id)
      VALUES (${odd.sessionId}, ${orgId}, ${rhea.personId}, 'Invented odd key', 0,
        ${odd.expiresAt.epochMilliseconds}, ${rhea.app.sessionId})`;
    assert.isTrue(Option.isNone(yield* TasksKeys.admit(odd.token)));
    assert.deepStrictEqual((yield* TasksKeys.list(rhea.app, { orgId })).keys, [key]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a coding agent key's list and revoke are scoped to the company", () =>
  Effect.gen(function* () {
    const { orgId, rhea } = yield* team;
    const { key } = yield* TasksKeys.issue(rhea.app, { orgId });
    const other = AvalonOrgId.make("invented-other-company");
    assert.strictEqual(
      yield* reason(TasksKeys.list(rhea.app, { orgId: other, personId: rhea.personId })),
      "not_found",
    );
    assert.strictEqual(
      yield* reason(TasksKeys.revoke(rhea.app, { orgId: other, sessionId: key.sessionId })),
      "not_found",
    );
    assert.lengthOf((yield* TasksKeys.list(rhea.app, { orgId })).keys, 1);
  }).pipe(Effect.provide(layer)),
);

const readIssue = Schema.decodeUnknownSync(AvalonTasksKeysIssueInput);
const readLegacyKeyList = Schema.decodeUnknownSync(
  Schema.Struct({
    keys: Schema.Array(
      AvalonTasksKey.mapFields(({ reach: _reach, answerCards: _answerCards, ...fields }) => fields),
    ),
  }),
);

it.effect("the signed-in person chooses each new key's reach once", () =>
  Effect.gen(function* () {
    const { orgId, zoya } = yield* team;
    const legacyInput = readIssue({ orgId });
    const tasks = yield* TasksKeys.issue(zoya.app, legacyInput);
    const requested = {
      orgId,
      reach: "everything" as const,
      answerCards: true,
      sessionId: tasks.key.sessionId,
    };
    const wide = yield* TasksKeys.issue(zoya.app, requested);
    const keySession = yield* (yield* SessionStore)
      .verify(tasks.secret)
      .pipe(Effect.provideService(TasksKeyAudience, true));

    assert.strictEqual(yield* reason(TasksKeys.issue(keySession, requested)), "not_allowed");
    assert.strictEqual(yield* reason(TasksKeys.list(keySession, { orgId })), "not_allowed");
    assert.strictEqual(yield* reason(TasksKeys.revoke(keySession, requested)), "not_allowed");
    assert.notStrictEqual(wide.key.sessionId, tasks.key.sessionId);
    assert.deepInclude(tasks.key, { reach: "spaces", answerCards: false });
    assert.deepInclude(wide.key, { reach: "everything", answerCards: true });
    const keys = (yield* TasksKeys.list(zoya.app, { orgId })).keys;
    assert.sameDeepMembers(keys, [tasks.key, wide.key]);

    assert.notProperty(readLegacyKeyList({ keys }).keys[0], "reach");
    assert.notProperty(readLegacyKeyList({ keys }).keys[0], "answerCards");
  }).pipe(Effect.provide(layer)),
);

it.effect("a key outlives its person's idle devices, and ends only by its own date or an end", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya, arjun } = yield* team;
    const people = yield* People.AvalonPeople;
    const sessions = yield* SessionStore;
    yield* TestClock.adjust("1 day");
    // Removed, a call admitted before removal reaches nothing.
    const arjunKey = yield* admitted((yield* TasksKeys.issue(arjun.app, { orgId })).secret);
    yield* people.removeAccess(rhea.app, { orgId, personId: arjun.personId });
    assert.strictEqual(yield* reason(spaceMap(arjunKey, {})), "not_allowed");
    const key = yield* admitted((yield* TasksKeys.issue(zoya.app, { orgId })).secret);
    yield* TestClock.adjust("29 days");
    yield* TestClock.adjust("12 hours");
    assert.isTrue((yield* Effect.exit(sessions.verify(zoya.token)))._tag === "Failure");
    // On purpose: a key is its own credential, so not opening Avalon Flow for a month must not end it.
    assert.deepStrictEqual((yield* spaceMap(key, {})).spaces, []);
    // Past its 30-day expiry it ends at once.
    yield* TestClock.adjust("1 day");
    assert.strictEqual(yield* reason(spaceMap(key, {})), "not_allowed");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a removal that commits while a key is being made leaves no key, even after rejoining",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea, zoya } = yield* team;
      const identity = yield* AvalonIdentity;
      const people = yield* People.AvalonPeople;
      const sql = yield* SqlClient.SqlClient;
      // Rhea removes Zoya just after Zoya's call is resolved to her, before its key is made.
      const removedMidway = {
        ...identity,
        resolve: (session: AuthenticatedSession) =>
          identity
            .resolve(session)
            .pipe(
              Effect.tap(() =>
                people
                  .removeAccess(rhea.app, { orgId, personId: zoya.personId })
                  .pipe(Effect.provideService(AvalonIdentity, identity), Effect.orDie),
              ),
            ),
      };
      assert.strictEqual(
        yield* reason(
          TasksKeys.issue(zoya.app, { orgId }).pipe(
            Effect.provideService(AvalonIdentity, removedMidway),
          ),
        ),
        "not_allowed",
      );
      const keyRows = sql`SELECT session_id FROM avalon_tasks_keys WHERE person_id = ${zoya.personId}`;
      assert.deepStrictEqual(yield* keyRows, []);
      // Brought back, she holds no key until she makes one.
      const invite = yield* people.createInvite(rhea.app, {
        orgId,
        displayName: "Zoya",
        personId: zoya.personId,
      });
      const back = yield* people.accept({ secret: invite.secret });
      const app = yield* (yield* SessionStore).verify(back.accessToken);
      assert.deepStrictEqual((yield* TasksKeys.list(app, { orgId })).keys, []);
      assert.deepStrictEqual(yield* keyRows, []);
    }).pipe(Effect.provide(layer)),
);

it.effect("a key ends at once when revoked, by its holder or the owner and nobody else", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya, arjun } = yield* team;
    const zoyas = yield* TasksKeys.issue(zoya.app, { orgId });
    const arjuns = yield* TasksKeys.issue(arjun.app, { orgId });
    const holder = yield* admitted(zoyas.secret);
    const revoke = (by: AuthenticatedSession, sessionId: AuthSessionId) =>
      TasksKeys.revoke(by, { orgId, sessionId });
    assert.strictEqual(yield* reason(revoke(arjun.app, zoyas.key.sessionId)), "not_found");
    assert.deepStrictEqual(yield* revoke(zoya.app, zoyas.key.sessionId), { revoked: true });
    assert.isTrue(Option.isNone(yield* TasksKeys.admit(zoyas.secret)));
    // A call admitted before the revoke reaches nothing after it.
    assert.strictEqual(yield* reason(spaceMap(holder, {})), "not_allowed");
    assert.deepStrictEqual((yield* TasksKeys.list(zoya.app, { orgId })).keys, []);
    assert.strictEqual(yield* reason(revoke(zoya.app, zoyas.key.sessionId)), "not_found");
    // The owner ends anyone's.
    assert.deepStrictEqual(yield* revoke(rhea.app, arjuns.key.sessionId), { revoked: true });
    assert.isTrue(Option.isNone(yield* TasksKeys.admit(arjuns.secret)));
    // Its T3 session is gone too, so nothing else could take it.
    const sessions = yield* SessionStore;
    assert.strictEqual(
      (yield* sessions
        .verify(arjuns.secret)
        .pipe(Effect.provideService(TasksKeyAudience, true), Effect.result))._tag,
      "Failure",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "making or removing a key moves people once it commits, and a refusal moves nothing",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea, zoya, arjun } = yield* team;
      const hub = yield* RefreshHub.AvalonRefreshHub;
      const heard = yield* Stream.toQueue(hub.changes(orgId), { capacity: "unbounded" });
      const start = (yield* Queue.take(heard)).people;
      const moved = Effect.gen(function* () {
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        return (yield* Queue.take(heard)).people;
      });
      const made = yield* TasksKeys.issue(zoya.app, { orgId });
      assert.strictEqual(yield* moved, start + 1);
      yield* TasksKeys.revoke(zoya.app, { orgId, sessionId: made.key.sessionId });
      assert.strictEqual(yield* moved, start + 2);
      // Past the three once refused, each key made moves people.
      for (let n = 0; n < 4; n++) yield* TasksKeys.issue(zoya.app, { orgId });
      assert.strictEqual(yield* moved, start + 6);
      // A refused issue moves nothing: a session that is no person here makes no key.
      const script = yield* (yield* EnvironmentAuth).issueSession({ subject: "script" });
      const unpaired = yield* (yield* SessionStore).verify(script.token);
      assert.strictEqual(yield* reason(TasksKeys.issue(unpaired, { orgId })), "not_allowed");
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      assert.strictEqual(yield* Queue.size(heard), 0);
      // A sign-out outside Avalon that ends her phone and its keys moves people once it commits.
      const sessions = yield* SessionStore;
      const signOut = sessions.revoke(zoya.app.sessionId);
      const rolledBack = yield* (yield* SqlClient.SqlClient)
        .withTransaction(signOut.pipe(Effect.andThen(Effect.fail("invented rollback"))))
        .pipe(Effect.flip);
      assert.strictEqual(rolledBack, "invented rollback");
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      assert.strictEqual(yield* Queue.size(heard), 0);
      assert.isTrue(yield* signOut);
      assert.strictEqual(yield* moved, start + 7);
      // Sharing & access signs out a key's own session, or every session but the owner's app.
      yield* sessions.revoke(arjun.app.sessionId);
      assert.strictEqual(yield* moved, start + 8);
      const rheas = yield* TasksKeys.issue(rhea.app, { orgId });
      yield* TasksKeys.issue(rhea.app, { orgId });
      assert.strictEqual(yield* moved, start + 10);
      const single = sessions.revoke(rheas.key.sessionId, rhea.app.sessionId);
      yield* (yield* SqlClient.SqlClient)
        .withTransaction(single.pipe(Effect.andThen(Effect.fail("invented rollback"))))
        .pipe(Effect.flip);
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      assert.strictEqual(yield* Queue.size(heard), 0);
      assert.isTrue(yield* single);
      assert.strictEqual(yield* moved, start + 11);
      // Her other key, and the script session that was refused a key above.
      assert.strictEqual(yield* sessions.revokeAllExcept(rhea.app.sessionId), 2);
      assert.strictEqual(yield* moved, start + 12);
      assert.deepStrictEqual((yield* TasksKeys.list(rhea.app, { orgId })).keys, []);
    }).pipe(Effect.scoped, Effect.provide(RefreshHub.layer.pipe(Layer.provideMerge(layer)))),
);

it.effect("Remove is offered exactly where revoke would take it", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya, arjun } = yield* team;
    const people = yield* People.AvalonPeople;
    const sessions = yield* SessionStore;
    const invite = yield* people.createInvite(rhea.app, { orgId, displayName: "Meera" });
    const joined = yield* people.accept({ secret: invite.secret });
    const meera = {
      personId: joined.person.personId,
      app: yield* sessions.verify(joined.accessToken),
    };
    for (const co of [zoya, meera])
      yield* people.setAccess(rhea.app, { orgId, personId: co.personId, access: "co_owner" });
    const rows = [
      ["her own key", zoya, zoya, true],
      ["the owner, a co-owner's", rhea, zoya, true],
      ["a co-owner, the owner's", zoya, rhea, true],
      ["a co-owner, another co-owner's", zoya, meera, true],
      ["a co-owner, a member's", zoya, arjun, true],
      ["a member, a co-owner's", arjun, zoya, false],
    ] as const;
    for (const [name, viewer, holder, expected] of rows) {
      const { key } = yield* TasksKeys.issue(holder.app, { orgId });
      const listed = yield* Effect.result(
        TasksKeys.list(viewer.app, { orgId, personId: holder.personId }),
      );
      // A member can't read another person's keys at all, so is offered nothing.
      const offered =
        listed._tag === "Success"
          ? listed.success.keys.find((one) => one.sessionId === key.sessionId)?.canRevoke
          : false;
      const revoked = yield* Effect.result(
        TasksKeys.revoke(viewer.app, { orgId, sessionId: key.sessionId }),
      );
      assert.deepStrictEqual(
        [name, offered, revoked._tag === "Success"],
        [name, expected, expected],
      );
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("removing a device ends only the keys made on that device, never on linked devices", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya } = yield* team;
    const people = yield* People.AvalonPeople;
    const sessions = yield* SessionStore;
    const sql = yield* SqlClient.SqlClient;
    const linkFrom = Effect.fn("test.linkFrom")(function* (from: AuthenticatedSession) {
      const link = yield* people.linkDevice(from, { orgId });
      const joined = yield* people.accept({ secret: link.secret });
      return yield* sessions.verify(joined.accessToken);
    });
    const keyOn = Effect.fn("test.keyOn")(function* (device: AuthenticatedSession) {
      return (yield* TasksKeys.issue(device, { orgId })).secret;
    });
    const works = (secret: string) => TasksKeys.admit(secret).pipe(Effect.map(Option.isSome));
    const remove = (by: AuthenticatedSession, device: AuthenticatedSession) =>
      people.revokeDevice(by, { orgId, personId: zoya.personId, sessionId: device.sessionId });

    const laptop = yield* linkFrom(zoya.app);
    const onPhone = yield* keyOn(zoya.app);
    const onLaptop = yield* keyOn(laptop);
    // A key made before keys recorded their maker.
    const unrecorded = yield* keyOn(laptop);
    const { sessionId: unrecordedId } = yield* admitted(unrecorded);
    yield* sql`UPDATE avalon_tasks_keys SET made_by_session_id = NULL WHERE session_id = ${unrecordedId}`;
    // Remove says which keys go with a device: only the live ones it made.
    const made = Effect.fn("test.made")(function* (by: AuthenticatedSession) {
      const { devices } = yield* people.listDevices(by, { orgId, personId: zoya.personId });
      return new Map(devices.map((one) => [one.sessionId, one.keysMade]));
    });
    assert.deepStrictEqual(
      yield* made(rhea.app),
      new Map([
        [zoya.app.sessionId, 1],
        [laptop.sessionId, 1],
      ]),
    );

    // A key with no recorded maker is no key: no device's removal could end it.
    assert.isFalse(yield* works(unrecorded));
    // The phone removes the laptop: the laptop's key ends, the phone's stays.
    yield* remove(zoya.app, laptop);
    assert.deepStrictEqual(yield* Effect.forEach([onPhone, onLaptop, unrecorded], works), [
      true,
      false,
      false,
    ]);
    assert.lengthOf((yield* TasksKeys.list(zoya.app, { orgId })).keys, 1);

    // A device that merely lapses ends none of its keys.
    const strap = yield* linkFrom(yield* linkFrom(zoya.app));
    const onStrap = yield* keyOn(strap);
    // The test clock starts at the epoch, so only a time before it has passed.
    yield* sql`UPDATE auth_sessions SET expires_at = '1969-12-31T00:00:00.000Z'
      WHERE session_id = ${strap.sessionId}`;
    assert.isTrue(yield* works(onStrap));

    // Nor does one signed out some other way, leaving its key working. (Three keys at most, so
    // the phone's goes first: the laptop already showed a device's own key ending.)
    yield* TasksKeys.revoke(zoya.app, { orgId, sessionId: (yield* admitted(onPhone)).sessionId });
    const watch = yield* linkFrom(zoya.app);
    const onWatch = yield* keyOn(watch);
    yield* sql`UPDATE auth_sessions SET revoked_at = '2026-01-01T00:00:00.000Z'
      WHERE session_id = ${watch.sessionId}`;
    assert.isTrue(yield* works(onWatch));

    // Removing her first phone signs out only that phone; keys made on other devices stay working.
    yield* remove(rhea.app, zoya.app);
    assert.deepStrictEqual(yield* Effect.forEach([onStrap, onWatch, unrecorded], works), [
      true,
      true,
      false,
    ]);
    // Removing the person ends every one of their keys in one transaction.
    yield* people.removeAccess(rhea.app, { orgId, personId: zoya.personId });
    assert.deepStrictEqual(yield* Effect.forEach([onStrap, onWatch, unrecorded], works), [
      false,
      false,
      false,
    ]);
    assert.deepStrictEqual(
      (yield* TasksKeys.list(rhea.app, { orgId, personId: zoya.personId })).keys,
      [],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "blocking a device's proof key ends the keys its earlier sessions made, and only that",
  () =>
    Effect.gen(function* () {
      const { orgId } = yield* team;
      const sessions = yield* SessionStore;
      const sql = yield* SqlClient.SqlClient;
      const works = (secret: string) => TasksKeys.admit(secret).pipe(Effect.map(Option.isSome));
      // Rhea's phone renews into a new session for the same proof key; the one before lapses.
      const renew = Effect.fn("test.renew")(function* () {
        const issued = yield* sessions.issue({
          subject: "browser",
          proofKeyThumbprint: "invented-phone",
        });
        yield* pairSession(issued.sessionId);
        const app = yield* sessions.verify(issued.token);
        return { app, key: (yield* TasksKeys.issue(app, { orgId })).secret };
      });
      // The test clock starts at the epoch: a second on, a session that ran out then has lapsed.
      yield* TestClock.adjust("1 second");
      const lapse = (app: AuthenticatedSession) =>
        sql`UPDATE auth_sessions SET expires_at = '1970-01-01T00:00:00.000Z'
        WHERE session_id = ${app.sessionId}`;
      const first = yield* renew();
      yield* lapse(first.app);
      const second = yield* renew();
      yield* lapse(second.app);
      // Signing out a lapsed session blocks no key, so it reaches no other session's keys.
      yield* sessions.revoke(first.app.sessionId);
      assert.deepStrictEqual(yield* Effect.forEach([first.key, second.key], works), [false, true]);
      // The managed policy or the host CLI signs out the active one, which blocks the phone's key.
      const current = yield* renew();
      yield* sessions.revoke(current.app.sessionId);
      assert.deepStrictEqual(yield* Effect.forEach([second.key, current.key], works), [
        false,
        false,
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect("a host CLI revoke tells open lists once it commits, and a rollback tells nobody", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "avalon-tasks-cli-" }),
    );
    const { orgId, zoya } = yield* Effect.gen(function* () {
      const made = yield* team;
      const sessions = yield* SessionStore;
      yield* TasksKeys.issue(made.zoya.app, { orgId: made.orgId });
      // Rhea's phone, holding a proof key, as `auth connect-device revoke` ends one.
      const phone = yield* sessions.issue({ subject: "browser", proofKeyThumbprint: "invented" });
      yield* pairSession(phone.sessionId);
      yield* TasksKeys.issue(yield* sessions.verify(phone.token), { orgId: made.orgId });
      return made;
    }).pipe(Effect.provide(layerAt(dir)));
    const told = <A, E>(revoke: Effect.Effect<A, E, SessionStore | SqlClient.SqlClient>) =>
      Effect.gen(function* () {
        const changes = cliCommits();
        yield* Effect.result(revoke).pipe(
          Effect.provide(
            CliAuth.layerRuntimeWith(changes.layer).pipe(
              Layer.provide(
                Layer.succeed(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
              ),
              Layer.provide(ServerConfig.layerTest(process.cwd(), dir)),
              Layer.provide(NodeCrypto.layer),
            ),
          ),
        );
        return changes.all();
      });
    const people = [{ orgId, topics: ["people"], records: false }];
    const signOut = Effect.flatMap(SessionStore, (sessions) => sessions.revoke(zoya.app.sessionId));
    const rolledBack = Effect.flatMap(SqlClient.SqlClient, (sql) =>
      sql.withTransaction(signOut.pipe(Effect.andThen(Effect.fail("invented rollback")))),
    );
    assert.deepStrictEqual(yield* told(rolledBack), []);
    assert.deepStrictEqual(yield* told(signOut), people);
    assert.deepStrictEqual(
      yield* told(
        Effect.flatMap(SessionStore, (sessions) => sessions.revokeByProofKey("invented")),
      ),
      people,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("names T3 Connect's tunnel as the address, and nothing while none serves this host", () =>
  Effect.gen(function* () {
    const { orgId, zoya } = yield* team;
    const state = {
      linked: true,
      cloudUserId: "invented-user",
      relayUrl: "wss://relay.example.test",
      relayIssuer: null,
      publishAgentActivity: false,
    };
    const cases = [
      [
        { ...state, tunnelHostname: "ambermill.tunnel.example.test" },
        "https://ambermill.tunnel.example.test",
      ],
      // A relay with no tunnel yet, a revoked link, an unlinked host, and a loopback name.
      [state, undefined],
      [{ ...state, linkRevoked: true, tunnelHostname: "ambermill.tunnel.example.test" }, undefined],
      [{ ...state, linked: false, tunnelHostname: "ambermill.tunnel.example.test" }, undefined],
      [{ ...state, tunnelHostname: "localhost" }, undefined],
    ] as const;
    for (const [linkState, origin] of cases) {
      const cloud = Layer.mock(CloudLink)({ linkState: () => Effect.succeed(linkState) });
      const made = yield* TasksKeys.issue(zoya.app, { orgId }).pipe(Effect.provide(cloud));
      assert.strictEqual(made.origin, origin);
      assert.strictEqual(
        (yield* TasksKeys.list(zoya.app, { orgId }).pipe(Effect.provide(cloud))).origin,
        origin,
      );
      yield* TasksKeys.revoke(zoya.app, { orgId, sessionId: made.key.sessionId });
    }
    // A host without T3 Connect at all says nothing either.
    assert.notProperty(yield* TasksKeys.issue(zoya.app, { orgId }), "origin");
  }).pipe(Effect.provide(layer)),
);

class AuthRoutes extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

const request = (token: string, path = "/api/auth/session") =>
  HttpServerRequest.fromWeb(
    new Request(`http://127.0.0.1${path}`, { headers: { authorization: `Bearer ${token}` } }),
  );
const refused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.result,
    Effect.map((result) => result._tag),
  );
/** The status T3's own auth routes give a bearer POST, as a client would see it. */
/** A POST to Avalon's GitHub webhook with a bearer token and no GitHub signature. */
const postHook = Effect.fn("test.postHook")(function* (token: string) {
  const http = yield* HttpRouter.toHttpEffect(
    AvalonGitHubHookHttp.layer.pipe(Layer.provide(NodeCrypto.layer)),
  );
  const sent = yield* Deferred.make<HttpServerResponse.HttpServerResponse>();
  yield* HttpEffect.toHandled(http, (_request, response) => Deferred.succeed(sent, response)).pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request(`http://127.0.0.1${AVALON_GITHUB_HOOK_ROUTE}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "x-github-event": "issues" },
          body: "{}",
        }),
      ),
    ),
    Effect.provideService(AvalonServer, {
      taskCardUpdater: Layer.empty,
      services: Option.none(),
      subscribeForViewer: Option.none(),
    }),
    Effect.exit,
  );
  return (yield* Deferred.await(sent)).status;
});

const post = Effect.fn("test.post")(function* (path: string, token: string) {
  const routes = HttpApiBuilder.layer(AuthRoutes).pipe(
    Layer.provide(AuthHttp.layer),
    Layer.provide(AuthHttp.layerAuthenticatedAuth),
    Layer.provide(Layer.succeedContext(yield* Effect.context<EnvironmentAuth | SessionStore>())),
    Layer.provide(HttpPlatform.layer.pipe(Layer.provideMerge(Etag.layerWeak))),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const http = yield* HttpRouter.toHttpEffect(routes);
  const sent = yield* Deferred.make<HttpServerResponse.HttpServerResponse>();
  yield* HttpEffect.toHandled(http, (_request, response) => Deferred.succeed(sent, response)).pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: "{}",
        }),
      ),
    ),
    // Bearer requests read no DPoP state: a store that holds nothing.
    Effect.provide(Layer.mergeAll(NodeCrypto.layer, Layer.mock(ServerSecretStore)({}))),
    Effect.exit,
  );
  return (yield* Deferred.await(sent)).status;
});

it.effect("a key is no credential anywhere but its endpoint: every route and credential read", () =>
  Effect.gen(function* () {
    const { orgId, zoya } = yield* team;
    const auth = yield* EnvironmentAuth;
    const sessions = yield* SessionStore;
    const { key, secret } = yield* TasksKeys.issue(zoya.app, { orgId });
    // A script's bearer session passes every read below, so each refusal is the key's.
    const script = (yield* auth.issueSession({ subject: "script" })).token;
    for (const token of [secret, script]) {
      const expected = token === secret ? "Failure" : "Success";
      assert.strictEqual(yield* refused(auth.authenticateHttpRequest(request(token))), expected);
      for (const use of ["rpc", "media"] as const)
        assert.strictEqual(
          yield* refused(auth.authenticateWebSocketUpgrade(request(token, "/ws"), use)),
          expected,
        );
      assert.strictEqual(
        (yield* auth.getSessionState(request(token))).authenticated,
        token === script,
      );
    }
    // T3's own MCP clients, a ticket minted for the key's session, and signed file URLs.
    assert.strictEqual(yield* refused(auth.authenticateMcpClient(request(secret))), "Failure");
    // OAuth's public revoke route ends only an MCP client's own token; a key is none.
    assert.isFalse(yield* auth.revokeMcpClientToken(secret));
    const ticket = yield* sessions.issueWebSocketToken(key.sessionId);
    assert.strictEqual(
      yield* refused(
        auth.authenticateWebSocketUpgrade(
          HttpServerRequest.fromWeb(new Request(`http://127.0.0.1/ws?wsTicket=${ticket.token}`)),
          "rpc",
        ),
      ),
      "Failure",
    );
    assert.isTrue(Option.isNone(yield* sessions.getActive(key.sessionId)));

    // The route table: each route authenticates with the one middleware a key fails (below), or
    // is public. A public route reads a session only through the reads refused above (the
    // session state, OAuth approval) or takes its own credential: a pairing code, an OAuth code,
    // a relay signature, a webhook token. A new public route fails here until someone decides.
    const open: Array<string> = [];
    HttpApi.reflect(EnvironmentHttpApi, {
      onGroup: () => {},
      onEndpoint: ({ group, endpoint, middleware }) => {
        if (![...middleware].some((one) => one.key === EnvironmentAuthenticatedAuth.key))
          open.push(`${group.identifier} ${endpoint.method} ${endpoint.path}`);
      },
    });
    assert.deepStrictEqual(open.toSorted(), [
      "auth GET /api/auth/session",
      "auth POST /api/auth/browser-session",
      "auth POST /oauth/token",
      "connect POST /api/t3-connect/health",
      "connect POST /api/t3-connect/mint-credential",
      "mcpOAuth GET /.well-known/oauth-authorization-server",
      "mcpOAuth GET /.well-known/oauth-protected-resource",
      "mcpOAuth GET /.well-known/oauth-protected-resource/mcp",
      "mcpOAuth GET /oauth/mcp/authorize",
      "mcpOAuth POST /oauth/mcp/approval",
      "mcpOAuth POST /oauth/mcp/decision",
      "mcpOAuth POST /oauth/mcp/register",
      "mcpOAuth POST /oauth/mcp/revoke",
      "mcpOAuth POST /oauth/mcp/token",
      "metadata GET /.well-known/t3/environment",
      // Authenticates only through authenticateMcpClient, which refuses a key (above).
      "peerLink POST /api/peer-link/client-pairing",
      // OpenRouter's sign-in return: it carries the one-time state and code it was issued.
      "voice GET /api/voice/cloud/openrouter/callback",
      "webhooks GET /api/hooks/:hookId/:token",
      "webhooks PATCH /api/hooks/:hookId/:token",
      "webhooks POST /api/hooks/:hookId/:token",
      "webhooks PUT /api/hooks/:hookId/:token",
    ]);
    for (const path of ["/api/auth/websocket-ticket", "/api/auth/websocket-ticket/media"]) {
      assert.strictEqual(yield* post(path, secret), 401);
      assert.strictEqual(yield* post(path, script), 200);
    }
    // Avalon's routes outside this table: the GitHub App's webhook is public because GitHub calls
    // it; its own credential is GitHub's signature over the body, so no key or session opens it.
    for (const token of [secret, script]) assert.strictEqual(yield* postHook(token), 401);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("a key stays no credential when the same database restarts with Avalon off", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "avalon-tasks-off-" }),
    );
    const { secret } = yield* Effect.gen(function* () {
      const { orgId, zoya } = yield* team;
      return yield* TasksKeys.issue(zoya.app, { orgId });
    }).pipe(Effect.provide(layerAt(dir)));
    yield* Effect.gen(function* () {
      const auth = yield* EnvironmentAuth;
      // A script's bearer session passes each read, so each refusal is the key's.
      const script = (yield* auth.issueSession({ subject: "script" })).token;
      for (const token of [secret, script]) {
        const works = token === script;
        assert.strictEqual((yield* auth.getSessionState(request(token))).authenticated, works);
        assert.strictEqual(yield* post("/api/auth/websocket-ticket", token), works ? 200 : 401);
        assert.strictEqual(
          yield* refused(auth.authenticateWebSocketUpgrade(request(token, "/ws"), "rpc")),
          works ? "Success" : "Failure",
        );
      }
    }).pipe(Effect.provide(layerAuthTest(dir, "off")));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** What the MCP gateway's relay answers a bearer, before any upstream is looked up. */
const gatewayStatus = Effect.fn("test.gatewayStatus")(function* (token: string) {
  const registry = McpSessionRegistry.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeCrypto.layer,
        Layer.mock(ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-gateway")),
        }),
        Layer.mock(HttpServer.HttpServer)({ address: {} as never }),
      ),
    ),
  );
  const http = yield* HttpRouter.toHttpEffect(
    McpGatewayHttp.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          registry,
          Layer.mock(ServerSettingsService)({ streamChanges: Stream.never }),
          Layer.mock(McpGateway.McpGateway)({ policyChanged: () => Effect.void }),
          Layer.mock(McpClientOAuth.McpClientOAuth)({}),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({}),
          Layer.mock(McpSignInNotices.McpSignInNotices)({}),
        ),
      ),
    ),
  );
  const sent = yield* Deferred.make<HttpServerResponse.HttpServerResponse>();
  yield* HttpEffect.toHandled(http, (_request, response) => Deferred.succeed(sent, response)).pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request(`http://127.0.0.1${McpGateway.MCP_GATEWAY_PATH_PREFIX}notes`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
      ),
    ),
    Effect.exit,
  );
  return (yield* Deferred.await(sent)).status;
});

it.effect("a key or a person's session reaches no outside MCP server through /mcp/up", () =>
  Effect.gen(function* () {
    const { orgId, zoya } = yield* team;
    const { secret } = yield* TasksKeys.issue(zoya.app, { orgId });
    const script = (yield* (yield* EnvironmentAuth).issueSession({ subject: "script" })).token;
    // Only a provider session's own MCP credential opens a relay; a key or session is none.
    for (const token of [secret, script]) assert.strictEqual(yield* gatewayStatus(token), 401);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

/**
 * Routes the running server adds outside `EnvironmentHttpApi`, which the route table above can't
 * see, each with the credential that keeps a key and a chat session out. They are read from the
 * server's own router as it starts (`avalon/http/routeTable.ts`), however a layer added them, so a new
 * one fails here until someone decides what guards it.
 */
const RAW_ROUTES: Record<string, string> = Object.fromEntries(
  (
    [
      [["POST /api/observability/v1/traces"], "a session with orchestration:operate"],
      [["GET /.well-known/t3/desktop-readiness"], "the desktop launch's own readiness secret"],
      [["GET /api/assets/*"], "a signed asset URL, checked against its reader"],
      [["POST /api/attachments/upload/*"], "a signed upload URL for its owner"],
      [
        [
          "POST /api/guest/redeem",
          "GET /api/guest/session",
          "POST /api/guest/messages",
          "GET /api/guest/stream",
          "GET /api/guest/render",
          "GET /api/guest/item",
          "GET /api/guest/history",
          "GET /api/guest/command-output",
          "GET /api/guest/attachment",
          "GET /api/guest/media",
        ],
        "a guest share's token; guest sharing is locked off on an Avalon host",
      ],
      [["GET /api/avalon/visual-lib/*", "GET /api/assets/avalon-fonts/*"], "public files, no data"],
      [["GET /api/avalon/invites/app"], "public: names the app's link scheme, nothing else"],
      [["POST /api/avalon/invites/look"], "an open invite's digest: names the company and inviter"],
      [
        ["POST /avalon/invites/accept", "POST /kin/invites/accept", "POST /api/kin/invites/accept"],
        "an invite's one-time secret; the browser one also checks the origin",
      ],
      [
        ["POST /api/avalon/recovery/redeem", "POST /api/kin/recovery/redeem"],
        "a recovery code, by hash only, under a host-wide failure lock; answers a one-time credential",
      ],
      [["GET /api/avalon/export/*"], "a signed link, its session still live and still the owner's"],
      [
        ["GET /api/avalon/files/*"],
        "the person's own session with the chat grant, each file decided by Files' rule for them",
      ],
      [
        ["GET /api/avalon/outside-media/*"],
        "a signed URL bound to a live Avalon chat session (and message sight for message claims), which refuses a key",
      ],
      [
        ["GET /api/avalon/github-app/new", "GET /api/avalon/github-app/created"],
        "the GitHub App setup's one-time state",
      ],
      [["* /avalon/github/hook", "* /kin/github/hook"], "GitHub's signature over the body"],
      [["* /kin/*", "* /api/kin/*"], "only a redirect to the same path under /avalon"],
      [
        [
          "GET /api/links/thread/stream",
          "GET /api/links/thread/history",
          "GET /api/links/thread/item",
        ],
        "a peer link's own bearer; linked environments are locked off on an Avalon host",
      ],
      [["* /api/device-hub/*"], "a media session with orchestration scopes"],
      [
        ["GET /api/preview-stream/*", "POST /api/preview-stream/upload"],
        "a media session with orchestration:read",
      ],
      [["GET /api/preview/tunnel"], "a media session"],
      [["GET /ws"], "a WebSocket upgrade for RPC, which refuses a key"],
      [["GET /ws/voice"], "a WebSocket upgrade for media, which refuses a key"],
      [
        ["GET /api/voice/synthesis/audio"],
        "a one-time stream token minted by an orchestration:operate route",
      ],
      [["* /mcp/up/*"], "a provider session's MCP credential; Avalon's company turns are refused"],
      [
        ["GET /mcp", "PUT /mcp", "PATCH /mcp", "OPTIONS /mcp", "DELETE /mcp", "POST /mcp"],
        "an MCP client's or provider session's bearer, which refuses a key",
      ],
      [
        [
          "GET /avalon/mcp",
          "PUT /avalon/mcp",
          "PATCH /avalon/mcp",
          "OPTIONS /avalon/mcp",
          "DELETE /avalon/mcp",
          "POST /avalon/mcp",
        ],
        "an Avalon agent session's bearer",
      ],
      [
        [
          "GET /avalon/you/mcp",
          "PUT /avalon/you/mcp",
          "PATCH /avalon/you/mcp",
          "OPTIONS /avalon/you/mcp",
          "DELETE /avalon/you/mcp",
          "POST /avalon/you/mcp",
        ],
        "a person's tasks key, for their own coding agent",
      ],
      [["GET *", "GET /kin", "GET /kin/invite"], "the web app's static files, no data"],
    ] as const
  ).flatMap(([routes, credential]) => routes.map((route) => [route, credential])),
);

/** Starts the real server on a throwaway home and reads the route table it logs as it starts. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() =>
        resolve(typeof address === "object" && address !== null ? address.port : 0),
      );
    });
  });

const stopAndRemoveHome = async (
  child: Pick<NodeChildProcess.ChildProcess, "kill" | "exitCode" | "signalCode" | "once">,
  exited: Promise<void>,
  home: string,
) => {
  child.kill();
  await exited;
  NodeFS.rmSync(home, { recursive: true, force: true });
};

const childExited = (
  child: Pick<NodeChildProcess.ChildProcess, "exitCode" | "signalCode" | "once">,
) =>
  new Promise<void>((resolveExit) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolveExit();
    child.once("exit", () => resolveExit());
    child.once("error", () => resolveExit());
  });

const startedServerRoutes = (port: number) =>
  new Promise<ReadonlyArray<string>>((resolve, reject) => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-route-table-"));
    const env: Record<string, string | undefined> = {
      ...process.env,
      AVALON_ENABLED: "true",
      T3CODE_TELEMETRY_ENABLED: "false",
    };
    for (const name of ["T3CODE_HOME", "VITE_HTTP_URL", "VITE_WS_URL"]) delete env[name];
    const child = NodeChildProcess.spawn(
      process.execPath,
      ["src/bin.ts", "serve", "--base-dir", home, "--port", String(port), "--host", "127.0.0.1"],
      {
        cwd: NodePath.join(import.meta.dirname, "../../.."),
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const exited = childExited(child);
    let output = "";
    let done = false;
    // Whatever ends the test, the server and its home go with it.
    onTestFinished(() => stopAndRemoveHome(child, exited, home));
    const finish = (result: () => void) => {
      if (done) return;
      done = true;
      child.kill();
      result();
    };
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      // Only whole lines: the table can arrive over several chunks.
      const line = output
        .split("\n")
        .slice(0, -1)
        .find((one) => one.includes(`${ROUTE_TABLE_LOG} [`));
      if (line === undefined) return;
      const table = line.slice(line.indexOf(ROUTE_TABLE_LOG) + ROUTE_TABLE_LOG.length);
      const routes = JSON.parse(table.slice(0, table.lastIndexOf("]") + 1)) as Array<string>;
      finish(() => resolve(routes));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) =>
      finish(() => reject(new Error(`server exited (${code}):\n${output.slice(-2000)}`))),
    );
  });

it("every route the running server adds outside its HTTP API is one reviewed for keys and chat sessions", async () => {
  const api = new Set<string>();
  HttpApi.reflect(EnvironmentHttpApi, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => void api.add(`${endpoint.method} ${endpoint.path}`),
  });
  const routes = await startedServerRoutes(await freePort());
  // The API's own routes are all there, and are held to the table above instead.
  for (const route of api) assert.include(routes, route);
  assert.deepStrictEqual(
    routes.filter((route) => !api.has(route)).toSorted(),
    Object.keys(RAW_ROUTES).toSorted(),
  );
});

it("teardown waits for the child process to exit before removing its temp home", async () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "neon-sb-teardown-"));
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      "-e",
      `const fs = require("node:fs");
       process.on("SIGTERM", () => {
         setTimeout(() => {
           fs.writeFileSync(${JSON.stringify(NodePath.join(home, "late.txt"))}, "x");
           process.exit(0);
         }, 80);
       });
       process.stdout.write("ready\\n");
       setInterval(() => {}, 1000);`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const exited = childExited(child);
  onTestFinished(async () => {
    child.kill("SIGKILL");
    await exited;
    NodeFS.rmSync(home, { recursive: true, force: true });
  });
  await new Promise<void>((resolveReady) => {
    child.stdout.once("data", () => resolveReady());
  });
  await stopAndRemoveHome(child, exited, home);
  assert.isNotNull(child.exitCode ?? child.signalCode);
  assert.isFalse(NodeFS.existsSync(home));
});
