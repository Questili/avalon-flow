// oxlint-disable effecttsgo/node-builtin-import -- hashing the code as the host stores it.
import * as NodeCrypto from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonAgentId, AvalonChatId } from "@t3tools/contracts/avalonChat";
import { AVALON_RECOVERY_REDEEM_ROUTE } from "@t3tools/contracts/avalonPeople";
import { AuthSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { allTold } from "../bell/bell.testkit.ts";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";

import { EnvironmentAuth, ServerAuthPairingLinkCreationError } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as Stop from "../lead/AvalonStop.ts";
import * as People from "../people/AvalonPeople.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import { layerAvalonAuthTest, pairSession } from "./ProofKeySessions.testkit.ts";
import * as Recovery from "./recoveryCodes.ts";
import * as RecoveryHttp from "./recoveryHttp.ts";

const identities = AvalonIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(AvalonIdentityConfig, {
      orgName: "Larkspur",
      ownerHandle: "owner",
      ownerDisplayName: "Asha",
    }),
  ),
  Layer.provideMerge(Repository.layer),
);
const layer = People.layer.pipe(
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(identities),
  Layer.provideMerge(layerAvalonAuthTest("avalon-recovery-")),
);
/** With the chat service, so a Team agent can tell each owner-level person in their own chat. */
const teamLayer = People.layer.pipe(
  Layer.provideMerge(ChatService.layer),
  Layer.provideMerge(Stop.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(Presence.layer),
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(identities),
  Layer.provideMerge(layerAvalonAuthTest("avalon-recovery-team-")),
  Layer.provideMerge(environment),
);
const ownerSession = {
  sessionId: AuthSessionId.make("owner-laptop"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const CODE = /^(?:[0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/;
const REFUSED = { _tag: "refused" } as const;

/** What the bells say, but for who joined while a test was set up. */
const signInsTold = Effect.map(allTold, (rows) =>
  rows.filter((row) => !row.includes(" joined · ")),
);

/** The host's people: the owner, Meera made a co-owner and Zoya a member, each signed in once. */
const setup = Effect.gen(function* () {
  const people = yield* People.AvalonPeople;
  const identity = yield* AvalonIdentity;
  const sessions = yield* SessionStore;
  const repo = yield* Repository.AvalonChatRepository;
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = identity.owner;
  yield* pairSession(ownerSession.sessionId);
  const join = Effect.fn("RecoveryTest.join")(function* (displayName: string) {
    const invite = yield* people.createInvite(ownerSession, { orgId, displayName });
    const joined = yield* people.accept({ secret: invite.secret });
    return {
      personId: joined.person.personId,
      session: yield* sessions.verify(joined.accessToken),
    };
  });
  const meera = yield* join("Meera");
  yield* people.setAccess(ownerSession, { orgId, personId: meera.personId, access: "co_owner" });
  const zoya = yield* join("Zoya");
  // A lead whose owner chat carries the host's alerts to the owner level.
  const agentId = AvalonAgentId.make("lead-recovery");
  const chatId = AvalonChatId.make("owner-chat-recovery");
  const at = "2026-12-15T09:00:00.000Z";
  yield* repo.insertAgent({
    orgId,
    agentId,
    ownerPersonId: identity.owner.personId,
    displayName: "Chief of staff",
    role: "lead",
    createdAt: at,
  });
  const threadId = ThreadId.make("thread-recovery");
  yield* repo.registerAgentThread({ orgId, agentId, threadId, startedAt: at, endedAt: null });
  yield* repo.createChat({
    orgId,
    chatId,
    kind: "team_group",
    title: "Chief of staff",
    teamId: null,
    directKey: null,
    lastMessageAt: null,
    createdAt: at,
    archivedAt: null,
  });
  yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${orgId}, ${agentId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${chatId})`;
  const recovery = yield* Recovery.make;
  return { people, identity, sessions, sql, orgId, meera, zoya, recovery, chatId, agentId };
});

describe("recovery codes", () => {
  it.effect("a code whose answer was lost never replaces the one the person holds", () =>
    Effect.gen(function* () {
      const { recovery, sql, orgId } = yield* setup;
      const held = yield* recovery.make(ownerSession, orgId);
      const lost = yield* recovery.make(ownerSession, orgId, true);
      assert.deepStrictEqual((yield* recovery.state(ownerSession, orgId)).code, {
        madeAt: held.madeAt,
        usedAt: null,
      });
      assert.deepStrictEqual(yield* recovery.redeem(lost.code), REFUSED);

      yield* TestClock.adjust("1 second");
      // The next one arrives. Saying so twice, as after a lost answer, is the same yes.
      const seen = yield* recovery.make(ownerSession, orgId, true);
      const say = (madeAt: string, sessionId = ownerSession.sessionId) =>
        recovery.received({ ...ownerSession, sessionId }, { orgId, madeAt });
      const phone = AuthSessionId.make("owner-phone");
      yield* pairSession(phone);
      assert.deepStrictEqual(yield* say(seen.madeAt, phone), { works: false });
      assert.deepStrictEqual(yield* say(seen.madeAt), { works: true });
      assert.deepStrictEqual(yield* say(seen.madeAt), { works: true });
      assert.deepStrictEqual(yield* recovery.redeem(held.code), REFUSED);
      assert.strictEqual((yield* recovery.redeem(seen.code))._tag, "signIn");

      yield* TestClock.adjust("1 second");
      const late = yield* recovery.make(ownerSession, orgId, true);
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(yield* say(late.madeAt), { works: false });

      // Saying it again never brings back a code that was removed since.
      const gone = yield* recovery.make(ownerSession, orgId, true);
      assert.deepStrictEqual(yield* say(gone.madeAt), { works: true });
      yield* sql`DELETE FROM avalon_recovery_codes`;
      assert.deepStrictEqual(yield* say(gone.madeAt), { works: false });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an owner's code is stored as a hash only, and a new one replaces it", () =>
    Effect.gen(function* () {
      const { recovery, sql, orgId } = yield* setup;
      const first = yield* recovery.make(ownerSession, orgId);
      assert.match(first.code, CODE);
      const stored = yield* sql<Record<string, unknown>>`SELECT * FROM avalon_recovery_codes`;
      assert.lengthOf(stored, 1);
      const normal = first.code.replaceAll("-", "");
      assert.strictEqual(
        stored[0]!.code_hash,
        NodeCrypto.createHash("sha256").update(normal).digest("hex"),
      );
      assert.notInclude(JSON.stringify(stored), normal);
      const second = yield* recovery.make(ownerSession, orgId);
      assert.notStrictEqual(second.code, first.code);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_recovery_codes`, 1);
      assert.deepStrictEqual(yield* recovery.redeem(first.code), REFUSED);
      const state = yield* recovery.state(ownerSession, orgId);
      assert.deepStrictEqual(state, { code: { madeAt: second.madeAt, usedAt: null } });
      assert.deepStrictEqual(yield* recovery.remove(ownerSession, orgId), { removed: true });
      assert.deepStrictEqual(yield* recovery.state(ownerSession, orgId), { code: null });
      assert.deepStrictEqual(yield* recovery.redeem(second.code), REFUSED);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the owner's code pairs a device as the owner once, and the owner level hears", () =>
    Effect.gen(function* () {
      const { recovery, people, identity, sessions, orgId } = yield* setup;
      const auth = yield* EnvironmentAuth;
      const made = yield* recovery.make(ownerSession, orgId);
      // Typed loosely: lower case, spaces, and an O for a zero.
      const typed = made.code.toLowerCase().replaceAll("-", " ").replaceAll("0", "o");
      const redeemed = yield* recovery.redeem(typed);
      assert.strictEqual(redeemed._tag, "signIn");
      if (redeemed._tag !== "signIn") return;
      assert.deepStrictEqual(Object.keys(redeemed.result).toSorted(), ["credential", "signIn"]);
      assert.strictEqual(redeemed.result.signIn, "pair");
      // The same exchange `t3 auth pairing create` links go through.
      const exchanged = yield* auth.exchangeBootstrapCredentialForAccessToken(
        redeemed.result.credential,
        undefined,
        { deviceType: "mobile" },
      );
      const session = yield* sessions.verify(exchanged.access_token);
      assert.deepStrictEqual(
        [...session.scopes].toSorted(),
        [...AuthStandardClientScopes].toSorted(),
      );
      assert.deepStrictEqual(yield* identity.resolve(session), [identity.owner]);
      const devices = yield* people.listDevices(ownerSession, {
        orgId,
        personId: identity.owner.personId,
      });
      assert.isTrue(devices.devices.some((device) => device.sessionId === session.sessionId));
      assert.isNotNull((yield* recovery.state(ownerSession, orgId)).code?.usedAt);
      // Both people at the owner level hear, each once.
      const told = yield* signInsTold;
      assert.lengthOf(told, 2);
      for (const row of told)
        assert.include(
          row,
          "Recovery code used · Asha signed in on a new device. If that's unexpected, remove it in Settings → Team.",
        );
      // Spent: refused exactly as a wrong code, and nothing more is said.
      assert.deepStrictEqual(yield* recovery.redeem(made.code), REFUSED);
      assert.deepStrictEqual(yield* recovery.redeem("0000-0000-0000-0000-0000-0000-0000"), REFUSED);
      assert.lengthOf(yield* signInsTold, 2);
      // A new code replaces the used one.
      yield* recovery.make(ownerSession, orgId);
      assert.isNull((yield* recovery.state(ownerSession, orgId)).code?.usedAt);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a co-owner's code signs a device in as them through their join link", () =>
    Effect.gen(function* () {
      const { recovery, people, orgId, meera } = yield* setup;
      const made = yield* recovery.make(meera.session, orgId);
      const redeemed = yield* recovery.redeem(made.code);
      assert.strictEqual(redeemed._tag, "signIn");
      if (redeemed._tag !== "signIn") return;
      assert.strictEqual(redeemed.result.signIn, "invite");
      const joined = yield* people.accept({ secret: redeemed.result.credential });
      assert.strictEqual(joined.person.personId, meera.personId);
      assert.strictEqual(joined.person.access, "co_owner");
      const devices = yield* people.listDevices(meera.session, { orgId, personId: meera.personId });
      assert.isTrue(devices.devices.some((device) => device.sessionId === joined.sessionId));
      // Their first device stays signed in.
      assert.isTrue(devices.devices.some((device) => device.sessionId === meera.session.sessionId));
      const told = yield* signInsTold;
      assert.lengthOf(told, 2);
      for (const row of told) assert.include(row, "Meera signed in on a new device.");
      assert.deepStrictEqual(yield* recovery.redeem(made.code), REFUSED);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("members can't make one, and lowering or removing a person ends theirs", () =>
    Effect.gen(function* () {
      const { recovery, people, sql, orgId, meera, zoya } = yield* setup;
      const refused = yield* Effect.flip(recovery.make(zoya.session, orgId));
      assert.strictEqual(refused.message, "Only an owner can make a recovery code.");
      assert.isTrue(yield* Effect.isFailure(recovery.state(zoya.session, orgId)));
      // A co-owner put back to member.
      const lowered = yield* recovery.make(meera.session, orgId);
      yield* people.setAccess(ownerSession, { orgId, personId: meera.personId, access: "member" });
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_recovery_codes`, 0);
      assert.deepStrictEqual(yield* recovery.redeem(lowered.code), REFUSED);
      // A co-owner removed from the company.
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: meera.personId,
        access: "co_owner",
      });
      // A kind cleared by hand reads as member for anyone who owns no lead.
      yield* recovery.make(meera.session, orgId);
      yield* sql`UPDATE avalon_people SET access = NULL WHERE person_id = ${meera.personId}`;
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_recovery_codes`, 0);
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${meera.personId}`;
      const removed = yield* recovery.make(meera.session, orgId);
      yield* people.removeAccess(ownerSession, { orgId, personId: meera.personId });
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_recovery_codes`, 0);
      assert.deepStrictEqual(yield* recovery.redeem(removed.code), REFUSED);
      // The owner from a session that can't manage access.
      const narrow = {
        ...ownerSession,
        scopes: AuthStandardClientScopes.filter((s) => s !== "access:write"),
      };
      assert.isTrue(yield* Effect.isFailure(recovery.make(narrow, orgId)));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "only the device that spent a code gets its sign-in again, until one has signed in",
    () =>
      Effect.gen(function* () {
        const { recovery, people, sessions, sql, orgId, meera } = yield* setup;
        const auth = yield* EnvironmentAuth;
        const mine = "a".repeat(64);
        const redeem = (code: string, attempt?: string) =>
          recovery
            .redeem(code, attempt)
            .pipe(Effect.map((said) => (said._tag === "signIn" ? said.result.credential : null)));
        const pair = (credential: string, key?: string) =>
          auth
            .exchangeBootstrapCredentialForAccessToken(
              credential,
              undefined,
              { deviceType: "mobile" },
              key === undefined ? undefined : { proofKeyThumbprint: key },
            )
            .pipe(
              Effect.flatMap(({ access_token: token }) =>
                sessions.verify(token).pipe(Effect.map((session) => ({ ...session, token }))),
              ),
            );
        const signInsLive = sql<{ n: number }>`SELECT COUNT(*) AS n FROM auth_sessions
        WHERE client_label = 'Recovery code' AND revoked_at IS NULL`.pipe(
          Effect.map(([row]) => row!.n),
        );

        // The answer to Sign in is lost: the same device gets the same sign-in, nobody else does.
        const { code } = yield* recovery.make(ownerSession, orgId);
        const [first, pressedTwice] = yield* Effect.all([redeem(code, mine), redeem(code, mine)], {
          concurrency: "unbounded",
        });
        assert.isNotNull(first);
        assert.strictEqual(pressedTwice, first);
        for (const other of [undefined, "b".repeat(64)]) assert.isNull(yield* redeem(code, other));
        assert.strictEqual(yield* redeem(code, mine), first);

        // The answer to Continue is lost: a fresh sign-in, and the one nobody holds has ended. The
        // phone's own key still pairs.
        const key = "recovering-phone-key";
        const unheard = yield* pair(first!, key);
        const second = yield* redeem(code, mine);
        assert.isNotNull(second);
        assert.notStrictEqual(second, first);
        assert.strictEqual(yield* signInsLive, 0);
        assert.isTrue(yield* Effect.isFailure(sessions.verify(unheard.token)));
        assert.isTrue(yield* Effect.isFailure(pair(first!, key)));
        // The replacement works only with the key that spent the first.
        assert.isTrue(yield* Effect.isFailure(pair(second!)));
        assert.isTrue(yield* Effect.isFailure(pair(second!, "another-phone-key")));
        const held = yield* pair(second!, key);
        assert.notStrictEqual(held.sessionId, unheard.sessionId);
        assert.strictEqual(yield* signInsLive, 1);
        assert.lengthOf(yield* signInsTold, 2);
        // Once a device is in with it, the code is as used as any.
        yield* sessions.markConnected(held.sessionId);
        assert.isNull(yield* redeem(code, mine));
        assert.strictEqual(yield* signInsLive, 1);

        // Nor does it bring back what the owner ended, outlive ten minutes, or outlive its code.
        const spend = Effect.gen(function* () {
          const made = yield* recovery.make(ownerSession, orgId);
          return { code: made.code, credential: (yield* redeem(made.code, mine))! };
        });
        const ended = yield* spend;
        yield* auth.revokeSession((yield* pair(ended.credential)).sessionId);
        assert.isNull(yield* redeem(ended.code, mine));
        const late = yield* spend;
        yield* TestClock.adjust("6 minutes");
        yield* pair(late.credential);
        const renewed = yield* redeem(late.code, mine);
        assert.isNotNull(renewed);
        yield* TestClock.adjust("5 minutes");
        assert.isNull(yield* redeem(late.code, mine));
        assert.isTrue(yield* Effect.isFailure(pair(renewed!)));
        const replaced = yield* spend;
        yield* recovery.make(ownerSession, orgId);
        assert.isNull(yield* redeem(replaced.code, mine));

        // A co-owner's join link comes again while it is open, and not once it was taken.
        const theirs = yield* recovery.make(meera.session, orgId);
        const link = yield* redeem(theirs.code, mine);
        assert.isNotNull(link);
        assert.strictEqual(yield* redeem(theirs.code, mine), link);
        yield* people.accept({ secret: link! });
        assert.isNull(yield* redeem(theirs.code, mine));
        // Nor for someone who has been lowered since.
        const lowered = yield* recovery.make(meera.session, orgId);
        assert.isNotNull(yield* redeem(lowered.code, mine));
        yield* people.setAccess(ownerSession, {
          orgId,
          personId: meera.personId,
          access: "member",
        });
        assert.isNull(yield* redeem(lowered.code, mine));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a wrong, garbled or spent code writes nothing, however often it is tried", () =>
    Effect.gen(function* () {
      const { recovery, sql, orgId } = yield* setup;
      const made = yield* recovery.make(ownerSession, orgId);
      assert.strictEqual((yield* recovery.redeem(made.code))._tag, "signIn");
      const writes = sql<{ n: number }>`SELECT total_changes() AS n`;
      const before = (yield* writes)[0]!.n;
      for (let n = 0; n < 50; n++) {
        assert.deepStrictEqual(
          yield* recovery.redeem("0000-0000-0000-0000-0000-0000-0000"),
          REFUSED,
        );
        assert.deepStrictEqual(yield* recovery.redeem(`not a code ${n}`), REFUSED);
        assert.deepStrictEqual(yield* recovery.redeem(made.code), REFUSED);
      }
      assert.strictEqual((yield* writes)[0]!.n, before);
      // No lock: a right code still works after all of that.
      const next = yield* recovery.make(ownerSession, orgId);
      assert.strictEqual((yield* recovery.redeem(next.code))._tag, "signIn");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("of two redeems of one code at once, exactly one signs in", () =>
    Effect.gen(function* () {
      const { recovery, sql, orgId, meera } = yield* setup;
      const made = yield* recovery.make(meera.session, orgId);
      const both = yield* Effect.all([recovery.redeem(made.code), recovery.redeem(made.code)], {
        concurrency: "unbounded",
      });
      assert.deepStrictEqual(both.map((outcome) => outcome._tag).toSorted(), ["refused", "signIn"]);
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_people_invites WHERE display_name = 'Meera'
        AND expires_at - created_at = 600000`,
        1,
      );
      assert.lengthOf(yield* signInsTold, 2);
    }).pipe(Effect.provide(layer)),
  );

  // regression: a redeem that waited for the sign-in lock inside its transaction froze the host.
  it.effect("a redeem behind another sign-in waits for it without holding the database", () =>
    Effect.gen(function* () {
      const { recovery, sql, orgId } = yield* setup;
      const auth = yield* EnvironmentAuth;
      const made = yield* recovery.make(ownerSession, orgId);
      const holding = yield* Deferred.make<void>();
      const waitingForLock = yield* Deferred.make<void>();
      const sqlDone = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const observedRecovery = yield* Recovery.make.pipe(
        Effect.provideService(EnvironmentAuth, {
          ...auth,
          withConnectTrustLock: (effect) =>
            Deferred.succeed(waitingForLock, undefined).pipe(
              Effect.andThen(auth.withConnectTrustLock(effect)),
            ),
        }),
      );
      const other = yield* auth
        .withConnectTrustLock(
          Deferred.succeed(holding, undefined).pipe(
            Effect.andThen(Deferred.await(waitingForLock)),
            Effect.andThen(sql`SELECT 1 FROM auth_sessions`),
            Effect.andThen(Deferred.succeed(sqlDone, undefined)),
            Effect.andThen(Deferred.await(release)),
          ),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(holding);
      const redeem = yield* observedRecovery.redeem(made.code).pipe(Effect.forkChild);
      yield* Deferred.await(sqlDone);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(other);
      assert.strictEqual((yield* Fiber.join(redeem))._tag, "signIn");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a sign-in that can't be made leaves the code unused and tells no one", () =>
    Effect.gen(function* () {
      const { orgId } = yield* setup;
      const auth = yield* EnvironmentAuth;
      const refusing = yield* Recovery.make.pipe(
        Effect.provideService(EnvironmentAuth, {
          ...auth,
          createPairingLink: () =>
            Effect.fail(new ServerAuthPairingLinkCreationError({ cause: "refused" })),
        }),
      );
      const made = yield* refusing.make(ownerSession, orgId);
      assert.isTrue(yield* Effect.isFailure(refusing.redeem(made.code)));
      assert.deepStrictEqual(yield* refusing.state(ownerSession, orgId), {
        code: { madeAt: made.madeAt, usedAt: null },
      });
      assert.deepStrictEqual(yield* signInsTold, []);
      // The real one still signs in with it.
      assert.strictEqual((yield* (yield* Recovery.make).redeem(made.code))._tag, "signIn");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("with a Team agent, each owner-level person still here is told", () =>
    Effect.gen(function* () {
      const { recovery, people, identity, sql, orgId, meera, agentId } = yield* setup;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${agentId}, ${identity.owner.personId}, 0)`;
      // A second co-owner who has since left: a stale row must not stop the sign-in.
      const ravi = yield* people.accept({
        secret: (yield* people.createInvite(ownerSession, { orgId, displayName: "Ravi" })).secret,
      });
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: ravi.person.personId,
        access: "co_owner",
      });
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${ravi.person.personId}`;
      const made = yield* recovery.make(meera.session, orgId);
      assert.strictEqual((yield* recovery.redeem(made.code))._tag, "signIn");
      assert.deepStrictEqual(
        (yield* signInsTold).map((row) => row.split(":")[0]).toSorted(),
        [identity.owner.personId, meera.personId].toSorted(),
      );
    }).pipe(Effect.provide(teamLayer)),
  );

  it.effect("the route answers one refusal, and a credential only once a code matched", () =>
    Effect.gen(function* () {
      const { recovery, orgId } = yield* setup;
      const made = yield* recovery.make(ownerSession, orgId);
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
      const auth = yield* EnvironmentAuth;
      const { handler, dispose } = HttpRouter.toWebHandler(
        RecoveryHttp.layer.pipe(
          Layer.provide(Layer.succeed(EnvironmentAuth, auth)),
          Layer.provide(HttpServer.layerServices),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const post = (
        body: string,
        headers: Record<string, string> = {},
        route: string = AVALON_RECOVERY_REDEEM_ROUTE,
      ) =>
        Effect.promise(async () => {
          const response = await handler(
            new Request(`http://avalon.example${route}`, {
              method: "POST",
              headers: { host: "avalon.example", "content-type": "application/json", ...headers },
              body,
            }),
            routeContext,
          );
          assert.strictEqual(response.headers.get("cache-control"), "no-store");
          return { status: response.status, body: await response.text() };
        });
      const valid = JSON.stringify({ code: made.code });
      // Refused before the code is read: a foreign page, a form, an oversized body.
      assert.deepStrictEqual(
        [
          yield* post(valid, { origin: "https://elsewhere.example" }),
          yield* post(valid, { "content-type": "text/plain" }),
          yield* post(valid, { "content-length": "5000" }),
          // A body past the reader's cap with no length declared is just not a code.
          yield* post(JSON.stringify({ code: made.code, pad: "x".repeat(2000) })),
        ],
        [
          { status: 403, body: "" },
          { status: 415, body: "" },
          { status: 413, body: "" },
          { status: 400, body: "" },
        ],
      );
      const wrong = yield* post(JSON.stringify({ code: "0000-0000-0000-0000-0000-0000-0000" }));
      const garbled = yield* post("{");
      assert.deepStrictEqual(
        [wrong, garbled],
        [
          { status: 400, body: "" },
          { status: 400, body: "" },
        ],
      );
      // Its own page is let through, and so is the address a phone app from before the rename asks
      // at, which follows no redirect.
      const right = yield* post(
        valid,
        { origin: "http://avalon.example" },
        "/api/kin/recovery/redeem",
      );
      assert.strictEqual(right.status, 200);
      assert.deepStrictEqual(Object.keys(JSON.parse(right.body)).toSorted(), [
        "credential",
        "signIn",
      ]);
      assert.deepStrictEqual(yield* post(valid), wrong);
      // The route passes on the device's own proof: with it a lost answer comes again.
      const again = JSON.stringify({
        code: (yield* recovery.make(ownerSession, orgId)).code,
        attempt: "a".repeat(64),
      });
      const lost = yield* post(again);
      assert.strictEqual(lost.status, 200);
      assert.deepStrictEqual(yield* post(again), lost);
      assert.deepStrictEqual(yield* post(again.replace(/a{64}/, "b".repeat(64))), wrong);
    }).pipe(Effect.provide(layer)),
  );
});
