// oxlint-disable effecttsgo/global-date -- fixed invented dates.
// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  type AvalonPulseEvent,
  avalonPulseApply,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as ArrivalStore from "../arrivals/ArrivalStore.ts";
import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as AvalonImport from "../work/AvalonImport.ts";
import { readOnlyStream } from "../readRpcs.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as Work from "../work/ownerWork.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import * as Pulse from "./people.ts";

// Invented org, people and tasks only.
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
const layerOn = <E, R>(database: Layer.Layer<SqlClient.SqlClient, E, R>) =>
  AvalonImport.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(AvalonRecords.layer, identity, gate)),
    Layer.provideMerge(RefreshHub.layer),
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(database),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-pulse-people-" })),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  );
const testLayer = layerOn(makeMigratedSqliteLayer());
// A file database, so the reader pool runs as it does on a host: in memory there is one connection.
const fileLayer = layerOn(makeMigratedSqliteLayer({ storage: "file" }));

const lateTask = (source: string, title: string) => ({
  entry: { source, list: "work", title, state: "open", due: day(-2), createdAt: day(-5) },
});
const importTasks = (batch: string, entries: ReadonlyArray<unknown>) =>
  Effect.gen(function* () {
    const lines = [
      { format: "avalon-import", version: 1, batch, source: "pulse people" },
      ...entries,
    ];
    yield* (yield* AvalonImport.AvalonImport).apply(
      orgId,
      ownerId,
      Stream.fromIterable(lines.map((line) => JSON.stringify(line))),
    );
  });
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
  // The owner's own task is late: on a co-owner's Needs attention, not a member's.
  yield* importTasks("pulse-people", [lateTask("t1", "Invented: send the venue the floor plan")]);
});
const page = { orgId, includeHandled: true, limit: 8 } as const;
const watch = (personId: AvalonPersonId, onReader = false) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<AvalonPulseEvent>();
    const stream = Pulse.subscribe(as(personId), page);
    yield* (onReader ? readOnlyStream(stream) : stream).pipe(
      Stream.runForEach((event) => Queue.offer(events, event)),
      Effect.forkScoped,
    );
    const first = yield* Queue.take(events);
    if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first page."));
    let held = first.read;
    /** The next change, folded onto the page held, beside a fresh read. */
    const next = Effect.gen(function* () {
      const change = yield* Queue.take(events);
      if (change._tag !== "changed") return yield* Effect.die(new Error("No change."));
      held = avalonPulseApply(held, change);
      const fresh = yield* Pulse.read(as(personId), page);
      return { folded: { ...held, asOf: fresh.asOf }, fresh };
    });
    return { first: first.read, next };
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
        Pulse.read(as(id), { orgId, acceptSenses: ["mail_gap"] }).pipe(
          Effect.map(({ facts }) => facts.find((fact) => fact.sense === "mail_gap")),
        );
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

it.effect(
  "an owner's second screen follows snooze and Undo without lifting a legacy company hold",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* seed;
        const record = AvalonRecordKey.make("W-1");
        const screen = yield* watch(ownerId);
        yield* Pulse.aside(as(ownerId), { orgId, record, action: "set", until: day(1) });
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        const held = yield* screen.next;
        assert.deepStrictEqual<unknown>(held.folded, held.fresh);
        assert.strictEqual(held.folded.outline?.open, 0);
        assert.strictEqual(held.folded.setAside?.[0]?.liftable, true);
        yield* AvalonPulse.aside({
          orgId,
          at: NOW,
          viewer: { _tag: "owner" },
          by: { _tag: "person", personId: ownerId },
          recordKey: record,
          action: "set",
          until: null,
          note: null,
          holding: { _tag: "may", forPersonId: null, onWordOf: null },
        });
        const undo = Pulse.aside(as(ownerId), { orgId, record, action: "lift" });
        yield* undo;
        yield* undo;
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        const legacy = yield* screen.next;
        assert.deepStrictEqual<unknown>(legacy.folded, legacy.fresh);
        assert.strictEqual(legacy.folded.outline?.open, 0);
        assert.lengthOf(legacy.folded.setAside!, 1);
        assert.include(legacy.folded.setAside?.[0], { mine: false, until: null, liftable: false });
        assert.strictEqual((yield* Pulse.read(as(coraId), page)).outline?.open, 0);
        assert.isTrue(legacy.folded.setAside?.[0]?.canResumeTeam);
        yield* Pulse.aside(as(coraId), { orgId, record, action: "resume_team" });
        assert.strictEqual((yield* Pulse.read(as(ownerId), page)).setAside?.length ?? 0, 0);
        assert.isAbove((yield* Pulse.read(as(coraId), page)).outline!.open, 0);
      }),
    ).pipe(Effect.provide(testLayer)),
);

it.effect("a co-owner made a member mid-stream has her Needs attention moved to a member's", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* AvalonPulse.tick(orgId, NOW);
      yield* Pulse.aside(as(coraId), { orgId, record: AvalonRecordKey.make("W-1"), action: "set" });
      const screen = yield* watch(coraId);
      assert.lengthOf(screen.first.setAside!, 1);
      assert.isAbove(screen.first.facts.length, 0, "the owner's task as a co-owner sees it");

      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${coraId}`;
      yield* (yield* AvalonRecords.AvalonRecords).peopleMoved(orgId, [coraId]);
      const { folded, fresh } = yield* screen.next;
      assert.deepStrictEqual<unknown>(folded, { ...fresh, setAside: [] });
      assert.strictEqual(fresh.setAside, undefined);
      assert.strictEqual(folded.facts.length, 0, "a member is shown none of the owner's tasks");
    }),
  ).pipe(Effect.provide(testLayer)),
);

it.effect("a screen the pulse moves shows its tick's facts, never an older tick's", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* AvalonPulse.tick(orgId, NOW - 60_000);
      // Late since that tick: the screen opened after it shows it.
      yield* importTasks("pulse-people-2", [lateTask("t2", "Invented: book the caterer")]);
      const screen = yield* watch(ownerId);
      assert.strictEqual(screen.first.facts.length, 2);

      // Its page moves with no tick since: the older tick's facts would drop the second task.
      yield* sql`UPDATE avalon_pulse_facts SET handled_by_kind = 'person', handled_by_id = ${ownerId},
        handled_at = ${NOW} WHERE org_id = ${orgId}`;
      yield* (yield* RefreshHub.AvalonRefreshObserver).touch(orgId, "pulse");
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      const handled = yield* screen.next;
      assert.deepStrictEqual<unknown>(handled.folded, handled.fresh);
      assert.strictEqual(handled.folded.facts.length, 2);

      yield* importTasks("pulse-people-3", [lateTask("t3", "Invented: print the menus")]);
      yield* AvalonPulse.tick(orgId, NOW);
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      const ticked = yield* screen.next;
      assert.deepStrictEqual<unknown>(ticked.folded, ticked.fresh);
      assert.strictEqual(ticked.folded.facts.length, 3);
    }),
  ).pipe(Effect.provide(testLayer)),
);

it.effect("Tasks' Needs you count rides the stream that asks for it and moves with Work", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* seed;
      yield* AvalonPulse.tick(orgId, NOW);
      const events = yield* Queue.unbounded<AvalonPulseEvent>();
      const clock = yield* Clock.Clock;
      const scheduled = yield* Deferred.make<void>();
      yield* Pulse.subscribe(as(ownerId), { ...page, tasksNeedsYou: true }).pipe(
        Stream.runForEach((event) => Queue.offer(events, event)),
        Effect.provideService(Clock.Clock, {
          ...clock,
          sleep: (duration) =>
            Duration.equals(duration, Pulse.AVALON_PULSE_SETTLE)
              ? clock.sleep(duration).pipe(
                  Effect.forkChild({ startImmediately: true }),
                  Effect.tap(() => Deferred.succeed(scheduled, undefined)),
                  Effect.flatMap(Fiber.join),
                )
              : clock.sleep(duration),
        }),
        Effect.forkScoped,
      );
      // The Tasks screen's own count, as its Needs you heading reads it.
      const tasksScreen = Work.list(as(ownerId), { orgId, open: true, byMove: true }).pipe(
        Effect.map((one) => one.counts?.needsYou),
      );
      const first = yield* Queue.take(events);
      if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first page."));
      assert.strictEqual(first.read.tasksNeedsYou, yield* tasksScreen);

      // A task late for the owner moves the count with no pulse tick, and only the count.
      yield* importTasks("pulse-people-count", [lateTask("t2", "Invented: book the caterer")]);
      yield* Deferred.await(scheduled);
      yield* TestClock.adjust(Pulse.AVALON_PULSE_SETTLE);
      const change = yield* Queue.take(events);
      if (change._tag !== "changed") return yield* Effect.die(new Error("No change."));
      assert.deepStrictEqual([change.updated, change.removed], [[], []]);
      const folded = avalonPulseApply(first.read, change).tasksNeedsYou;
      assert.strictEqual(folded, yield* tasksScreen);
      assert.strictEqual(folded, (first.read.tasksNeedsYou ?? 0) + 1);
      yield* Pulse.aside(as(ownerId), {
        orgId,
        record: AvalonRecordKey.make("W-1"),
        action: "set",
        until: day(1),
      });
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      const paused = yield* Queue.take(events);
      if (paused._tag !== "changed") return yield* Effect.die(new Error("No snooze."));
      assert.strictEqual(paused.tasksNeedsYou, folded! - 1);
      assert.strictEqual(yield* tasksScreen, folded, "the task itself stays put");
      yield* TestClock.setTime(NOW + 86_400_000);
      yield* AvalonPulse.tick(orgId, NOW + 86_400_000);
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      const returned = yield* Queue.take(events);
      if (returned._tag !== "changed") return yield* Effect.die(new Error("No expiry."));
      assert.strictEqual(returned.tasksNeedsYou, folded);
      assert.deepStrictEqual(returned.setAside, []);
      // A stream that didn't ask is sent no count.
      const plain = Option.getOrThrow(yield* Stream.runHead(Pulse.subscribe(as(ownerId), page)));
      assert.notProperty(plain._tag === "snapshot" ? plain.read : plain, "tasksNeedsYou");
    }),
  ).pipe(Effect.provide(testLayer)),
);

// k3's scratch harness saw the tick never finish at 10,000 entries with four screens open.
it.effect("a tick at ten thousand entries finishes with four Needs attention streams open", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      // Ten thousand open tasks copied from the imported one in one statement; one in 25 late, under the senses' cap.
      const columns = (yield* sql<{
        name: string;
      }>`SELECT name FROM pragma_table_info('avalon_records')
        ORDER BY cid`).map((row) => row.name);
      const copied: Record<string, string> = {
        record_id: "'bulk-' || n",
        key: "'W-' || (n + 100)",
        origin_key: "'bulk:' || n",
        title: "'Invented: bulk task ' || n",
        due_at: `CASE WHEN n % 25 = 0 THEN ${NOW - 2 * 86_400_000} ELSE ${NOW + 30 * 86_400_000} END`,
      };
      yield* sql.unsafe(
        `WITH RECURSIVE bulk(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM bulk
          WHERE n < 10000)
        INSERT INTO avalon_records (${columns.join(", ")})
        SELECT ${columns.map((name) => copied[name] ?? `t.${name}`).join(", ")}
        FROM bulk, avalon_records t WHERE t.org_id = ? AND t.origin_key = (SELECT origin_key
          FROM avalon_records WHERE org_id = ? ORDER BY created_at LIMIT 1)`,
        [orgId, orgId],
      );
      yield* sql`UPDATE avalon_registers SET next_number = 20000 WHERE org_id = ${orgId}
        AND register_id = (SELECT register_id FROM avalon_records WHERE org_id = ${orgId}
          AND record_id = 'bulk-1')`;
      const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_records
        WHERE org_id = ${orgId}`;
      assert.strictEqual(count!.n, 10_001);
      const before = yield* AvalonPulse.tick(orgId, NOW - 60_000);
      assert.isAtLeast(before.facts, 400);
      // As the RPC boundary serves them: on the reader pool.
      const screens = yield* Effect.forEach([ownerId, ownerId, coraId, coraId], (personId) =>
        watch(personId, true),
      );
      const shown = screens[0]!.first.total;
      assert.isAtLeast(shown, 400);
      for (const screen of screens) assert.strictEqual(screen.first.total, shown);

      yield* importTasks("pulse-streams", [lateTask("t2", "Invented: book the caterer")]);
      const ticked = yield* AvalonPulse.tick(orgId, NOW);
      assert.strictEqual(ticked.facts, before.facts + 1);
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      for (const screen of screens) {
        const { folded, fresh } = yield* screen.next;
        assert.deepStrictEqual<unknown>(folded, fresh);
        assert.strictEqual(folded.total, shown + 1);
      }
    }),
  ).pipe(Effect.provide(fileLayer)),
);
