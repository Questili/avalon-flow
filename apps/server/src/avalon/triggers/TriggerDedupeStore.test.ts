import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import {
  makeTriggerPipeline,
  TriggerDeliveryError,
  type SourceEvent,
} from "../runtime/TriggerPipeline.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import { makeSqlTriggerDedupeStore } from "./TriggerDedupeStore.ts";

const provideDb = Effect.provide(
  Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer()),
);

describe("SqlTriggerDedupeStore", () => {
  it.effect(
    "enforces atomic dedupe, org isolation, critical cap bypass, failure release, and org pause in SQLite",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const orgA = AvalonOrgId.make("org-a");
        const orgB = AvalonOrgId.make("org-b");
        yield* sql`INSERT INTO avalon_orgs VALUES (${orgA}, 'Org A', '1970-01-01'), (${orgB}, 'Org B', '1970-01-01')`;
        yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, time_zone, created_at)
          VALUES (${orgA}, 'owner', 'owner', 'Owner', 'UTC', '1970-01-01')`;
        yield* TestClock.setTime(Date.parse("2026-11-16T10:00:00Z"));

        const dedupeStore = makeSqlTriggerDedupeStore(sql);
        let shouldFail = false;
        const delivered: Array<string> = [];

        const pipeline = makeTriggerPipeline({
          evaluate: (
            event: SourceEvent<{
              readonly itemKey: string;
              readonly priority?: "normal" | "critical";
            }>,
          ) =>
            Effect.succeed({
              recipientId: "owner-1",
              recipientZone: "UTC",
              itemKey: event.payload.itemKey,
              priority: event.payload.priority ?? "normal",
              orgPaused: false,
              body: event.id,
            }),
          dedupeStore,
          isOrgPaused: (orgId) =>
            isOrgPaused(AvalonOrgId.make(orgId)).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          sink: {
            deliver: (event) =>
              Effect.suspend(() => {
                if (shouldFail) {
                  return Effect.fail(
                    new TriggerDeliveryError({
                      eventId: event.id,
                      orgId: event.orgId,
                      reason: "transient",
                    }),
                  );
                }
                delivered.push(`${event.orgId}:${event.id}`);
                return Effect.void;
              }),
          },
        });

        const baseEvent = (
          id: string,
          orgId: string,
          dedupeKey: string,
          itemKey: string,
          priority: "normal" | "critical" = "normal",
        ): SourceEvent<{
          readonly itemKey: string;
          readonly priority?: "normal" | "critical";
        }> => ({
          id,
          orgId,
          kind: "schedule",
          dedupeKey,
          occurredAtMs: Date.parse("2026-11-16T10:00:00Z"),
          payload: { itemKey, priority },
        });

        // 1. Normal delivery claims both dedupeKey and daily deliveryKey.
        const first = yield* pipeline.process(baseEvent("e1", orgA, "k1", "item:1"));
        assert.strictEqual(first.status, "delivered");
        assert.isTrue(yield* dedupeStore.isClaimed!(orgA, "k1"));

        // 2. Duplicate dedupeKey in same org is deduped.
        const dup = yield* pipeline.process(baseEvent("e2", orgA, "k1", "item:1"));
        assert.strictEqual(dup.status, "deduped");

        // 3. Different dedupeKey for same (recipient, item, day) is blocked by daily deliveryKey.
        const dailyCap = yield* pipeline.process(baseEvent("e3", orgA, "k2", "item:1"));
        assert.strictEqual(dailyCap.status, "deduped");
        // Failed daily-cap claim must NOT leave k2 claimed in avalon_trigger_fires.
        assert.isFalse(yield* dedupeStore.isClaimed!(orgA, "k2"));

        // 4. Critical alert on the same item & day bypasses daily cap, while exact retry is deduped.
        const crit1 = yield* pipeline.process(
          baseEvent("e4", orgA, "k-crit-1", "item:1", "critical"),
        );
        assert.strictEqual(crit1.status, "delivered");
        const crit2 = yield* pipeline.process(
          baseEvent("e5", orgA, "k-crit-2", "item:1", "critical"),
        );
        assert.strictEqual(crit2.status, "delivered");
        const critDup = yield* pipeline.process(
          baseEvent("e6", orgA, "k-crit-1", "item:1", "critical"),
        );
        assert.strictEqual(critDup.status, "deduped");

        // 5. Org isolation: same dedupeKey & itemKey in orgB delivers independently.
        const otherOrg = yield* pipeline.process(baseEvent("e7", orgB, "k1", "item:1"));
        assert.strictEqual(otherOrg.status, "delivered");

        // 6. Typed sink failure releases the SQL claim so retry succeeds.
        shouldFail = true;
        const failed = yield* Effect.flip(
          pipeline.process(baseEvent("e8", orgA, "k-flaky", "item:flaky")),
        );
        assert.instanceOf(failed, TriggerDeliveryError);
        assert.isFalse(yield* dedupeStore.isClaimed!(orgA, "k-flaky"));

        shouldFail = false;
        const retried = yield* pipeline.process(baseEvent("e8", orgA, "k-flaky", "item:flaky"));
        assert.strictEqual(retried.status, "delivered");

        // 7. Authoritative org pause via avalon_org_state holds normal alerts and lets critical through.
        yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
          VALUES (${orgA}, 1, ${Date.parse("2026-11-16T10:00:00Z")}, 'owner')`;
        const held = yield* pipeline.process(baseEvent("e9", orgA, "k-paused", "item:paused"));
        assert.strictEqual(held.status, "held_paused");
        const critWhilePaused = yield* pipeline.process(
          baseEvent("e10", orgA, "k-paused-crit", "item:paused", "critical"),
        );
        assert.strictEqual(critWhilePaused.status, "delivered");

        assert.deepStrictEqual(delivered, [
          "org-a:e1",
          "org-a:e4",
          "org-a:e5",
          "org-b:e7",
          "org-a:e8",
          "org-a:e10",
        ]);
      }).pipe(provideDb),
  );

  it.effect(
    "rolls back both avalon_trigger_fires claim and state write atomically when sink defects inside sql.withTransaction",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const orgId = AvalonOrgId.make("org-tx");
        yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Org Tx', '1970-01-01')`;
        yield* TestClock.setTime(Date.parse("2026-11-16T10:00:00Z"));
        yield* sql`CREATE TABLE IF NOT EXISTS _test_deliveries (id TEXT PRIMARY KEY)`;

        const dedupeStore = makeSqlTriggerDedupeStore(sql);
        let crash = true;
        const pipeline = makeTriggerPipeline({
          evaluate: (event: SourceEvent<string>) =>
            Effect.succeed({
              recipientId: "owner-1",
              recipientZone: "UTC",
              itemKey: event.payload,
              priority: "normal" as const,
              orgPaused: false,
              body: event.payload,
            }),
          dedupeStore,
          sink: {
            deliver: (event) =>
              Effect.gen(function* () {
                yield* sql`INSERT INTO _test_deliveries (id) VALUES (${event.id})`;
                if (crash) return yield* Effect.die(new Error("simulated sink crash"));
              }),
          },
        });

        const event: SourceEvent<string> = {
          id: "ev-defect",
          orgId,
          kind: "schedule",
          dedupeKey: "tx-atomic:1",
          occurredAtMs: Date.parse("2026-11-16T10:00:00Z"),
          payload: "item:tx-1",
        };

        const failedExit = yield* Effect.exit(sql.withTransaction(pipeline.process(event)));
        assert.isTrue(failedExit._tag === "Failure");
        // Both the dedupe claim AND the state write must have rolled back together.
        assert.isFalse(yield* dedupeStore.isClaimed!(orgId, "tx-atomic:1"));
        const rowsAfterCrash = yield* sql`SELECT id FROM _test_deliveries`;
        assert.strictEqual(rowsAfterCrash.length, 0);

        // Retry after recovery succeeds cleanly without being stranded behind an orphaned claim.
        crash = false;
        const recovered = yield* sql.withTransaction(pipeline.process(event));
        assert.strictEqual(recovered.status, "delivered");
        assert.isTrue(yield* dedupeStore.isClaimed!(orgId, "tx-atomic:1"));
        const rowsAfterRetry = yield* sql`SELECT id FROM _test_deliveries`;
        assert.strictEqual(rowsAfterRetry.length, 1);
      }).pipe(provideDb),
  );
});
