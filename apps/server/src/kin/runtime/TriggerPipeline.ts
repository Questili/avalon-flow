import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import {
  dailyDeliveryKey,
  evaluateNotificationPolicy,
  type NotificationPriority,
  type QuietHoursWindow,
} from "./NotificationPolicy.ts";

export type TriggerSourceKind =
  | "schedule"
  | "deferral"
  | "mail"
  | "github"
  | "record_change"
  | "watchdog";

export class TriggerDeliveryError extends Schema.TaggedError<TriggerDeliveryError>()(
  "TriggerDeliveryError",
  {
    eventId: Schema.String,
    orgId: Schema.String,
    reason: Schema.String,
  },
) {}

export interface SourceEvent<Payload = unknown> {
  readonly id: string;
  readonly orgId: string;
  readonly kind: TriggerSourceKind;
  readonly dedupeKey: string;
  readonly occurredAtMs: number;
  readonly payload: Payload;
}

export interface EvaluatedNotification<Body = unknown> {
  readonly recipientId: string;
  readonly recipientZone: string;
  readonly itemKey: string;
  readonly priority: NotificationPriority;
  readonly quietHours?: QuietHoursWindow | undefined;
  readonly orgPaused: boolean;
  readonly body: Body;
}

export type TriggerOutcome =
  | {
      readonly status: "delivered";
      readonly eventId: string;
      readonly orgId: string;
      readonly dedupeKey: string;
      readonly deliveryKey: string;
      readonly deliveredAtMs: number;
    }
  | {
      readonly status: "deferred";
      readonly eventId: string;
      readonly orgId: string;
      readonly dedupeKey: string;
      readonly deliveryKey: string;
      readonly deliverAtMs: number;
    }
  | {
      readonly status: "deduped";
      readonly eventId: string;
      readonly orgId: string;
      readonly dedupeKey: string;
    }
  | {
      readonly status: "held_paused";
      readonly eventId: string;
      readonly orgId: string;
      readonly dedupeKey: string;
      readonly deliveryKey: string;
    }
  | {
      readonly status: "skipped";
      readonly eventId: string;
      readonly orgId: string;
      readonly dedupeKey: string;
      readonly reason: "rule_skipped" | "rate_capped";
    };

export interface DedupeStore<E = never, R = never> {
  readonly hasDelivered: (orgId: string, dedupeKey: string) => Effect.Effect<boolean, E, R>;
  readonly markDelivered: (
    orgId: string,
    dedupeKey: string,
    deliveredAtMs: number,
  ) => Effect.Effect<void, E, R>;
  readonly hasRecentDeliveryKey: (
    orgId: string,
    deliveryKey: string,
  ) => Effect.Effect<boolean, E, R>;
  readonly recordDeliveryKey: (
    orgId: string,
    deliveryKey: string,
    deliveredAtMs: number,
  ) => Effect.Effect<void, E, R>;
}

export interface DeliverySink<Payload = unknown, Body = unknown, E = never, R = never> {
  readonly deliver: (
    event: SourceEvent<Payload>,
    notification: EvaluatedNotification<Body>,
    deliveredAtMs: number,
  ) => Effect.Effect<void, E, R>;
  readonly defer?: (
    event: SourceEvent<Payload>,
    notification: EvaluatedNotification<Body>,
    deliverAtMs: number,
  ) => Effect.Effect<void, E, R>;
  readonly holdPaused?: (
    event: SourceEvent<Payload>,
    notification: EvaluatedNotification<Body>,
    heldAtMs: number,
  ) => Effect.Effect<void, E, R>;
}

export type RuleEvaluator<Payload = unknown, Body = unknown, E = never, R = never> = (
  event: SourceEvent<Payload>,
) => Effect.Effect<EvaluatedNotification<Body> | undefined, E, R>;

export interface TriggerPipelineConfig<
  Payload = unknown,
  Body = unknown,
  EvalE = never,
  EvalR = never,
  StoreE = never,
  StoreR = never,
  SinkE = never,
  SinkR = never,
> {
  readonly evaluate: RuleEvaluator<Payload, Body, EvalE, EvalR>;
  readonly dedupeStore: DedupeStore<StoreE, StoreR>;
  readonly sink: DeliverySink<Payload, Body, SinkE, SinkR>;
}

export interface TriggerPipelineShape<Payload = unknown, E = never, R = never> {
  readonly process: (event: SourceEvent<Payload>) => Effect.Effect<TriggerOutcome, E, R>;
  readonly processBatch: (
    events: ReadonlyArray<SourceEvent<Payload>>,
  ) => Effect.Effect<ReadonlyArray<TriggerOutcome>, E, R>;
}

export class TriggerPipeline extends Context.Service<
  TriggerPipeline,
  TriggerPipelineShape<unknown, TriggerDeliveryError, never>
>()("t3/kin/runtime/TriggerPipeline") {}

const scopedKey = (orgId: string, key: string) => `${orgId}\u0000${key}`;

export const makeInMemoryDedupeStore = Effect.fn("TriggerPipeline.makeInMemoryDedupeStore")(
  function* () {
    const deliveredRef = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
    const deliveryKeysRef = yield* Ref.make<ReadonlyMap<string, number>>(new Map());

    return {
      hasDelivered: Effect.fn("InMemoryDedupeStore.hasDelivered")(function* (
        orgId: string,
        dedupeKey: string,
      ) {
        const map = yield* Ref.get(deliveredRef);
        return map.has(scopedKey(orgId, dedupeKey));
      }),
      markDelivered: Effect.fn("InMemoryDedupeStore.markDelivered")(function* (
        orgId: string,
        dedupeKey: string,
        deliveredAtMs: number,
      ) {
        yield* Ref.update(deliveredRef, (current) => {
          const next = new Map(current);
          next.set(scopedKey(orgId, dedupeKey), deliveredAtMs);
          return next;
        });
      }),
      hasRecentDeliveryKey: Effect.fn("InMemoryDedupeStore.hasRecentDeliveryKey")(function* (
        orgId: string,
        deliveryKey: string,
      ) {
        const map = yield* Ref.get(deliveryKeysRef);
        return map.has(scopedKey(orgId, deliveryKey));
      }),
      recordDeliveryKey: Effect.fn("InMemoryDedupeStore.recordDeliveryKey")(function* (
        orgId: string,
        deliveryKey: string,
        deliveredAtMs: number,
      ) {
        yield* Ref.update(deliveryKeysRef, (current) => {
          const next = new Map(current);
          next.set(scopedKey(orgId, deliveryKey), deliveredAtMs);
          return next;
        });
      }),
    } satisfies DedupeStore;
  },
);

export const makeTriggerPipeline = <
  Payload = unknown,
  Body = unknown,
  EvalE = never,
  EvalR = never,
  StoreE = never,
  StoreR = never,
  SinkE = never,
  SinkR = never,
>(
  config: TriggerPipelineConfig<Payload, Body, EvalE, EvalR, StoreE, StoreR, SinkE, SinkR>,
): TriggerPipelineShape<Payload, EvalE | StoreE | SinkE, EvalR | StoreR | SinkR> => {
  const process = Effect.fn("TriggerPipeline.process")(function* (event: SourceEvent<Payload>) {
    const alreadyDelivered = yield* config.dedupeStore.hasDelivered(event.orgId, event.dedupeKey);
    if (alreadyDelivered) {
      return {
        status: "deduped",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
      } satisfies TriggerOutcome;
    }

    const evaluated = yield* config.evaluate(event);
    if (evaluated === undefined) {
      return {
        status: "skipped",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
        reason: "rule_skipped",
      } satisfies TriggerOutcome;
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const candidateKey = dailyDeliveryKey(
      evaluated.recipientId,
      evaluated.itemKey,
      nowMs,
      evaluated.recipientZone,
    );
    const seenToday = yield* config.dedupeStore.hasRecentDeliveryKey(event.orgId, candidateKey);

    const decision = evaluateNotificationPolicy({
      recipientId: evaluated.recipientId,
      recipientZone: evaluated.recipientZone,
      itemKey: evaluated.itemKey,
      nowMs,
      quietHours: evaluated.quietHours,
      priority: evaluated.priority,
      orgPaused: evaluated.orgPaused,
      recentDeliveryKeys: seenToday ? [candidateKey] : [],
    });

    if (decision.action === "held_paused") {
      if (config.sink.holdPaused !== undefined) {
        yield* config.sink.holdPaused(event, evaluated, nowMs);
      }
      return {
        status: "held_paused",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
        deliveryKey: decision.deliveryKey,
      } satisfies TriggerOutcome;
    }

    if (decision.action === "rate_capped") {
      return {
        status: "skipped",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
        reason: "rate_capped",
      } satisfies TriggerOutcome;
    }

    if (decision.action === "defer") {
      if (config.sink.defer !== undefined) {
        yield* config.sink.defer(event, evaluated, decision.deliverAtMs);
      }
      return {
        status: "deferred",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
        deliveryKey: decision.deliveryKey,
        deliverAtMs: decision.deliverAtMs,
      } satisfies TriggerOutcome;
    }

    // Deliver first; only record dedupe/daily keys after the sink confirms delivery.
    yield* config.sink.deliver(event, evaluated, nowMs);
    yield* config.dedupeStore.markDelivered(event.orgId, event.dedupeKey, nowMs);
    yield* config.dedupeStore.recordDeliveryKey(event.orgId, decision.deliveryKey, nowMs);

    return {
      status: "delivered",
      eventId: event.id,
      orgId: event.orgId,
      dedupeKey: event.dedupeKey,
      deliveryKey: decision.deliveryKey,
      deliveredAtMs: nowMs,
    } satisfies TriggerOutcome;
  });

  const processBatch = Effect.fn("TriggerPipeline.processBatch")(function* (
    events: ReadonlyArray<SourceEvent<Payload>>,
  ) {
    const outcomes: Array<TriggerOutcome> = [];
    for (const event of events) {
      outcomes.push(yield* process(event));
    }
    return outcomes as ReadonlyArray<TriggerOutcome>;
  });

  return { process, processBatch };
};
