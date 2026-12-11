import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { DAY_MS, MINUTE_MS } from "../durations.ts";

export type NotificationPriority = "low" | "normal" | "urgent" | "critical";

export interface QuietHoursWindow {
  /** Inclusive 24-hour start time ("HH:MM") in the recipient's IANA time zone. */
  readonly from: string;
  /** Exclusive 24-hour end time ("HH:MM") in the recipient's IANA time zone. */
  readonly to: string;
}

export interface NotificationPolicyInput {
  readonly recipientId: string;
  readonly recipientZone: string;
  readonly itemKey: string;
  readonly nowMs: number;
  readonly quietHours?: QuietHoursWindow | undefined;
  readonly priority: NotificationPriority;
  readonly orgPaused: boolean;
  readonly recentDeliveryKeys: ReadonlySet<string> | ReadonlyArray<string>;
}

export type NotificationDecision =
  | {
      readonly action: "deliver";
      readonly deliveryKey: string;
    }
  | {
      readonly action: "defer";
      readonly deliverAtMs: number;
      readonly deliveryKey: string;
      readonly reason: "quiet_hours";
    }
  | {
      readonly action: "held_paused";
      readonly deliveryKey: string;
    }
  | {
      readonly action: "rate_capped";
      readonly deliveryKey: string;
    };

export interface BatchCandidate<Payload = unknown> {
  readonly recipientId: string;
  readonly recipientZone: string;
  readonly itemKey: string;
  readonly priority: NotificationPriority;
  readonly quietHours?: QuietHoursWindow | undefined;
  readonly payload: Payload;
}

export interface CoalescedBatch<Payload = unknown> {
  readonly recipientId: string;
  readonly recipientZone: string;
  readonly deliverAtMs: number;
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly items: ReadonlyArray<{
    readonly itemKey: string;
    readonly priority: NotificationPriority;
    readonly deliveryKey: string;
    readonly payload: Payload;
  }>;
}

export interface CoalesceBatchInput<Payload = unknown> {
  readonly nowMs: number;
  readonly batchWindowMs: number;
  readonly orgPaused: boolean;
  readonly recentDeliveryKeys: ReadonlySet<string> | ReadonlyArray<string>;
  readonly candidates: ReadonlyArray<BatchCandidate<Payload>>;
}

export interface CoalesceBatchResult<Payload = unknown> {
  readonly deliverableBatches: ReadonlyArray<CoalescedBatch<Payload>>;
  readonly deferredBatches: ReadonlyArray<CoalescedBatch<Payload>>;
  readonly heldPaused: ReadonlyArray<{
    readonly candidate: BatchCandidate<Payload>;
    readonly deliveryKey: string;
  }>;
  readonly rateCapped: ReadonlyArray<{
    readonly candidate: BatchCandidate<Payload>;
    readonly deliveryKey: string;
  }>;
}

const parseClockMinutes = (hhmm: string): number => {
  const [hStr, mStr] = hhmm.split(":");
  return Number(hStr) * 60 + Number(mStr);
};

export const isValidIanaZone = (zone: string): boolean =>
  Option.isSome(DateTime.makeZoned(0, { timeZone: zone }));

const localDateInZone = (nowMs: number, recipientZone: string): string =>
  DateTime.formatIsoDate(DateTime.makeZonedUnsafe(nowMs, { timeZone: recipientZone }));

export const dailyDeliveryKey = (
  recipientId: string,
  itemKey: string,
  nowMs: number,
  recipientZone: string,
): string => `${recipientId}::${itemKey}::${localDateInZone(nowMs, recipientZone)}`;

export const isInQuietHours = (
  nowMs: number,
  recipientZone: string,
  quietHours: QuietHoursWindow,
): boolean => {
  const fromMin = parseClockMinutes(quietHours.from);
  const toMin = parseClockMinutes(quietHours.to);
  if (fromMin === toMin) return false;

  const parts = DateTime.toParts(DateTime.makeZonedUnsafe(nowMs, { timeZone: recipientZone }));
  const nowMin = parts.hour * 60 + parts.minute;

  return fromMin < toMin
    ? nowMin >= fromMin && nowMin < toMin
    : nowMin >= fromMin || nowMin < toMin;
};

const zonedTimeOnDate = (
  date: { readonly year: number; readonly month: number; readonly day: number },
  hhmm: string,
  recipientZone: string,
): number => {
  const totalMin = parseClockMinutes(hhmm);
  return DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      {
        year: date.year,
        month: date.month,
        day: date.day,
        hour: Math.floor(totalMin / 60),
        minute: totalMin % 60,
      },
      { timeZone: recipientZone, adjustForTimeZone: true },
    ),
  );
};

const nextQuietEndMs = (
  nowMs: number,
  recipientZone: string,
  quietHours: QuietHoursWindow,
): number => {
  const currentParts = DateTime.toParts(
    DateTime.makeZonedUnsafe(nowMs, { timeZone: recipientZone }),
  );
  // Step from local noon so 23-hour / 25-hour DST days never skip or repeat a calendar day.
  let noonMs = zonedTimeOnDate(currentParts, "12:00", recipientZone);

  for (let step = 0; step < 3; step += 1) {
    const dayParts = DateTime.toParts(
      DateTime.makeZonedUnsafe(noonMs, { timeZone: recipientZone }),
    );
    let candidate = zonedTimeOnDate(dayParts, quietHours.to, recipientZone);
    if (candidate > nowMs) {
      // If DST spring-forward shifts the target minute inside quiet hours, step to the first open minute.
      while (isInQuietHours(candidate, recipientZone, quietHours)) {
        candidate += MINUTE_MS;
      }
      return candidate;
    }
    noonMs += DAY_MS;
  }

  return Math.ceil(nowMs / MINUTE_MS) * MINUTE_MS;
};

export const evaluateNotificationPolicy = (
  input: NotificationPolicyInput,
): NotificationDecision => {
  const deliveryKey = dailyDeliveryKey(
    input.recipientId,
    input.itemKey,
    input.nowMs,
    input.recipientZone,
  );

  if (input.orgPaused && input.priority !== "critical") {
    return { action: "held_paused", deliveryKey };
  }

  const recent =
    input.recentDeliveryKeys instanceof Set
      ? input.recentDeliveryKeys
      : new Set(input.recentDeliveryKeys);

  if (input.priority !== "critical" && recent.has(deliveryKey)) {
    return { action: "rate_capped", deliveryKey };
  }

  if (
    input.quietHours !== undefined &&
    input.priority !== "urgent" &&
    input.priority !== "critical" &&
    isInQuietHours(input.nowMs, input.recipientZone, input.quietHours)
  ) {
    return {
      action: "defer",
      deliverAtMs: nextQuietEndMs(input.nowMs, input.recipientZone, input.quietHours),
      deliveryKey,
      reason: "quiet_hours",
    };
  }

  return { action: "deliver", deliveryKey };
};

export const coalesceNotificationBatch = <Payload>(
  input: CoalesceBatchInput<Payload>,
): CoalesceBatchResult<Payload> => {
  const windowMs = Math.max(1, input.batchWindowMs);
  const windowStartMs = Math.floor(input.nowMs / windowMs) * windowMs;
  const windowEndMs = windowStartMs + windowMs;

  const seenKeys = new Set(input.recentDeliveryKeys);
  const deliverableMap = new Map<
    string,
    {
      readonly recipientId: string;
      readonly recipientZone: string;
      readonly deliverAtMs: number;
      readonly windowStartMs: number;
      readonly windowEndMs: number;
      readonly items: Array<{
        readonly itemKey: string;
        readonly priority: NotificationPriority;
        readonly deliveryKey: string;
        readonly payload: Payload;
      }>;
    }
  >();
  const deferredMap = new Map<
    string,
    {
      readonly recipientId: string;
      readonly recipientZone: string;
      readonly deliverAtMs: number;
      readonly windowStartMs: number;
      readonly windowEndMs: number;
      readonly items: Array<{
        readonly itemKey: string;
        readonly priority: NotificationPriority;
        readonly deliveryKey: string;
        readonly payload: Payload;
      }>;
    }
  >();
  const heldPaused: Array<{
    readonly candidate: BatchCandidate<Payload>;
    readonly deliveryKey: string;
  }> = [];
  const rateCapped: Array<{
    readonly candidate: BatchCandidate<Payload>;
    readonly deliveryKey: string;
  }> = [];

  for (const candidate of input.candidates) {
    const decision = evaluateNotificationPolicy({
      recipientId: candidate.recipientId,
      recipientZone: candidate.recipientZone,
      itemKey: candidate.itemKey,
      nowMs: input.nowMs,
      quietHours: candidate.quietHours,
      priority: candidate.priority,
      orgPaused: input.orgPaused,
      recentDeliveryKeys: seenKeys,
    });

    if (decision.action === "held_paused") {
      heldPaused.push({ candidate, deliveryKey: decision.deliveryKey });
      continue;
    }
    if (decision.action === "rate_capped") {
      rateCapped.push({ candidate, deliveryKey: decision.deliveryKey });
      continue;
    }

    seenKeys.add(decision.deliveryKey);

    if (decision.action === "deliver") {
      let bucket = deliverableMap.get(candidate.recipientId);
      if (bucket === undefined) {
        bucket = {
          recipientId: candidate.recipientId,
          recipientZone: candidate.recipientZone,
          deliverAtMs: input.nowMs,
          windowStartMs,
          windowEndMs,
          items: [],
        };
        deliverableMap.set(candidate.recipientId, bucket);
      }
      bucket.items.push({
        itemKey: candidate.itemKey,
        priority: candidate.priority,
        deliveryKey: decision.deliveryKey,
        payload: candidate.payload,
      });
    } else {
      const deferBucketKey = `${candidate.recipientId}::${decision.deliverAtMs}`;
      const deferWindowStart = Math.floor(decision.deliverAtMs / windowMs) * windowMs;
      let bucket = deferredMap.get(deferBucketKey);
      if (bucket === undefined) {
        bucket = {
          recipientId: candidate.recipientId,
          recipientZone: candidate.recipientZone,
          deliverAtMs: decision.deliverAtMs,
          windowStartMs: deferWindowStart,
          windowEndMs: deferWindowStart + windowMs,
          items: [],
        };
        deferredMap.set(deferBucketKey, bucket);
      }
      bucket.items.push({
        itemKey: candidate.itemKey,
        priority: candidate.priority,
        deliveryKey: decision.deliveryKey,
        payload: candidate.payload,
      });
    }
  }

  return {
    deliverableBatches: [...deliverableMap.values()],
    deferredBatches: [...deferredMap.values()],
    heldPaused,
    rateCapped,
  };
};
