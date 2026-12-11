import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import {
  evaluateNotificationPolicy,
  validZone,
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

export const MAX_BATCH_SIZE = 500;

export class TriggerDeliveryError extends Schema.TaggedError<TriggerDeliveryError>()(
  "TriggerDeliveryError",
  {
    eventId: Schema.String,
    orgId: Schema.String,
    reason: Schema.String,
  },
) {}

export class TriggerBatchError extends Schema.TaggedError<TriggerBatchError>()(
  "TriggerBatchError",
  {
    batchSize: Schema.Number,
    maxBatchSize: Schema.Number,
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
      readonly reason: "rule_skipped" | "rate_capped" | "invalid_zone" | "invalid_quiet_hours";
    }
  | {
      readonly status: "failed";
      readonly eventId: string;
      readonly orgId: string;
      readonly dedupeKey: string;
      readonly reason: string;
    };

export interface DedupeStore<E = never, R = never> {
  /**
   * Atomically checks and reserves `(orgId, dedupeKey)` and, when `deliveryKey` is provided,
   * `(orgId, deliveryKey)`. Passing `undefined` for `deliveryKey` (e.g. critical alerts) skips
   * the daily cap while still deduplicating exact `dedupeKey` retries.
   * Returns `true` if claimed, or `false` if any checked key is already present.
   */
  readonly claim: (
    orgId: string,
    dedupeKey: string,
    deliveryKey: string | undefined,
    atMs: number,
  ) => Effect.Effect<boolean, E, R>;
  /** Releases a previously claimed `(orgId, dedupeKey)` and optional `(orgId, deliveryKey)`. */
  readonly release: (
    orgId: string,
    dedupeKey: string,
    deliveryKey: string | undefined,
  ) => Effect.Effect<void, E, R>;
  /** Optional read-only fast-path check for an already-claimed `(orgId, dedupeKey)`. */
  readonly isClaimed?:
    | ((orgId: string, dedupeKey: string) => Effect.Effect<boolean, E, R>)
    | undefined;
}

export interface DeliverySink<Payload = unknown, Body = unknown, E = never, R = never> {
  readonly deliver: (
    event: SourceEvent<Payload>,
    notification: EvaluatedNotification<Body>,
    deliveredAtMs: number,
    deliveryKey: string,
  ) => Effect.Effect<void, E, R>;
  /**
   * Called when a notification is deferred due to quiet hours. Deferred events do not claim the
   * dedupe store until actual delivery, so sinks/callers must be idempotent on duplicate arrivals.
   */
  readonly defer?: (
    event: SourceEvent<Payload>,
    notification: EvaluatedNotification<Body>,
    deliverAtMs: number,
  ) => Effect.Effect<void, E, R>;
  /**
   * Called when a notification is held while the org is paused. Held events do not claim the
   * dedupe store until actual delivery, so sinks/callers must be idempotent on duplicate arrivals.
   */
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
  PauseE = never,
  PauseR = never,
> {
  readonly evaluate: RuleEvaluator<Payload, Body, EvalE, EvalR>;
  readonly dedupeStore: DedupeStore<StoreE, StoreR>;
  readonly sink: DeliverySink<Payload, Body, SinkE, SinkR>;
  /** Authoritative org-level pause check; combined with `evaluated.orgPaused` via `||`. */
  readonly isOrgPaused?: ((orgId: string) => Effect.Effect<boolean, PauseE, PauseR>) | undefined;
}

export interface TriggerPipelineShape<Payload = unknown, E = never, R = never> {
  readonly process: (event: SourceEvent<Payload>) => Effect.Effect<TriggerOutcome, E, R>;
  readonly processBatch: (
    events: ReadonlyArray<SourceEvent<Payload>>,
  ) => Effect.Effect<ReadonlyArray<TriggerOutcome>, TriggerBatchError, R>;
}

export class TriggerPipeline extends Context.Service<
  TriggerPipeline,
  TriggerPipelineShape<unknown, TriggerDeliveryError, never>
>()("t3/kin/runtime/TriggerPipeline") {}

const scopedKey = (orgId: string, key: string) => `${orgId}\u0000${key}`;

interface InMemoryDedupeState {
  readonly delivered: ReadonlyMap<string, number>;
  readonly deliveryKeys: ReadonlyMap<string, number>;
}

export const makeInMemoryDedupeStore = Effect.fn("TriggerPipeline.makeInMemoryDedupeStore")(
  function* () {
    const stateRef = yield* Ref.make<InMemoryDedupeState>({
      delivered: new Map(),
      deliveryKeys: new Map(),
    });

    return {
      isClaimed: Effect.fn("InMemoryDedupeStore.isClaimed")(function* (
        orgId: string,
        dedupeKey: string,
      ) {
        const state = yield* Ref.get(stateRef);
        return state.delivered.has(scopedKey(orgId, dedupeKey));
      }),
      claim: Effect.fn("InMemoryDedupeStore.claim")(function* (
        orgId: string,
        dedupeKey: string,
        deliveryKey: string | undefined,
        atMs: number,
      ) {
        const dKey = scopedKey(orgId, dedupeKey);
        const kKey = deliveryKey === undefined ? undefined : scopedKey(orgId, deliveryKey);
        return yield* Ref.modify(stateRef, (current) => {
          if (
            current.delivered.has(dKey) ||
            (kKey !== undefined && current.deliveryKeys.has(kKey))
          ) {
            return [false, current] as const;
          }
          const delivered = new Map(current.delivered);
          delivered.set(dKey, atMs);
          const deliveryKeys =
            kKey === undefined
              ? current.deliveryKeys
              : new Map(current.deliveryKeys).set(kKey, atMs);
          return [true, { delivered, deliveryKeys }] as const;
        });
      }),
      release: Effect.fn("InMemoryDedupeStore.release")(function* (
        orgId: string,
        dedupeKey: string,
        deliveryKey: string | undefined,
      ) {
        const dKey = scopedKey(orgId, dedupeKey);
        const kKey = deliveryKey === undefined ? undefined : scopedKey(orgId, deliveryKey);
        yield* Ref.update(stateRef, (current) => {
          const delivered = new Map(current.delivered);
          delivered.delete(dKey);
          if (kKey === undefined) {
            return { delivered, deliveryKeys: current.deliveryKeys };
          }
          const deliveryKeys = new Map(current.deliveryKeys);
          deliveryKeys.delete(kKey);
          return { delivered, deliveryKeys };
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
  PauseE = never,
  PauseR = never,
>(
  config: TriggerPipelineConfig<
    Payload,
    Body,
    EvalE,
    EvalR,
    StoreE,
    StoreR,
    SinkE,
    SinkR,
    PauseE,
    PauseR
  >,
): TriggerPipelineShape<
  Payload,
  EvalE | StoreE | SinkE | PauseE,
  EvalR | StoreR | SinkR | PauseR
> => {
  const process = Effect.fn("TriggerPipeline.process")(function* (event: SourceEvent<Payload>) {
    if (config.dedupeStore.isClaimed !== undefined) {
      const alreadyClaimed = yield* config.dedupeStore.isClaimed(event.orgId, event.dedupeKey);
      if (alreadyClaimed) {
        return {
          status: "deduped",
          eventId: event.id,
          orgId: event.orgId,
          dedupeKey: event.dedupeKey,
        } satisfies TriggerOutcome;
      }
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

    if (validZone(evaluated.recipientZone) === undefined) {
      return {
        status: "skipped",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
        reason: "invalid_zone",
      } satisfies TriggerOutcome;
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const orgPausedFromHook =
      config.isOrgPaused !== undefined ? yield* config.isOrgPaused(event.orgId) : false;
    const orgPaused = orgPausedFromHook || evaluated.orgPaused;

    const decision = evaluateNotificationPolicy({
      recipientId: evaluated.recipientId,
      recipientZone: evaluated.recipientZone,
      itemKey: evaluated.itemKey,
      nowMs,
      quietHours: evaluated.quietHours,
      priority: evaluated.priority,
      orgPaused,
      recentDeliveryKeys: [],
    });

    if (decision.action === "invalid_zone" || decision.action === "invalid_quiet_hours") {
      return {
        status: "skipped",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
        reason: decision.action,
      } satisfies TriggerOutcome;
    }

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

    // Claim + deliver + failure-release run uninterruptibly so fiber interruption keeps the claim;
    // only a typed sink failure releases it. Critical alerts omit deliveryKey to bypass daily caps.
    const claimDeliveryKey = evaluated.priority === "critical" ? undefined : decision.deliveryKey;
    const claimed = yield* Effect.uninterruptibleMask((_restore) =>
      Effect.gen(function* () {
        const acquired = yield* config.dedupeStore.claim(
          event.orgId,
          event.dedupeKey,
          claimDeliveryKey,
          nowMs,
        );
        if (!acquired) {
          return false;
        }
        const exit = yield* Effect.exit(
          config.sink.deliver(event, evaluated, nowMs, decision.deliveryKey),
        );
        if (Exit.isFailure(exit)) {
          if (Cause.hasFails(exit.cause)) {
            yield* config.dedupeStore
              .release(event.orgId, event.dedupeKey, claimDeliveryKey)
              .pipe(Effect.ignore);
          }
          return yield* Effect.failCause(exit.cause);
        }
        return true;
      }),
    );

    if (!claimed) {
      return {
        status: "deduped",
        eventId: event.id,
        orgId: event.orgId,
        dedupeKey: event.dedupeKey,
      } satisfies TriggerOutcome;
    }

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
    if (events.length > MAX_BATCH_SIZE) {
      return yield* new TriggerBatchError({
        batchSize: events.length,
        maxBatchSize: MAX_BATCH_SIZE,
        reason: `Batch size ${events.length} exceeds MAX_BATCH_SIZE (${MAX_BATCH_SIZE})`,
      });
    }

    const outcomes: Array<TriggerOutcome> = [];
    for (const event of events) {
      const exit = yield* Effect.exit(process(event));
      if (Exit.isSuccess(exit)) {
        outcomes.push(exit.value);
      } else if (Cause.hasInterruptsOnly(exit.cause)) {
        return yield* Effect.interrupt;
      } else {
        outcomes.push({
          status: "failed",
          eventId: event.id,
          orgId: event.orgId,
          dedupeKey: event.dedupeKey,
          reason: Cause.pretty(exit.cause),
        });
      }
    }
    return outcomes as ReadonlyArray<TriggerOutcome>;
  });

  return { process, processBatch };
};
