import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  makeInMemoryDedupeStore,
  makeTriggerPipeline,
  MAX_BATCH_SIZE,
  TriggerBatchError,
  TriggerDeliveryError,
  TriggerPipeline,
  type EvaluatedNotification,
  type SourceEvent,
} from "./TriggerPipeline.ts";

const at = (iso: string) => Date.parse(iso);
const toIso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

interface TestPayload {
  readonly subject: string;
  readonly itemKey?: string | undefined;
  readonly priority?: "low" | "normal" | "urgent" | "critical" | undefined;
  readonly skip?: boolean | undefined;
  readonly orgPaused?: boolean | undefined;
  readonly zone?: string | undefined;
  readonly quietHours?: { readonly from: string; readonly to: string } | undefined;
  readonly failDelivery?: boolean | undefined;
}

const makeEvent = (
  overrides: Partial<SourceEvent<TestPayload>> = {},
): SourceEvent<TestPayload> => ({
  id: overrides.id ?? "evt-1",
  orgId: overrides.orgId ?? "org-1",
  kind: overrides.kind ?? "schedule",
  dedupeKey: overrides.dedupeKey ?? "morning-brief:2026-11-16",
  occurredAtMs: overrides.occurredAtMs ?? at("2026-11-16T10:00:00Z"),
  payload: overrides.payload ?? { subject: "Morning brief" },
});

const defaultEvaluate = (
  event: SourceEvent<TestPayload>,
): Effect.Effect<EvaluatedNotification<string> | undefined> =>
  Effect.succeed(
    event.payload.skip
      ? undefined
      : {
          recipientId: "owner-1",
          recipientZone: event.payload.zone ?? "UTC",
          itemKey: event.payload.itemKey ?? event.dedupeKey,
          priority: event.payload.priority ?? "normal",
          quietHours: event.payload.quietHours,
          orgPaused: event.payload.orgPaused ?? false,
          body: `${event.kind}: ${event.payload.subject}`,
        },
  );

describe("TriggerPipeline", () => {
  it.effect(
    "enforces atomic dedupe under concurrent calls for same dedupeKey or same deliveryKey",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(at("2026-11-16T10:00:00Z"));
        const dedupeStore = yield* makeInMemoryDedupeStore();
        const delivered: Array<{ readonly eventId: string; readonly deliveryKey: string }> = [];

        const pipeline = makeTriggerPipeline({
          evaluate: defaultEvaluate,
          dedupeStore,
          sink: {
            deliver: (event, _notification, _atMs, deliveryKey) =>
              Effect.gen(function* () {
                yield* Effect.yieldNow;
                delivered.push({ eventId: event.id, deliveryKey });
              }),
          },
        });

        // Concurrent calls with the exact same (orgId, dedupeKey) -> exactly 1 delivery.
        const sameDedupeOutcomes = yield* Effect.all(
          [
            pipeline.process(makeEvent({ id: "evt-a", dedupeKey: "same-key" })),
            pipeline.process(makeEvent({ id: "evt-b", dedupeKey: "same-key" })),
            pipeline.process(makeEvent({ id: "evt-c", dedupeKey: "same-key" })),
          ],
          { concurrency: "unbounded" },
        );

        assert.strictEqual(sameDedupeOutcomes.filter((o) => o.status === "delivered").length, 1);
        assert.strictEqual(sameDedupeOutcomes.filter((o) => o.status === "deduped").length, 2);
        assert.strictEqual(delivered.length, 1);

        // Concurrent calls with DIFFERENT dedupeKeys for the same (recipient, item, day) -> exactly 1 delivery.
        const sameItemOutcomes = yield* Effect.all(
          [
            pipeline.process(
              makeEvent({
                id: "evt-item-1",
                dedupeKey: "source-a:invoice-42",
                payload: { subject: "Invoice 42", itemKey: "invoice:42" },
              }),
            ),
            pipeline.process(
              makeEvent({
                id: "evt-item-2",
                dedupeKey: "source-b:invoice-42",
                payload: { subject: "Invoice 42", itemKey: "invoice:42" },
              }),
            ),
          ],
          { concurrency: "unbounded" },
        );

        assert.strictEqual(sameItemOutcomes.filter((o) => o.status === "delivered").length, 1);
        assert.strictEqual(sameItemOutcomes.filter((o) => o.status === "deduped").length, 1);
        assert.strictEqual(delivered.length, 2);
      }),
  );

  it.effect("isolates dedupe keys across organizations", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at("2026-11-16T10:00:00Z"));
      const dedupeStore = yield* makeInMemoryDedupeStore();
      const deliveredOrgs: Array<string> = [];

      const pipeline = makeTriggerPipeline({
        evaluate: defaultEvaluate,
        dedupeStore,
        sink: {
          deliver: (event) =>
            Effect.sync(() => {
              deliveredOrgs.push(event.orgId);
            }),
        },
      });

      const orgA = yield* pipeline.process(
        makeEvent({ id: "evt-org-a", orgId: "org-a", dedupeKey: "shared-key" }),
      );
      const orgB = yield* pipeline.process(
        makeEvent({ id: "evt-org-b", orgId: "org-b", dedupeKey: "shared-key" }),
      );

      assert.strictEqual(orgA.status, "delivered");
      assert.strictEqual(orgB.status, "delivered");
      assert.deepStrictEqual(deliveredOrgs, ["org-a", "org-b"]);
    }),
  );

  it.effect(
    "delivers once during downtime catch-up and isolates invalid zones and failures per event",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(at("2026-11-16T14:00:00Z"));
        const dedupeStore = yield* makeInMemoryDedupeStore();
        const delivered: Array<string> = [];

        const pipeline = makeTriggerPipeline({
          evaluate: defaultEvaluate,
          dedupeStore,
          sink: {
            deliver: (event, notification) =>
              event.payload.failDelivery
                ? Effect.fail(
                    new TriggerDeliveryError({
                      eventId: event.id,
                      orgId: event.orgId,
                      reason: "boom",
                    }),
                  )
                : Effect.sync(() => {
                    delivered.push(notification.body);
                  }),
          },
        });

        const catchUpBatch: ReadonlyArray<SourceEvent<TestPayload>> = [
          makeEvent({
            id: "e-bad-zone",
            kind: "mail",
            dedupeKey: "mail:bad-zone",
            payload: { subject: "Bad zone", zone: "Mars/Base" },
          }),
          makeEvent({
            id: "e1",
            kind: "mail",
            dedupeKey: "mail:thread-42",
            occurredAtMs: at("2026-11-16T11:00:00Z"),
            payload: { subject: "Client reply" },
          }),
          makeEvent({
            id: "e2",
            kind: "mail",
            dedupeKey: "mail:thread-42",
            occurredAtMs: at("2026-11-16T11:05:00Z"),
            payload: { subject: "Client reply (redelivery)" },
          }),
          makeEvent({
            id: "e-fail",
            kind: "github",
            dedupeKey: "gh:pr-fail",
            payload: { subject: "Transient failure", failDelivery: true },
          }),
          makeEvent({
            id: "e3",
            kind: "github",
            dedupeKey: "gh:pr-99:ready",
            occurredAtMs: at("2026-11-16T12:00:00Z"),
            payload: { subject: "PR 99 ready" },
          }),
          makeEvent({
            id: "e4",
            kind: "watchdog",
            dedupeKey: "watchdog:noop",
            occurredAtMs: at("2026-11-16T12:30:00Z"),
            payload: { subject: "Healthy", skip: true },
          }),
          makeEvent({
            id: "e5",
            kind: "record_change",
            dedupeKey: "record:inv-7",
            occurredAtMs: at("2026-11-16T13:00:00Z"),
            payload: { subject: "Invoice paid", orgPaused: true },
          }),
        ];

        const outcomes = yield* pipeline.processBatch(catchUpBatch);

        assert.deepStrictEqual(
          outcomes.map((o) => o.status),
          ["skipped", "delivered", "deduped", "failed", "delivered", "skipped", "held_paused"],
        );
        if (outcomes[0]?.status === "skipped") {
          assert.strictEqual(outcomes[0].reason, "invalid_zone");
        }
        assert.deepStrictEqual(delivered, ["mail: Client reply", "github: PR 99 ready"]);

        // Rejects batches larger than MAX_BATCH_SIZE with TriggerBatchError.
        const oversized = Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) =>
          makeEvent({ id: `evt-${i}`, dedupeKey: `k-${i}` }),
        );
        const batchErr = yield* Effect.flip(pipeline.processBatch(oversized));
        assert.instanceOf(batchErr, TriggerBatchError);
        assert.strictEqual(batchErr.batchSize, MAX_BATCH_SIZE + 1);
      }),
  );

  it.effect("defers quiet-hours notifications with exact deliverAtMs and delivers once awake", () =>
    Effect.gen(function* () {
      // 2026-11-16T18:00:00Z = 23:30 Asia/Kolkata (inside 22:00-08:00 quiet hours)
      yield* TestClock.setTime(at("2026-11-16T18:00:00Z"));
      const dedupeStore = yield* makeInMemoryDedupeStore();
      const delivered: Array<string> = [];
      const deferred: Array<number> = [];

      const pipeline = makeTriggerPipeline({
        evaluate: defaultEvaluate,
        dedupeStore,
        sink: {
          deliver: (_event, notification) =>
            Effect.sync(() => {
              delivered.push(notification.body);
            }),
          defer: (_event, _notification, deliverAtMs) =>
            Effect.sync(() => {
              deferred.push(deliverAtMs);
            }),
        },
      });

      const quietEvent = makeEvent({
        id: "evt-quiet",
        kind: "deferral",
        dedupeKey: "nudge:invoice-8",
        payload: {
          subject: "Follow up on invoice 8",
          zone: "Asia/Kolkata",
          quietHours: { from: "22:00", to: "08:00" },
        },
      });

      const first = yield* pipeline.process(quietEvent);
      assert.strictEqual(first.status, "deferred");
      if (first.status === "deferred") {
        assert.strictEqual(toIso(first.deliverAtMs), "2026-11-17T02:30:00.000Z");
        assert.deepStrictEqual(deferred, [first.deliverAtMs]);

        // Advance clock to exact deliverAtMs; since deferral did not claim dedupe, it now delivers.
        yield* TestClock.setTime(first.deliverAtMs);
      }

      const awake = yield* pipeline.process(quietEvent);
      assert.strictEqual(awake.status, "delivered");
      assert.deepStrictEqual(delivered, ["deferral: Follow up on invoice 8"]);

      // A third firing after actual delivery is deduped.
      const duplicate = yield* pipeline.process(quietEvent);
      assert.strictEqual(duplicate.status, "deduped");
    }),
  );

  it.effect("enforces isOrgPaused even when a rule omits orgPaused", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at("2026-11-16T10:00:00Z"));
      const dedupeStore = yield* makeInMemoryDedupeStore();
      const delivered: Array<string> = [];

      const pipeline = makeTriggerPipeline({
        evaluate: defaultEvaluate,
        dedupeStore,
        isOrgPaused: (orgId) => Effect.succeed(orgId === "org-paused"),
        sink: {
          deliver: (_event, notification) =>
            Effect.sync(() => {
              delivered.push(notification.body);
            }),
        },
      });

      const outcome = yield* pipeline.process(
        makeEvent({
          id: "evt-paused",
          orgId: "org-paused",
          dedupeKey: "paused:1",
          payload: { subject: "Rule forgot orgPaused", orgPaused: false },
        }),
      );

      assert.strictEqual(outcome.status, "held_paused");
      assert.deepStrictEqual(delivered, []);
    }),
  );

  it.effect("releases claim on typed delivery failure so retry succeeds", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at("2026-11-16T10:00:00Z"));
      const dedupeStore = yield* makeInMemoryDedupeStore();
      let shouldFail = true;
      let attempts = 0;

      const pipeline = makeTriggerPipeline({
        evaluate: defaultEvaluate,
        dedupeStore,
        sink: {
          deliver: (event) =>
            Effect.suspend(() => {
              attempts += 1;
              if (shouldFail) {
                return Effect.fail(
                  new TriggerDeliveryError({
                    eventId: event.id,
                    orgId: event.orgId,
                    reason: "transient downstream outage",
                  }),
                );
              }
              return Effect.void;
            }),
        },
      });

      const event = makeEvent({ id: "evt-flaky", dedupeKey: "flaky:1" });

      const err = yield* Effect.flip(pipeline.process(event));
      assert.instanceOf(err, TriggerDeliveryError);
      assert.strictEqual(attempts, 1);
      assert.isFalse(yield* dedupeStore.isClaimed(event.orgId, event.dedupeKey));

      // Retry after downstream recovers: must deliver cleanly, not be falsely deduped!
      shouldFail = false;
      const recovered = yield* pipeline.process(event);
      assert.strictEqual(recovered.status, "delivered");
      assert.strictEqual(attempts, 2);
      assert.isTrue(yield* dedupeStore.isClaimed(event.orgId, event.dedupeKey));

      // Subsequent duplicate is now deduped (also verified through TriggerPipeline service tag).
      const svcPipeline = makeTriggerPipeline({
        evaluate: () => Effect.undefined,
        dedupeStore,
        sink: { deliver: () => Effect.void },
      });
      const deduped = yield* Effect.gen(function* () {
        const svc = yield* TriggerPipeline;
        return yield* svc.process(event);
      }).pipe(Effect.provideService(TriggerPipeline, svcPipeline));
      assert.strictEqual(deduped.status, "deduped");
      assert.strictEqual(attempts, 2);
    }),
  );

  it.effect(
    "allows distinct critical alerts on the same item and day while still deduping exact dedupeKey",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(at("2026-11-16T10:00:00Z"));
        const dedupeStore = yield* makeInMemoryDedupeStore();
        const delivered: Array<string> = [];

        const pipeline = makeTriggerPipeline({
          evaluate: defaultEvaluate,
          dedupeStore,
          sink: {
            deliver: (event) =>
              Effect.sync(() => {
                delivered.push(event.id);
              }),
          },
        });

        // A normal alert claims the daily deliveryKey for incident:9.
        const normal = yield* pipeline.process(
          makeEvent({
            id: "evt-normal",
            dedupeKey: "alert:normal-1",
            payload: { subject: "Degraded", itemKey: "incident:9", priority: "normal" },
          }),
        );
        assert.strictEqual(normal.status, "delivered");

        // First critical alert on the same item & day bypasses the daily cap.
        const crit1 = yield* pipeline.process(
          makeEvent({
            id: "evt-crit-1",
            dedupeKey: "alert:crit-1",
            payload: { subject: "Down", itemKey: "incident:9", priority: "critical" },
          }),
        );
        assert.strictEqual(crit1.status, "delivered");

        // Second distinct critical alert on the same item & day also delivers.
        const crit2 = yield* pipeline.process(
          makeEvent({
            id: "evt-crit-2",
            dedupeKey: "alert:crit-2",
            payload: { subject: "Still down", itemKey: "incident:9", priority: "critical" },
          }),
        );
        assert.strictEqual(crit2.status, "delivered");

        // Exact retry of crit-1 is still deduped by dedupeKey.
        const crit1Retry = yield* pipeline.process(
          makeEvent({
            id: "evt-crit-1-retry",
            dedupeKey: "alert:crit-1",
            payload: { subject: "Down", itemKey: "incident:9", priority: "critical" },
          }),
        );
        assert.strictEqual(crit1Retry.status, "deduped");
        assert.deepStrictEqual(delivered, ["evt-normal", "evt-crit-1", "evt-crit-2"]);
      }),
  );
});
