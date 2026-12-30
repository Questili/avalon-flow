// oxlint-disable effecttsgo/global-date -- fixed invented dates.
// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as ArrivalStore from "../arrivals/ArrivalStore.ts";
import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import * as Pulse from "./people.ts";

// Invented org and people only.
const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("owner");
const coraId = AvalonPersonId.make("cora");
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const day = (offset: number) => new Date(NOW + offset * 86_400_000).toISOString().slice(0, 10);
const as = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId, personId },
];

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: ownerId },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
const testLayer = Layer.mergeAll(identity, gate).pipe(
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-pulse-people-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', '2026-01-01')`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief,
      evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check,
      quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access] of [
    [ownerId, "owner"],
    [coraId, "co_owner"],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
        access, sees_docs, sees_clients)
      VALUES (${person}, ${orgId}, ${person}, ${person}, '2026-01-01', ${access}, 1, 1)`;
  yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('session-cora', ${orgId}, ${coraId}, 0)`;
});

it.effect(
  "a dated Later without a record survives a new read and does not overwrite anyone else's",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
        url_host, auth, reach, state, created_at, updated_at)
      VALUES (${orgId}, 'company', ${MAIL_PRESETS[0]!}, 'Company mail', 'builtin', 'mail.example',
        'oauth', 'closed', 'active', 1, 1)`;
      yield* ArrivalStore.gap(orgId, "company", { from: NOW - 3_600_000, to: NOW }, "Mail gap");
      const read = (id: AvalonPersonId) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis;
          const result = yield* AvalonPulse.read({
            orgId,
            at,
            viewer: { _tag: "owner" },
            personId: id,
            includeHandled: false,
          });
          return result.facts.find((fact) => fact.sense === "mail_gap");
        });
      const factKey = (yield* read(ownerId))!.key;
      const later = (id: AvalonPersonId, offset: number) =>
        Pulse.handle(as(id), { orgId, factKey, action: "got_it", until: day(offset) });
      yield* later(ownerId, 2);
      assert.isUndefined(yield* read(ownerId));
      assert.isDefined(yield* read(coraId));
      yield* later(coraId, 1);
      yield* Pulse.handle(as(ownerId), { orgId, factKey, action: "undo" });
      assert.isDefined(yield* read(ownerId));
      assert.isUndefined(yield* read(coraId));
      yield* TestClock.setTime(NOW + 86_400_000);
      assert.isDefined(yield* read(coraId));

      // A stale second screen can dismiss a fact while a personal Later is in force.
      for (const by of [coraId, ownerId]) {
        const personal = yield* later(ownerId, 3);
        yield* Pulse.handle(as(by), { orgId, factKey, action: "not_a_problem" });
        const undo = Pulse.handle(as(ownerId), {
          orgId,
          factKey,
          action: "undo",
          undoHandled: personal.handled!,
        });
        const dismissed = yield* undo;
        yield* undo;
        if (by === coraId) yield* Pulse.handle(as(ownerId), { orgId, factKey, action: "undo" });
        assert.isUndefined(yield* read(by));
        yield* Pulse.handle(as(ownerId), {
          orgId,
          factKey,
          action: "undo",
          undoHandled: dismissed.handled!,
        });
        assert.isDefined(yield* read(by));
      }
    }).pipe(Effect.provide(testLayer)),
);
