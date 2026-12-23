// oxlint-disable effecttsgo/node-builtin-import -- hashing the code as the host stores it.
import * as NodeCrypto from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  AVALON_RECOVERY_REDEEM_ROUTE,
  AvalonAgentId,
  AvalonChatId,
  ThreadId,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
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

const alerts = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql<{ body: string; chatId: string }>`SELECT body, chat_id AS "chatId" FROM avalon_messages
    WHERE org_id = ${orgId} AND message_id LIKE 'recovery-used:%' ORDER BY seq`;

describe("recovery codes", () => {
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
      const { recovery, people, identity, sessions, sql, orgId } = yield* setup;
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
      assert.deepStrictEqual(yield* alerts(sql, orgId), [
        {
          body: "Asha signed in on a new device with a recovery code. If that's unexpected, remove the device in Settings → Team.",
          chatId: "owner-chat-recovery",
        },
      ]);
      // Spent: refused exactly as a wrong code, and nothing more is said.
      assert.deepStrictEqual(yield* recovery.redeem(made.code), REFUSED);
      assert.deepStrictEqual(yield* recovery.redeem("0000-0000-0000-0000-0000-0000-0000"), REFUSED);
      assert.lengthOf(yield* alerts(sql, orgId), 1);
      // A new code replaces the used one.
      yield* recovery.make(ownerSession, orgId);
      assert.isNull((yield* recovery.state(ownerSession, orgId)).code?.usedAt);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a co-owner's code signs a device in as them through their join link", () =>
    Effect.gen(function* () {
      const { recovery, people, sql, orgId, meera } = yield* setup;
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
      assert.deepStrictEqual(
        (yield* alerts(sql, orgId)).map((alert) => alert.body.split(" signed in")[0]),
        ["Meera"],
      );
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
      assert.lengthOf(yield* alerts(sql, orgId), 1);
    }).pipe(Effect.provide(layer)),
  );

  // regression: a redeem that waited for the sign-in lock inside its transaction froze the host.
  it.live("a redeem behind another sign-in waits for it without holding the database", () =>
    Effect.gen(function* () {
      const { recovery, sql, orgId } = yield* setup;
      const auth = yield* EnvironmentAuth;
      const made = yield* recovery.make(ownerSession, orgId);
      const holding = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const other = yield* auth
        .withConnectTrustLock(
          Deferred.succeed(holding, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(sql`SELECT 1 FROM auth_sessions`),
          ),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(holding);
      const redeem = yield* recovery.redeem(made.code).pipe(Effect.forkChild);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(other);
      assert.strictEqual((yield* Fiber.join(redeem))._tag, "signIn");
    }).pipe(Effect.timeout("10 seconds"), Effect.provide(layer)),
  );

  it.effect("a sign-in that can't be made leaves the code unused and tells no one", () =>
    Effect.gen(function* () {
      const { sql, orgId } = yield* setup;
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
      assert.deepStrictEqual(yield* alerts(sql, orgId), []);
      // The real one still signs in with it.
      assert.strictEqual((yield* (yield* Recovery.make).redeem(made.code))._tag, "signIn");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("with a Team agent, each owner-level person still here is told in their own chat", () =>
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
      const told = yield* sql<{ personId: string }>`SELECT m.person_id AS "personId"
        FROM avalon_messages k JOIN avalon_chat_members m ON m.org_id = k.org_id
          AND m.chat_id = k.chat_id AND m.principal_kind = 'person'
        JOIN avalon_chats c ON c.org_id = k.org_id AND c.chat_id = k.chat_id AND c.kind = 'direct'
        WHERE k.message_id LIKE 'recovery-used:%' ORDER BY m.person_id`;
      assert.deepStrictEqual(
        told.map((row) => row.personId),
        [identity.owner.personId, meera.personId].toSorted(),
      );
      assert.lengthOf(yield* alerts(sql, orgId), 2);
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
    }).pipe(Effect.provide(layer)),
  );
});
