import { assert, it } from "@effect/vitest";
import { KinAgentId, KinOrgId, KinQualityDailyResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { DAY_MS } from "../durations.ts";
import { ownerOnlyWakeup } from "../lead/Audience.testkit.ts";
import * as KinRetention from "../persistence/KinRetention.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { KinSealed } from "../replay/sealed.ts";
import * as QualityDaily from "./qualityDaily.ts";

const orgId = KinOrgId.make("tidewater");
const other = KinOrgId.make("another");
const localDate = "2026-11-01";
const from = Date.parse("2026-11-01T04:00:00Z");
const until = Date.parse("2026-11-02T05:00:00Z");
const encode = Schema.encodeEffect(KinQualityDailyResult);
const record = QualityDaily.recordQualityEvent;
const services = QualityDaily.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

it.effect(
  "counts only this org's events in the owner's 25-hour day, including repeated tells per recipient",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const quality = yield* QualityDaily.KinQualityDaily;
      for (const [org, id, at] of [
        [orgId, "early", from - 1],
        [orgId, "first", from],
        [orgId, "last", until - 1],
        [orgId, "tomorrow", until],
        [other, "foreign", from],
      ] as const) {
        yield* ownerOnlyWakeup({ orgId: org, agentId: KinAgentId.make(org), wakeupId: id });
        yield* sql`UPDATE kin_wakeups SET started_at = ${at}, ending = ${id === "last" ? null : "skipped"}
        WHERE org_id = ${org} AND wakeup_id = ${id}`;
        yield* sql`INSERT INTO kin_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
        VALUES (${org}, 'owner', 'invoice', ${id}, '', ${at})`;
        yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id)
        VALUES (${at}, 'session.outside', 'test', 'owner', ${org})`;
        yield* TestClock.setTime(at);
        yield* record(org, "unread_checkin_backoff", true);
      }
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'America/New_York', '08:00', '18:00',
      '02:00', 0, 1, '09:00', '{}')`;
      yield* sql`INSERT INTO kin_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${orgId}, 'mate', 'invoice', 'third', '', ${from})`;
      for (const rule of ["tool.outside", "tool.outside_work", "level.outside_ask", "role"])
        yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id)
        VALUES (${from}, ${rule}, 'test', 'owner', ${orgId})`;
      yield* sql`INSERT INTO kin_dream_runs
      (org_id, owner_date, dream_id, full, status, branch, head, material_from, material_until, started_at, ended_at)
      VALUES (${orgId}, '2026-10-31', 'a', 0, 'succeeded', 'a', 'head', 0, 1, ${from - 1}, ${from}),
        (${orgId}, '2026-11-01', 'b', 0, 'failed', 'b', NULL, 0, 1, ${from}, ${until - 1}),
        (${orgId}, '2026-11-02', 'c', 0, 'running', 'c', NULL, 0, 1, ${from}, NULL)`;
      yield* TestClock.setTime(until - 1);
      yield* record(orgId, "checkin_duplicate", false);
      yield* record(orgId, "dream_settled", true, { landed: 7, dropped: 2 });
      yield* record(orgId, "dream_settled", true, { landed: 1, dropped: 0 });
      for (const ok of [true, true, false])
        yield* record(orgId, "coding_key_tool", ok, { tool: "list_people", ok });
      const result = yield* quality.day({ orgId });
      assert.deepStrictEqual(yield* encode(result), {
        localDate,
        totalWakeups: 2,
        skippedWakeups: 1,
        skippedWakeupRate: 0.5,
        outsideTaintBlocks: 5,
        outsideTaintBlockRate: 2.5,
        checkinDuplicates: 1,
        repeatTells: 1,
        totalTells: 3,
        duplicateBriefRate: 0.5,
        unreadCheckinBackoffs: 2,
        succeeded: 1,
        totalRuns: 2,
        dreamSuccessRate: 0.5,
        landedItems: 8,
        droppedItems: 2,
        dreamItemDropRate: 0.2,
        totalCalls: 3,
        erroredCalls: 1,
        codingKeyToolErrorRate: 1 / 3,
      });
      assert.include(yield* quality.day({ orgId, localDate: "2026-11-03" }), {
        skippedWakeupRate: null,
        outsideTaintBlockRate: null,
        duplicateBriefRate: null,
        dreamSuccessRate: null,
        dreamItemDropRate: null,
        codingKeyToolErrorRate: null,
        unreadCheckinBackoffs: 0,
      });
    }).pipe(Effect.provide(services)),
);

it.effect("events skip sealed replays, expire after 30 days and cannot fail the operation", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const write = record(orgId, "checkin_duplicate", false);
    yield* TestClock.setTime(from - 1);
    yield* write;
    yield* TestClock.setTime(from);
    yield* write;
    yield* write.pipe(Effect.provideService(KinSealed, { takenAt: from }));
    yield* TestClock.setTime(from + 30 * DAY_MS);
    yield* KinRetention.prune();
    assert.deepStrictEqual(yield* sql`SELECT at FROM kin_quality_events`, [{ at: from }]);
    yield* sql`DROP TABLE kin_quality_events`;
    const warnings: unknown[] = [];
    const logger = Logger.make(({ message }) => {
      warnings.push(message);
    });
    yield* write.pipe(Effect.provide(Logger.layer([logger])));
    assert.lengthOf(warnings, 1);
  }).pipe(Effect.provide(services)),
);
