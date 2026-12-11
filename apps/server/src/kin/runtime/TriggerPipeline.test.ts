import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  makeInMemoryDedupeStore,
  makeTriggerPipeline,
  TriggerDeliveryError,
  TriggerPipeline,
  type EvaluatedNotification,
  type SourceEvent,
} from "./TriggerPipeline.ts";

const at = (iso: string) => Date.parse(iso);
const toIso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

interface TestPayload {
  readonly subject: string;
  readonly skip?: boolean | undefined;
  readonly orgPaused?: boolean | undefined;
  readonly zone?: string | undefined;
  readonly quietHours?: { readonly from: string; readonly to: string } | undefined;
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
          itemKey: event.dedupeKey,
          priority: "normal",
          quietHours: event.payload.quietHours,
          orgPaused: event.payload.orgPaused ?? false,
          body: `${event.kind}: ${event.payload.subject}`,
        },
  );

describe("TriggerPipeline", () => {
  it.effect("enforces idempotent dedupe when the same trigger fires twice", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at("2026-11-16T10:00:00Z"));
      const dedupeStore = yield* makeInMemoryDedupeStore();
      const delivered: Array<string> = [];

      const pipeline = makeTriggerPipeline({
        evaluate: defaultEvaluate,
        dedupeStore,
        sink: {
          deliver: (_event, notification) =>
            Effect.sync(() => {
              delivered.push(notification.body);
            }),
        },
      });

      const first = yield* pipeline.process(makeEvent({ id: "evt-1" }));
      const second = yield* pipeline.process(makeEvent({ id: "evt-2" }));

      assert.strictEqual(first.status, "delivered");
      assert.strictEqual(second.status, "deduped");
      assert.deepStrictEqual(delivered, ["schedule: Morning brief"]);
    }),
  );

  it.effect("delivers once during downtime catch-up across mixed trigger sources", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at("2026-11-16T14:00:00Z"));
      const dedupeStore = yield* makeInMemoryDedupeStore();
      const delivered: Array<string> = [];

      const pipeline = makeTriggerPipeline({
        evaluate: defaultEvaluate,
        dedupeStore,
        sink: {
          deliver: (_event, notification) =>
            Effect.sync(() => {
              delivered.push(notification.body);
            }),
        },
      });

      const catchUpBatch: ReadonlyArray<SourceEvent<TestPayload>> = [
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
        ["delivered", "deduped", "delivered", "skipped", "held_paused"],
      );
      assert.deepStrictEqual(delivered, ["mail: Client reply", "github: PR 99 ready"]);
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

        // Advance clock to exact deliverAtMs; since deferral did not mark dedupe delivered, it now delivers.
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

  it.effect("does NOT mark dedupe key as delivered when the delivery sink fails", () =>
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
      assert.isFalse(yield* dedupeStore.hasDelivered(event.orgId, event.dedupeKey));

      // Retry after downstream recovers: must deliver cleanly, not be falsely deduped!
      shouldFail = false;
      const recovered = yield* pipeline.process(event);
      assert.strictEqual(recovered.status, "delivered");
      assert.strictEqual(attempts, 2);
      assert.isTrue(yield* dedupeStore.hasDelivered(event.orgId, event.dedupeKey));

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
});
