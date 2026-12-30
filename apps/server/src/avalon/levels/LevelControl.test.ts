import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { assert, it } from "@effect/vitest";
import { AuthOrchestrationReadScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonLevelRpcs } from "@t3tools/contracts/avalonLevels";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { RpcScopeAuthorization, WsRpcGroup, WS_METHODS } from "@t3tools/contracts/rpc";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";

import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Chat from "../chat/layer.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as Avalon from "../layer.ts";
import { makeAvalonHandlers } from "../rpcHandlers.ts";
import { avalonHostDependencies } from "../lead/layer.testkit.ts";

const session = {
  sessionId: AuthSessionId.make("owner-session"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const agentId = AvalonAgentId.make("lead");
const memberId = AvalonPersonId.make("priya");
const root = Avalon.layer.pipe(
  Layer.provideMerge(avalonHostDependencies),
  Layer.provideMerge(Chat.layer),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);
const probe = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<RpcGroup.Rpcs<typeof WsRpcGroup>["_tag"], typeof WS_METHODS.serverProbe> =>
      tag !== WS_METHODS.serverProbe,
  ),
);
const rpcs = RpcGroup.make(...AvalonLevelRpcs, ...probe.requests.values()).middleware(
  RpcScopeAuthorization,
);

const clientFor = (
  handlers: Effect.Success<ReturnType<typeof makeAvalonHandlers>>,
  scopes: ReadonlyArray<(typeof AuthStandardClientScopes)[number]> = AuthStandardClientScopes,
) =>
  RpcTest.makeClient(rpcs).pipe(
    Effect.provide(
      Layer.merge(
        rpcs.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
        RpcAuthorization.layer(scopes),
      ),
    ),
  );

/** An L0 lead and its owner's direct chat, which works at L2. */
const seed = Effect.gen(function* () {
  const avalon = yield* Avalon.AvalonServer;
  const services = Option.getOrThrow(avalon.services);
  const identity = Context.get(services, AvalonIdentity);
  const chat = Context.get(services, AvalonChatService);
  const repo = yield* Repository.AvalonChatRepository;
  const sql = yield* SqlClient.SqlClient;
  yield* pairSession(session.sessionId);
  const [owner] = yield* identity.resolve(session);
  assert.isDefined(owner);
  const { orgId } = owner;
  const at = "1970-01-01T00:00:00.000Z";
  yield* repo.insertAgent({
    orgId,
    agentId,
    displayName: "Lead",
    role: "lead",
    ownerPersonId: owner.personId,
    createdAt: at,
  });
  const direct = yield* chat.createDirect(owner, { orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Lead', 'L0', 0, '{}', '[]', ${direct.chatId})`;
  yield* repo.insertPerson({
    orgId,
    personId: memberId,
    handle: "priya",
    displayName: "Priya",
    githubLogin: null,
    createdAt: at,
  });
  const lead = { orgId, agentId };
  const handlers = yield* makeAvalonHandlers(session);
  const memberHandlers = yield* makeAvalonHandlers(session).pipe(
    Effect.provideService(Avalon.AvalonServer, {
      ...avalon,
      services: Option.some(
        Context.add(services, AvalonIdentity, {
          ...identity,
          resolve: () => Effect.succeed([{ _tag: "person", orgId, personId: memberId }]),
        }),
      ),
    }),
  );
  return {
    lead,
    owner,
    direct,
    sql,
    client: yield* clientFor(handlers),
    member: yield* clientFor(memberHandlers),
    readOnly: yield* clientFor(handlers, [AuthOrchestrationReadScope]),
  };
});

it.effect("only an authorized owner reads and lowers the stored level and a direct chat cap", () =>
  Effect.gen(function* () {
    const { lead, owner, client, member, readOnly, direct, sql } = yield* seed;
    assert.deepStrictEqual(yield* client["avalon.levels.get"](lead), {
      ...lead,
      level: "L0",
      levelSince: "1970-01-01T00:00:00.000Z",
      chats: [{ chatId: direct.chatId, level: "L2", levelSince: "1970-01-01T00:00:00.000Z" }],
      canRestore: true,
      pendingRaises: [],
    });
    yield* sql`UPDATE avalon_leads SET level = 'L2' WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`;
    const chatCap = { ...lead, chatId: direct.chatId, level: "L1" } as const;
    for (const denied of [member, readOnly]) {
      assert.include(yield* denied["avalon.levels.get"](lead).pipe(Effect.flip), {
        _tag: "EnvironmentAuthorizationError",
      });
      assert.include(yield* denied["avalon.levels.lower"](chatCap).pipe(Effect.flip), {
        _tag: "EnvironmentAuthorizationError",
      });
    }
    const capped = yield* client["avalon.levels.lower"](chatCap);
    assert.strictEqual(capped.level, "L2");
    assert.include(capped.chats[0], { chatId: direct.chatId, level: "L1" });
    const limited = yield* client["avalon.levels.lower"]({ ...chatCap, level: "L0" });
    const restore = {
      ...lead,
      chatId: direct.chatId,
      confirmed: true,
      levelSince: limited.chats[0]!.levelSince,
    } as const;
    for (const denied of [member, readOnly]) {
      assert.include(yield* denied["avalon.levels.raise"](restore).pipe(Effect.flip), {
        _tag: "EnvironmentAuthorizationError",
      });
    }
    assert.include(
      yield* client["avalon.levels.raise"]({
        ...restore,
        levelSince: "2000-01-01T00:00:00.000Z",
      }).pipe(Effect.flip),
      { reason: "invalid_state" },
    );
    assert.strictEqual((yield* client["avalon.levels.get"](lead)).chats[0]!.level, "L0");
    yield* sql`INSERT INTO avalon_handovers (org_id,person_id,thing,scope,given_by,given_at)
      VALUES (${lead.orgId},${memberId},'agents','',${owner.personId},0)`;
    const delegated = yield* member["avalon.levels.get"](lead);
    assert.isFalse(delegated.canRestore);
    assert.include(yield* member["avalon.levels.raise"](restore).pipe(Effect.flip), {
      reason: "not_allowed",
    });
    yield* sql`DELETE FROM avalon_handovers WHERE org_id=${lead.orgId} AND person_id=${memberId}`;
    yield* sql`UPDATE avalon_people SET access='co_owner' WHERE org_id=${lead.orgId} AND person_id=${memberId}`;
    assert.isFalse((yield* member["avalon.levels.get"](lead)).canRestore);
    assert.include(yield* member["avalon.levels.raise"](restore).pipe(Effect.flip), {
      reason: "not_allowed",
    });
    assert.isTrue((yield* client["avalon.levels.get"](lead)).canRestore);
    assert.deepStrictEqual((yield* client["avalon.levels.raise"](restore)).chats, []);
    assert.include(yield* client["avalon.levels.raise"](restore).pipe(Effect.flip), {
      reason: "invalid_state",
    });
    yield* client["avalon.levels.lower"](chatCap);
    const lowered = yield* client["avalon.levels.lower"]({ ...lead, level: "L1" });
    assert.strictEqual(lowered.level, "L1");
    assert.deepStrictEqual(yield* client["avalon.levels.get"](lead), lowered);
    assert.include(yield* client["avalon.levels.lower"](chatCap).pipe(Effect.flip), {
      reason: "invalid_state",
    });
    assert.include(
      yield* client["avalon.levels.get"]({ orgId: AvalonOrgId.make("foreign"), agentId }).pipe(
        Effect.flip,
      ),
      { reason: "not_found" },
    );
  }).pipe(Effect.scoped, Effect.provide(root)),
);
