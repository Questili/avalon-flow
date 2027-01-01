import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AVALON_INVITE_ACCEPT_ROUTE,
  AVALON_INVITE_APP_ROUTE,
  AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
  AVALON_INVITE_LOOK_ROUTE,
  AvalonInviteAcceptResult,
} from "@t3tools/contracts/avalonPeople";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import { avalonInviteLookOf } from "@t3tools/shared/avalonInviteLook";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Etag from "effect/http/Etag";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";

import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../../auth/http.ts";
import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { layerAvalonAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import { setProfile } from "../work/companyProfile.ts";
import * as AvalonPeopleHttp from "./http.ts";
import * as People from "./AvalonPeople.ts";
import { makeJoinAnswers } from "./joinAnswers.ts";

const identities = AvalonIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(AvalonIdentityConfig, {
      orgName: "Avalon",
      ownerHandle: "owner",
      ownerDisplayName: "Owner",
    }),
  ),
  Layer.provideMerge(Repository.layer),
);
const layer = People.layer.pipe(
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(identities),
  Layer.provideMerge(layerAvalonAuthTest("avalon-people-http-")),
);
const ownerSession = {
  sessionId: AuthSessionId.make("owner"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};

it.effect("guards cookie invites and identifies the device that redeems a bearer invite", () =>
  Effect.gen(function* () {
    const people = yield* People.AvalonPeople;
    const identity = yield* AvalonIdentity;
    yield* pairSession(ownerSession.sessionId);
    const invite = () =>
      people
        .createInvite(ownerSession, {
          orgId: identity.owner.orgId,
          displayName: "Fixture Teammate",
        })
        .pipe(Effect.map((created) => JSON.stringify({ secret: created.secret })));
    const context = yield* Effect.context<
      | SqlClient.SqlClient
      | AvalonIdentity
      | SessionStore
      | Repository.AvalonChatRepository
      | Hub.AvalonChatHub
    >();
    // Route handlers read their services per request, from the context the server passes in.
    const routeContext = yield* Layer.build(
      Layer.mergeAll(
        Layer.succeed(AvalonServer)({
          taskCardUpdater: Layer.empty,
          services: Option.some(context as unknown as Context.Context<Services>),
          subscribeForViewer: Option.none(),
        }),
        Layer.succeedContext(context),
      ),
    );
    const auth = yield* EnvironmentAuth;
    const { handler, dispose } = HttpRouter.toWebHandler(
      AvalonPeopleHttp.layer.pipe(
        Layer.provide(Layer.succeed(EnvironmentAuth, auth)),
        Layer.provide(HttpServer.layerServices),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const accept = (body: string, headers: Record<string, string>) =>
      Effect.promise(() =>
        handler(
          new Request(`http://avalon.example${AVALON_INVITE_BROWSER_ACCEPT_ROUTE}`, {
            method: "POST",
            headers: { host: "avalon.example", ...headers },
            body,
          }),
          routeContext,
        ),
      );
    const json = { "content-type": "application/json" };

    const { orgId, personId } = identity.owner;
    const page = Effect.gen(function* () {
      const app = yield* Effect.promise(() =>
        handler(new Request(`http://avalon.example${AVALON_INVITE_APP_ROUTE}`), routeContext),
      );
      assert.equal(app.status, 200);
      return yield* Effect.promise(() => app.json());
    });
    // The owner's own browser, as signed in: its session says whose invite it is.
    const browser = yield* (yield* SessionStore).issue({
      subject: ownerSession.subject,
      method: ownerSession.method,
      scopes: ownerSession.scopes,
    });
    yield* pairSession(browser.sessionId);
    const signedIn = { ...ownerSession, sessionId: browser.sessionId };
    const makeInvite = people.createInvite(signedIn, { orgId, displayName: "New teammate" });
    const before = yield* makeInvite;
    const firstPage = yield* page;
    yield* setProfile(
      orgId,
      { _tag: "person", personId },
      { tradeName: "Mill", legalName: "Mill Ltd", address: "Private address" },
      0,
    );
    const after = yield* makeInvite;
    assert.deepEqual([before.companyName, after.companyName], ["Avalon", "Mill"]);
    assert.deepEqual(firstPage, { appScheme: "kin", companyName: "Avalon" });
    assert.deepEqual(yield* page, { appScheme: "kin", companyName: "Mill" });

    // Whoever holds an invite may see whose it is, and only that. Looking takes nothing.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor' WHERE person_id = ${personId}`;
    const look = (secret: string, change: (digest: string) => string = (digest) => digest) => {
      const asked = avalonInviteLookOf(`http://localhost/avalon/invite#${secret}`)!.look;
      return Effect.promise(() =>
        handler(
          new Request(`http://avalon.example${AVALON_INVITE_LOOK_ROUTE}`, {
            method: "POST",
            headers: json,
            body: JSON.stringify({ ...asked, digest: change(asked.digest) }),
          }),
          routeContext,
        ),
      );
    };
    for (const _look of ["first", "again"]) {
      const seen = yield* look(after.secret);
      assert.deepEqual(yield* Effect.promise(() => seen.json()), {
        companyName: "Mill",
        inviterName: "Rhea Kapoor",
      });
    }
    yield* people.accept({ secret: before.secret, label: "Browser" });
    for (const refused of [
      yield* look(before.secret),
      yield* look(after.secret, (digest) =>
        digest.replace(/^./, (one) => (one === "a" ? "b" : "a")),
      ),
    ]) {
      assert.equal(refused.status, 400);
      assert.equal(yield* Effect.promise(() => refused.text()), "");
    }

    // A fault of ours says nothing about the link, which the apps would drop as used.
    yield* sql`ALTER TABLE avalon_people_invites RENAME TO avalon_people_invites_away`;
    const broken = yield* look(after.secret);
    yield* sql`ALTER TABLE avalon_people_invites_away RENAME TO avalon_people_invites`;
    assert.equal(broken.status, 500);
    assert.equal(yield* Effect.promise(() => broken.text()), "");

    const forged = yield* invite();
    const crossSite = yield* accept(forged, { ...json, origin: "https://elsewhere.example" });
    assert.equal(crossSite.status, 403);
    assert.isNull(crossSite.headers.get("set-cookie"));
    const form = yield* accept(forged, {
      "content-type": "text/plain",
      origin: "http://avalon.example",
    });
    assert.equal(form.status, 415);
    assert.isNull(form.headers.get("set-cookie"));

    // Neither consumed it, and plain HTTP (development, a tailnet address) keeps working.
    const plain = yield* accept(forged, { ...json, origin: "http://avalon.example" });
    assert.equal(plain.status, 204);
    assert.match(plain.headers.get("set-cookie") ?? "", /HttpOnly/);
    assert.notMatch(plain.headers.get("set-cookie") ?? "", /Secure/);

    const tls = yield* accept(yield* invite(), {
      ...json,
      origin: "https://avalon.example",
      "x-forwarded-proto": "https",
    });
    assert.equal(tls.status, 204);
    assert.match(tls.headers.get("set-cookie") ?? "", /Secure/);

    // The answer to a join can be lost after the link is taken. The device that asked gets the same
    // sign-in again; nobody else with the link does, nor anyone once a device has used it.
    const sameSite = { ...json, origin: "http://avalon.example" };
    const sessions = yield* SessionStore;
    const joinWith = (secret: string, attempt?: string) =>
      accept(JSON.stringify({ secret, ...(attempt === undefined ? {} : { attempt }) }), sameSite);
    const cookieOf = (response: Response) =>
      (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    const mine = "a".repeat(64);
    const lostLink = (yield* makeInvite).secret;
    const counted = sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_session_bindings`;
    const [beforeJoin] = yield* counted;
    const [lost, pressedTwice] = yield* Effect.all(
      [joinWith(lostLink, mine), joinWith(lostLink, mine)],
      { concurrency: 2 },
    );
    assert.deepEqual([lost.status, pressedTwice.status], [204, 204]);
    assert.equal(cookieOf(pressedTwice), cookieOf(lost));
    for (const other of [undefined, "b".repeat(64)]) {
      const refused = yield* joinWith(lostLink, other);
      assert.equal(refused.status, 400);
      assert.isNull(refused.headers.get("set-cookie"));
    }
    const again = yield* joinWith(lostLink, mine);
    assert.equal(again.status, 204);
    assert.equal(cookieOf(again), cookieOf(lost));
    const [afterJoin] = yield* counted;
    assert.equal(afterJoin!.n, beforeJoin!.n + 1);
    const joined = yield* sessions.verify(cookieOf(lost).slice(cookieOf(lost).indexOf("=") + 1));
    yield* sessions.markConnected(joined.sessionId);
    assert.equal((yield* joinWith(lostLink, mine)).status, 400);

    // Nor does it bring back a sign-in the owner has ended, or outlast a few minutes.
    const ended = (yield* makeInvite).secret;
    const endedCookie = cookieOf(yield* joinWith(ended, mine));
    const endedSession = yield* sessions.verify(endedCookie.slice(endedCookie.indexOf("=") + 1));
    yield* sessions.revoke(endedSession.sessionId);
    assert.equal((yield* joinWith(ended, mine)).status, 400);
    const late = (yield* makeInvite).secret;
    assert.equal((yield* joinWith(late, mine)).status, 204);
    yield* TestClock.adjust("11 minutes");
    assert.equal((yield* joinWith(late, mine)).status, 400);

    for (const [userAgent, deviceType, route] of [
      [
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0",
        "desktop",
        AVALON_INVITE_ACCEPT_ROUTE,
      ],
      ["okhttp/4.12.0", "mobile", AVALON_INVITE_ACCEPT_ROUTE],
      // A phone app from before the rename.
      ["okhttp/4.12.0", "mobile", "/kin/invites/accept"],
    ] as const) {
      const body = yield* invite();
      const result = yield* Effect.promise(() =>
        handler(
          new Request(`https://avalon.example${route}`, {
            method: "POST",
            headers: { ...json, "user-agent": userAgent },
            body,
          }),
          routeContext,
        ),
      );
      assert.equal(result.status, 200);
      const session = yield* Effect.promise(() => result.json()).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(AvalonInviteAcceptResult)),
      );
      const devices = yield* people.listDevices(ownerSession, {
        orgId: session.orgId,
        personId: session.person.personId,
      });
      assert.equal(
        devices.devices.find((device) => device.sessionId === session.sessionId)?.deviceType,
        deviceType,
      );
    }
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "refuses browser invite acceptance with 409 for active owner cookies and unconfirmed teammate cookies without spending the invite",
  () =>
    Effect.gen(function* () {
      const people = yield* People.AvalonPeople;
      const identity = yield* AvalonIdentity;
      const sessions = yield* SessionStore;
      const auth = yield* EnvironmentAuth;
      yield* pairSession(ownerSession.sessionId);

      const ownerBrowser = yield* sessions.issue({
        subject: "owner-browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });

      const teammateInvite = yield* people.createInvite(ownerSession, {
        orgId: identity.owner.orgId,
        displayName: "Active Teammate",
      });
      const activeTeammate = yield* people.accept({
        secret: teammateInvite.secret,
        label: "Browser",
      });

      const revokedInvite = yield* people.createInvite(ownerSession, {
        orgId: identity.owner.orgId,
        displayName: "Revoked Teammate",
      });
      const revokedTeammate = yield* people.accept({
        secret: revokedInvite.secret,
        label: "Old Browser",
      });
      yield* sessions.revoke(revokedTeammate.sessionId);

      const context = yield* Effect.context<
        | SqlClient.SqlClient
        | AvalonIdentity
        | SessionStore
        | Repository.AvalonChatRepository
        | Hub.AvalonChatHub
      >();
      const routeContext = yield* Layer.build(
        Layer.mergeAll(
          Layer.succeed(AvalonServer)({
            taskCardUpdater: Layer.empty,
            services: Option.some(context as unknown as Context.Context<Services>),
            subscribeForViewer: Option.none(),
          }),
          Layer.succeedContext(context),
        ),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(
        AvalonPeopleHttp.layer.pipe(
          Layer.provide(Layer.succeed(EnvironmentAuth, auth)),
          Layer.provide(HttpServer.layerServices),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      const accept = (body: Record<string, unknown>, cookie?: string) =>
        Effect.promise(() =>
          handler(
            new Request(`http://avalon.example${AVALON_INVITE_BROWSER_ACCEPT_ROUTE}`, {
              method: "POST",
              headers: {
                host: "avalon.example",
                origin: "http://avalon.example",
                "content-type": "application/json",
                ...(cookie ? { cookie: `${sessions.cookieName}=${cookie}` } : {}),
              },
              body: JSON.stringify(body),
            }),
            routeContext,
          ),
        );

      const targetInvite = yield* people.createInvite(ownerSession, {
        orgId: identity.owner.orgId,
        displayName: "Incoming Teammate",
      });

      // Active owner cookie always receives 409, even with replace: true, and never spends the invite.
      const ownerWithoutReplace = yield* accept(
        { secret: targetInvite.secret },
        ownerBrowser.token,
      );
      assert.equal(ownerWithoutReplace.status, 409);
      assert.isNull(ownerWithoutReplace.headers.get("set-cookie"));
      assert.equal(ownerWithoutReplace.headers.get("cache-control"), "no-store");

      const ownerWithReplace = yield* accept(
        { secret: targetInvite.secret, replace: true },
        ownerBrowser.token,
      );
      assert.equal(ownerWithReplace.status, 409);
      assert.isNull(ownerWithReplace.headers.get("set-cookie"));

      // Active teammate cookie receives 409 without replace: true and leaves the invite unspent.
      const teammateWithoutReplace = yield* accept(
        { secret: targetInvite.secret },
        activeTeammate.accessToken,
      );
      assert.equal(teammateWithoutReplace.status, 409);
      assert.isNull(teammateWithoutReplace.headers.get("set-cookie"));

      // Only a browser signed in as a teammate hears whom the link would switch it to, and what
      // made in it ends with the switch.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people_invites (invite_id, org_id, display_name, handle,
          secret_hash, created_at, expires_at, made_by_session_id)
        VALUES ('sent-here', ${identity.owner.orgId}, 'Sent', 'sent', 'x', 0, 9e15,
          ${activeTeammate.sessionId})`;
      const switching = (cookie?: string) =>
        Effect.promise(async () => {
          const seen = await handler(
            new Request(`http://avalon.example${AVALON_INVITE_LOOK_ROUTE}`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...(cookie ? { cookie: `${sessions.cookieName}=${cookie}` } : {}),
              },
              body: JSON.stringify(
                avalonInviteLookOf(`http://localhost/avalon/invite#${targetInvite.secret}`)!.look,
              ),
            }),
            routeContext,
          );
          return ((await seen.json()) as { switching?: unknown }).switching;
        });
      assert.isUndefined(yield* switching());
      assert.isUndefined(yield* switching(ownerBrowser.token));
      assert.isUndefined(yield* switching(revokedTeammate.accessToken));
      assert.deepEqual(yield* switching(activeTeammate.accessToken), {
        from: "Active Teammate",
        to: "Incoming Teammate",
        same: false,
        keysMade: 0,
        invitesMade: 1,
      });

      // Active teammate cookie succeeds once replace: true is confirmed.
      const teammateWithReplace = yield* accept(
        { secret: targetInvite.secret, replace: true },
        activeTeammate.accessToken,
      );
      assert.equal(teammateWithReplace.status, 204);
      assert.match(teammateWithReplace.headers.get("set-cookie") ?? "", /HttpOnly/);
      // Nothing holds the previous person's session any more, so it ends.
      assert.isTrue(
        Option.isNone(yield* sessions.verify(activeTeammate.accessToken).pipe(Effect.option)),
      );

      // A switch asked again, its answer lost, gives the same sign-in and never ends it: the browser
      // may already hold the new cookie, or still the old one.
      const tokenOf = (response: Response) =>
        (response.headers.get("set-cookie") ?? "").split(";")[0]!.split("=")[1]!;
      const before = tokenOf(teammateWithReplace);
      const nextInvite = yield* people.createInvite(ownerSession, {
        orgId: identity.owner.orgId,
        displayName: "Next Teammate",
      });
      const switchAgain = { secret: nextInvite.secret, replace: true, attempt: "a".repeat(64) };
      const switched = tokenOf(yield* accept(switchAgain, before));
      assert.isTrue(Option.isNone(yield* sessions.verify(before).pipe(Effect.option)));
      for (const cookie of [switched, before]) {
        const repeated = yield* accept(switchAgain, cookie);
        assert.equal(repeated.status, 204);
        assert.equal(tokenOf(repeated), switched);
        assert.isTrue(Option.isSome(yield* sessions.verify(switched).pipe(Effect.option)));
      }

      // A revoked/expired cookie resolves to unauthenticated and can redeem a fresh invite without replace: true.
      const freshInvite = yield* people.createInvite(ownerSession, {
        orgId: identity.owner.orgId,
        displayName: "Returning Teammate",
      });
      const returning = yield* accept({ secret: freshInvite.secret }, revokedTeammate.accessToken);
      assert.equal(returning.status, 204);
      assert.match(returning.headers.get("set-cookie") ?? "", /HttpOnly/);
    }).pipe(Effect.provide(layer)),
);

it.effect("forgets a join's answer on time, with no other join to prompt it", () =>
  Effect.gen(function* () {
    const kept = new Map();
    const answerJoin = yield* makeJoinAnswers(yield* Effect.scope, kept);
    const people = yield* People.AvalonPeople;
    const { orgId } = (yield* AvalonIdentity).owner;
    yield* pairSession(ownerSession.sessionId);
    const { secret } = yield* people.createInvite(ownerSession, { orgId, displayName: "Kept" });
    yield* answerJoin({ secret, attempt: "a".repeat(64) }, people.accept({ secret }));
    yield* TestClock.adjust("9 minutes");
    assert.equal(kept.size, 1);
    yield* TestClock.adjust("1 minute");
    assert.equal(kept.size, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("a join isn't finished again once the person is removed, or the host has restarted", () =>
  Effect.gen(function* () {
    const people = yield* People.AvalonPeople;
    const sql = yield* SqlClient.SqlClient;
    const auth = yield* EnvironmentAuth;
    const { orgId } = (yield* AvalonIdentity).owner;
    yield* pairSession(ownerSession.sessionId);
    const context = yield* Effect.context<
      | SqlClient.SqlClient
      | AvalonIdentity
      | SessionStore
      | Repository.AvalonChatRepository
      | Hub.AvalonChatHub
    >();
    const routeContext = yield* Layer.build(
      Layer.mergeAll(
        Layer.succeed(AvalonServer)({
          taskCardUpdater: Layer.empty,
          services: Option.some(context as unknown as Context.Context<Services>),
          subscribeForViewer: Option.none(),
        }),
        Layer.succeedContext(context),
      ),
    );
    /** A host just started over this test's database: what it holds in memory is its own. */
    const startHost = Effect.gen(function* () {
      const { handler, dispose } = HttpRouter.toWebHandler(
        AvalonPeopleHttp.layer.pipe(
          Layer.provide(Layer.succeed(EnvironmentAuth, auth)),
          Layer.provide(HttpServer.layerServices),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      return Effect.fn("test.join")(function* (secret: string) {
        const response = yield* Effect.promise(() =>
          handler(
            new Request(`http://avalon.example${AVALON_INVITE_BROWSER_ACCEPT_ROUTE}`, {
              method: "POST",
              headers: {
                host: "avalon.example",
                origin: "http://avalon.example",
                "content-type": "application/json",
              },
              body: JSON.stringify({ secret, attempt: "a".repeat(64) }),
            }),
            routeContext,
          ),
        );
        return [response.status, response.headers.has("set-cookie")];
      });
    });
    const sessionsOf = Effect.fn("test.sessionsOf")(function* (displayName: string) {
      return yield* sql<{ personId: string; sessionId: string; live: number }>`
        SELECT p.person_id AS "personId", s.session_id AS "sessionId", s.revoked_at IS NULL AS live
        FROM avalon_people p JOIN avalon_session_bindings b ON b.person_id = p.person_id
        JOIN auth_sessions s ON s.session_id = b.session_id
        WHERE p.display_name = ${displayName}`;
    });

    const join = yield* startHost;
    const removed = yield* people.createInvite(ownerSession, { orgId, displayName: "Removed" });
    assert.deepEqual(yield* join(removed.secret), [204, true]);
    const [before] = yield* sessionsOf("Removed");
    yield* people.removeAccess(ownerSession, {
      orgId,
      personId: AvalonPersonId.make(before!.personId),
    });
    assert.deepEqual(yield* join(removed.secret), [400, false]);
    assert.deepEqual(yield* sessionsOf("Removed"), [{ ...before!, live: 0 }]);
    const { removed: gone } = yield* people.list(ownerSession, orgId);
    assert.include(JSON.stringify(gone), before!.personId);

    const kept = yield* people.createInvite(ownerSession, { orgId, displayName: "Kept" });
    assert.deepEqual(yield* join(kept.secret), [204, true]);
    const joined = yield* sessionsOf("Kept");
    assert.lengthOf(joined, 1);
    const joinAfterRestart = yield* startHost;
    assert.deepEqual(yield* joinAfterRestart(kept.secret), [400, false]);
    assert.deepEqual(yield* sessionsOf("Kept"), joined);
  }).pipe(Effect.provide(layer)),
);

it.effect("a slow join holds back a second press of its own link, and no other link", () =>
  Effect.gen(function* () {
    const answerJoin = yield* makeJoinAnswers(yield* Effect.scope);
    const people = yield* People.AvalonPeople;
    const { orgId } = (yield* AvalonIdentity).owner;
    yield* pairSession(ownerSession.sessionId);
    const slow = yield* people.createInvite(ownerSession, { orgId, displayName: "Slow" });
    const quick = yield* people.createInvite(ownerSession, { orgId, displayName: "Quick" });
    const started = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    const press = answerJoin(
      { secret: slow.secret, attempt: "a".repeat(64) },
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Deferred.await(finish)),
        Effect.andThen(people.accept({ secret: slow.secret })),
      ),
    );
    const first = yield* Effect.forkChild(press);
    yield* Deferred.await(started);
    const second = yield* Effect.forkChild(press);
    yield* answerJoin(
      { secret: quick.secret, attempt: "b".repeat(64) },
      people.accept({ secret: quick.secret }),
    );
    yield* Deferred.succeed(finish, undefined);
    const answer = yield* Fiber.join(first);
    assert.equal((yield* Fiber.join(second)).sessionId, answer.sessionId);
  }).pipe(Effect.provide(layer)),
);

class AuthTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

it.live(
  "refreshes a teammate browser cookie on any authenticated HTTP slide, never on non-cookie or dropped-cookie requests",
  () =>
    Effect.gen(function* () {
      const people = yield* People.AvalonPeople;
      const identity = yield* AvalonIdentity;
      const auth = yield* EnvironmentAuth;
      const sessions = yield* SessionStore;
      const random = yield* SecureRandom.SecureRandom;
      const sql = yield* SqlClient.SqlClient;
      const unusedSecretStore = ServerSecretStore.of({
        get: () => Effect.succeedNone,
        set: () => Effect.void,
        create: () => Effect.void,
        getOrCreateRandom: () => Effect.die("Not used by these routes."),
        remove: () => Effect.void,
      });
      const requestContext = Context.make(SecureRandom.SecureRandom, random).pipe(
        Context.add(ServerSecretStore, unusedSecretStore),
      );
      yield* pairSession(ownerSession.sessionId);
      const joinTeammate = Effect.fn("test.joinTeammate")(function* (name: string, label: string) {
        const invite = yield* people.createInvite(ownerSession, {
          orgId: identity.owner.orgId,
          displayName: name,
        });
        return yield* people.accept({ secret: invite.secret, label });
      });
      const backdate = (sessionId: AuthSessionId) =>
        Effect.gen(function* () {
          const earlierExpiry = DateTime.add(yield* DateTime.now, { days: 10 });
          yield* sql`UPDATE auth_sessions SET expires_at = ${DateTime.formatIso(earlierExpiry)}
            WHERE session_id = ${sessionId}`;
          return earlierExpiry;
        });

      const cookieMember = yield* joinTeammate("Cookie Teammate", "Browser");
      const bearerMember = yield* joinTeammate("Bearer Teammate", "Phone");

      const authRoutes = HttpApiBuilder.layer(AuthTestApi).pipe(
        Layer.provide(AuthHttp.layer),
        Layer.provide(AuthHttp.layerAuthenticatedAuth),
        Layer.provide(Layer.succeed(EnvironmentAuth, auth)),
        Layer.provide(Layer.succeed(SessionStore, sessions)),
        Layer.provideMerge(
          HttpPlatform.layer.pipe(
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
            Layer.provideMerge(Etag.layerWeak),
          ),
        ),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(authRoutes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      // 1. Authenticated non-session HTTP route (POST /api/auth/websocket-ticket) over HTTPS refreshes the cookie on slide.
      const firstEarlier = yield* backdate(cookieMember.sessionId);
      const wsTicketRes = yield* Effect.promise(() =>
        handler(
          new Request("https://avalon.example/api/auth/websocket-ticket", {
            method: "POST",
            headers: {
              host: "avalon.example",
              origin: "https://avalon.example",
              "x-forwarded-proto": "https",
              cookie: `${sessions.cookieName}=${cookieMember.accessToken}`,
            },
          }),
          requestContext,
        ),
      );
      assert.equal(wsTicketRes.status, 200);
      const wsSetCookie = wsTicketRes.headers.get("set-cookie") ?? "";
      assert.include(wsSetCookie, `${sessions.cookieName}=${cookieMember.accessToken}`);
      assert.match(wsSetCookie, /HttpOnly/i);
      assert.match(wsSetCookie, /Path=\//i);
      assert.match(wsSetCookie, /SameSite=Lax/i);
      assert.match(wsSetCookie, /Secure/i);
      assert.notMatch(wsSetCookie, /Domain=/i);
      const wsExpires = /Expires=([^;]+)/i.exec(wsSetCookie);
      assert.isNotNull(wsExpires);
      assert.isAbove(Date.parse(wsExpires![1]!), firstEarlier.epochMilliseconds);
      assert.equal(wsTicketRes.headers.get("cache-control"), "no-store");

      // 2. Immediate follow-up within the same day does not slide and emits no Set-Cookie.
      const wsTicketAgain = yield* Effect.promise(() =>
        handler(
          new Request("https://avalon.example/api/auth/websocket-ticket", {
            method: "POST",
            headers: {
              host: "avalon.example",
              origin: "https://avalon.example",
              "x-forwarded-proto": "https",
              cookie: `${sessions.cookieName}=${cookieMember.accessToken}`,
            },
          }),
          requestContext,
        ),
      );
      assert.equal(wsTicketAgain.status, 200);
      assert.isNull(wsTicketAgain.headers.get("set-cookie"));

      // 3. Plain HTTP GET /api/auth/session refreshes on slide without Secure or Domain flags.
      const secondEarlier = yield* backdate(cookieMember.sessionId);
      const plainSession = yield* Effect.promise(() =>
        handler(
          new Request("http://avalon.example/api/auth/session", {
            headers: {
              host: "avalon.example",
              origin: "http://avalon.example",
              cookie: `${sessions.cookieName}=${cookieMember.accessToken}`,
            },
          }),
          requestContext,
        ),
      );
      assert.equal(plainSession.status, 200);
      const plainBody = (yield* Effect.promise(() => plainSession.json())) as {
        authenticated: boolean;
        expiresAt?: string;
      };
      assert.isTrue(plainBody.authenticated);
      assert.isAbove(Date.parse(plainBody.expiresAt ?? ""), secondEarlier.epochMilliseconds);
      const plainSetCookie = plainSession.headers.get("set-cookie") ?? "";
      assert.include(plainSetCookie, `${sessions.cookieName}=${cookieMember.accessToken}`);
      assert.match(plainSetCookie, /HttpOnly/i);
      assert.match(plainSetCookie, /SameSite=Lax/i);
      assert.notMatch(plainSetCookie, /Secure/i);
      assert.notMatch(plainSetCookie, /Domain=/i);

      // 4. Bearer-only caller slides its session but never receives Set-Cookie.
      yield* backdate(bearerMember.sessionId);
      const bearerRes = yield* Effect.promise(() =>
        handler(
          new Request("https://avalon.example/api/auth/websocket-ticket", {
            method: "POST",
            headers: {
              host: "avalon.example",
              authorization: `Bearer ${bearerMember.accessToken}`,
            },
          }),
          requestContext,
        ),
      );
      assert.equal(bearerRes.status, 200);
      assert.isNull(bearerRes.headers.get("set-cookie"));

      // 5. Cross-site sandboxed request carrying a dropped cookie X + valid bearer Y never refreshes X.
      const xEarlier = yield* backdate(cookieMember.sessionId);
      yield* backdate(bearerMember.sessionId);
      const crossSiteRes = yield* Effect.promise(() =>
        handler(
          new Request("https://avalon.example/api/auth/session", {
            headers: {
              host: "avalon.example",
              origin: "https://sandbox.example",
              "sec-fetch-site": "cross-site",
              "sec-fetch-mode": "cors",
              "sec-fetch-dest": "empty",
              cookie: `${sessions.cookieName}=${cookieMember.accessToken}`,
              authorization: `Bearer ${bearerMember.accessToken}`,
            },
          }),
          requestContext,
        ),
      );
      assert.equal(crossSiteRes.status, 200);
      const crossBody = (yield* Effect.promise(() => crossSiteRes.json())) as {
        authenticated: boolean;
        sessionId?: string;
      };
      assert.isTrue(crossBody.authenticated);
      assert.equal(crossBody.sessionId, bearerMember.sessionId);
      assert.isNull(crossSiteRes.headers.get("set-cookie"));
      // Dropped cookie X's DB expiry was untouched.
      const xRows = yield* sql<{ expires_at: string }>`SELECT expires_at FROM auth_sessions
        WHERE session_id = ${cookieMember.sessionId}`;
      assert.equal(xRows[0]?.expires_at, DateTime.formatIso(xEarlier));
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layer, NodeCrypto.layer))),
);

it.effect(
  "caps invite-accept body size with 413 and rate-limits unauthenticated attempts with 429",
  () =>
    Effect.gen(function* () {
      const identity = yield* AvalonIdentity;
      const auth = yield* EnvironmentAuth;
      const context = yield* Effect.context<
        | SqlClient.SqlClient
        | AvalonIdentity
        | SessionStore
        | Repository.AvalonChatRepository
        | Hub.AvalonChatHub
      >();
      const routeContext = yield* Layer.build(
        Layer.mergeAll(
          Layer.succeed(AvalonServer)({
            taskCardUpdater: Layer.empty,
            services: Option.some(context as unknown as Context.Context<Services>),
            subscribeForViewer: Option.none(),
          }),
          Layer.succeedContext(context),
        ),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(
        AvalonPeopleHttp.layer.pipe(
          Layer.provide(Layer.succeed(EnvironmentAuth, auth)),
          Layer.provide(HttpServer.layerServices),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      const oversized = JSON.stringify({
        secret: `${identity.owner.orgId}.id.${"a".repeat(5000)}`,
      });
      for (const route of [
        AVALON_INVITE_ACCEPT_ROUTE,
        "/kin/invites/accept",
        AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
      ] as const) {
        const res = yield* Effect.promise(() =>
          handler(
            new Request(`http://avalon.example${route}`, {
              method: "POST",
              headers: {
                host: "avalon.example",
                origin: "http://avalon.example",
                "content-type": "application/json",
              },
              body: oversized,
            }),
            routeContext,
          ),
        );
        assert.equal(res.status, 413, route);
      }

      // 3 requests already counted in this window; remaining 17 succeed (returning 400 invalid invite),
      // then the 21st returns 429 until the 60s window resets.
      for (let i = 0; i < 17; i++) {
        const res = yield* Effect.promise(() =>
          handler(
            new Request(`https://avalon.example${AVALON_INVITE_ACCEPT_ROUTE}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ secret: `${identity.owner.orgId}.bad.secret` }),
            }),
            routeContext,
          ),
        );
        assert.equal(res.status, 400);
      }

      const throttled = yield* Effect.promise(() =>
        handler(
          new Request(`https://avalon.example/kin/invites/accept`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ secret: `${identity.owner.orgId}.bad.secret` }),
          }),
          routeContext,
        ),
      );
      assert.equal(throttled.status, 429);
      assert.equal(throttled.headers.get("cache-control"), "no-store");
      assert.isAtLeast(Number(throttled.headers.get("retry-after")), 1);

      yield* TestClock.adjust("61 seconds");
      const afterReset = yield* Effect.promise(() =>
        handler(
          new Request(`https://avalon.example${AVALON_INVITE_ACCEPT_ROUTE}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ secret: `${identity.owner.orgId}.bad.secret` }),
          }),
          routeContext,
        ),
      );
      assert.equal(afterReset.status, 400);
    }).pipe(Effect.provide(layer)),
);
