import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as Chat from "../chat/AvalonChatService.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonConnections, type AvalonMailChanges } from "../connections/ConnectionsService.ts";
import { MINUTE_MS } from "../durations.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonHostCare from "../host/AvalonHostCare.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ArrivalFeed from "./ArrivalFeed.ts";
import * as RoutineModel from "../reader/routineAsk.ts";

const orgId = AvalonOrgId.make("org-tidewater");
const NOW = Date.parse("2026-11-30T10:00:00Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const at = iso(NOW);
const longWait = 30 * MINUTE_MS;

const services = AvalonHostCare.layer.pipe(
  Layer.provideMerge(Chat.layer),
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(Repository.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-arrival-feed-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
  withFixtureClock(NOW),
);

const fixture = Effect.fn("ArrivalFeedTest.fixture")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Tidewater Freight', ${at})`;
  yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access)
    VALUES (${orgId}, 'rhea', 'rhea', 'Rhea', ${at}, 'owner')`;
  yield* sql`INSERT INTO avalon_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
    VALUES (${orgId}, 'chief', 'Chief of staff', 'lead', 'rhea', ${at})`;
  yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
    VALUES (${orgId}, 'owner-inbox', 'direct', 'rhea:chief', 0, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, principal_kind, person_id, role, joined_at)
    VALUES (${orgId}, 'owner-inbox', 'rhea-owner-inbox', 'person', 'rhea', 'owner', ${at})`;
  yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${orgId}, 'chief', 'Chief of staff', 0, '{}', '[]', 'owner-inbox')`;

  const add = (
    id: string,
    state: "active" | "needs_sign_in",
    opts: {
      readonly person?: string;
      readonly paused?: number;
      readonly removed?: number;
      readonly lastOk?: number;
    } = {},
  ) => sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host, auth,
      reach, state, created_at, updated_at, person_id, paused_at, removed_at, last_ok_at)
    VALUES (${orgId}, ${id}, 'google', ${id}, 'builtin', 'gmail.googleapis.com', 'oauth', 'closed',
      ${state}, ${NOW - 2 * longWait}, ${NOW}, ${opts.person ?? null}, ${opts.paused ?? null},
      ${opts.removed ?? null}, ${opts.lastOk ?? null})`;
  const lastOk = (id: string) =>
    sql<{ at: number | null }>`SELECT last_ok_at AS at FROM avalon_connections
      WHERE org_id = ${orgId} AND connection_id = ${id}`.pipe(Effect.map(([row]) => row?.at));
  const open = sql<{ connection: string; more: number; since: string }>`SELECT
    json_extract(w.state_json, '$.connection.connectionId') AS connection,
    json_extract(w.state_json, '$.connection.more') AS more,
    json_extract(w.state_json, '$.connection.since') AS since
    FROM avalon_widgets w WHERE w.org_id = ${orgId} AND w.type = 'host_trouble' AND w.closed_at IS NULL`;
  const care = yield* AvalonHostCare.AvalonHostCare;
  const status = care
    .statusList(orgId)
    .pipe(Effect.map((rows) => rows.find((row) => row.area === "connections")));
  const notices = sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId}`;
  const calls: string[] = [];
  const failing = new Set<string>();
  const connections = Layer.mock(AvalonConnections)({
    changes: (_orgId, id) =>
      Effect.gen(function* () {
        calls.push(id);
        if (failing.has(id))
          return yield* new AvalonChatError({
            reason: "unavailable",
            message: "Mailbox unavailable.",
          });
        const now = yield* Clock.currentTimeMillis;
        return {
          _tag: "read",
          changes: [],
          addresses: [],
          floor: now,
          ownUntil: null,
          cursor: { position: "fixture", at: now },
          more: false,
          gap: null,
        } satisfies AvalonMailChanges;
      }),
    changesSeen: () => Effect.void,
  });
  const start = Effect.fn("ArrivalFeedTest.start")(function* () {
    let tick = Effect.void;
    yield* Layer.build(
      Layer.fresh(ArrivalFeed.liveLayer).pipe(Layer.provide(RoutineModel.layer)),
    ).pipe(
      Effect.provideService(Scheduler.Scheduler, {
        register: <E, R>(_name: string, run: Effect.Effect<void, E, R>) =>
          Effect.context<R>().pipe(
            Effect.map((context) => {
              tick = run.pipe(Effect.provideContext(context), Effect.orDie);
            }),
          ),
      }),
      Effect.provideService(AvalonRefreshObserver, { touch: () => Effect.void }),
      Effect.provide(connections),
    );
    return tick;
  });
  return { sql, add, start, lastOk, open, status, notices, failing, calls };
});

it.effect("a successful read records the last good read, and a restart doesn't reset it", () =>
  Effect.gen(function* () {
    const { add, start, lastOk, failing } = yield* fixture();
    yield* add("Dispatch", "active");
    yield* yield* start();
    assert.strictEqual(yield* lastOk("Dispatch"), NOW);
    yield* TestClock.adjust(2 * MINUTE_MS);
    yield* yield* start();
    assert.strictEqual(yield* lastOk("Dispatch"), NOW);
    failing.add("Dispatch");
    yield* yield* start();
    assert.strictEqual(yield* lastOk("Dispatch"), NOW);
  }).pipe(Effect.provide(services)),
);

it.effect("a company mailbox needing sign-in opens one trouble", () =>
  Effect.gen(function* () {
    const { add, start, open, calls } = yield* fixture();
    yield* add("Dispatch", "needs_sign_in");
    yield* add("Shipping", "needs_sign_in");
    const tick = yield* start();
    yield* tick;
    yield* tick;
    assert.deepStrictEqual(yield* open, [{ connection: "Dispatch", more: 1, since: at }]);
    assert.deepStrictEqual(calls, []);
  }).pipe(Effect.provide(services)),
);

it.effect(
  "a mailbox retry outage appears in status after the longest wait and stays out of chat",
  () =>
    Effect.gen(function* () {
      const { add, start, open, status, notices, failing } = yield* fixture();
      yield* add("Dispatch", "active", { lastOk: NOW - longWait + 1 });
      failing.add("Dispatch");
      const tick = yield* start();
      yield* tick;
      assert.propertyVal(yield* status, "state", "ok");
      yield* TestClock.adjust(2 * MINUTE_MS);
      yield* tick;
      const stopped = yield* status;
      assert.deepInclude(stopped, { state: "failing", action: null });
      yield* TestClock.adjust(MINUTE_MS);
      yield* tick;
      const later = yield* status;
      assert.deepStrictEqual(
        { ...later, checkedAt: stopped?.checkedAt },
        stopped,
        "back-off isn't a good read",
      );
      assert.isAbove(Date.parse(later!.checkedAt), Date.parse(stopped!.checkedAt));
      assert.isEmpty(yield* open);
      assert.isEmpty(yield* notices);
    }).pipe(Effect.provide(services)),
);

it.effect("a person's own mailbox opens none", () =>
  Effect.gen(function* () {
    const { add, start, open, calls } = yield* fixture();
    yield* add("Mine", "needs_sign_in", { person: "rhea" });
    yield* add("Paused", "needs_sign_in", { paused: NOW });
    yield* add("Removed", "needs_sign_in", { removed: NOW });
    yield* add("Dispatch", "needs_sign_in");
    yield* yield* start();
    assert.deepStrictEqual(yield* open, [{ connection: "Dispatch", more: 0, since: at }]);
    assert.deepStrictEqual(calls, []);
  }).pipe(Effect.provide(services)),
);

it.effect("a signed-out mailbox has one card while a retrying mailbox keeps its own status", () =>
  Effect.gen(function* () {
    const { sql, add, start, open, status, notices, failing } = yield* fixture();
    yield* add("Dispatch", "active");
    yield* add("Shipping", "needs_sign_in");
    failing.add("Dispatch");
    const tick = yield* start();
    yield* tick;
    assert.deepStrictEqual(yield* open, [{ connection: "Shipping", more: 0, since: at }]);
    assert.lengthOf(yield* notices, 1);
    assert.deepInclude(yield* status, {
      state: "failing",
      action: "Sign in again in Settings › Connections.",
    });
    yield* sql`UPDATE avalon_connections SET state = 'active' WHERE connection_id = 'Shipping'`;
    yield* tick;
    assert.isEmpty(yield* open);
    assert.deepInclude(yield* status, { state: "failing", action: null });
    failing.clear();
    yield* TestClock.adjust(2 * MINUTE_MS);
    yield* tick;
    assert.isEmpty(yield* open);
    assert.propertyVal(yield* status, "state", "ok");
    assert.lengthOf(yield* notices, 1);
    assert.deepStrictEqual(
      yield* sql`SELECT closed_at IS NOT NULL AS closed FROM avalon_troubles WHERE cause = 'connection'`,
      [{ closed: 1 }],
    );
  }).pipe(Effect.provide(services)),
);
