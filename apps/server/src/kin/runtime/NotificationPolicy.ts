import { KinPersonQuietHours } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { DAY_MS, MINUTE_MS } from "../durations.ts";

export const validZone = (zone: string | null | undefined): string | undefined => {
  if (zone === null || zone === undefined) return undefined;
  try {
    DateTime.makeZonedUnsafe(0, { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
};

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
    }
  | {
      readonly action: "invalid_zone";
      readonly recipientZone: string;
    }
  | {
      readonly action: "invalid_quiet_hours";
      readonly quietHours: QuietHoursWindow;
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
  readonly invalid: ReadonlyArray<{
    readonly candidate: BatchCandidate<Payload>;
    readonly reason: "invalid_zone" | "invalid_quiet_hours";
  }>;
}

export const MAX_COALESCE_ITEMS = 1_000;

const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const isKinPersonQuietHours = Schema.is(KinPersonQuietHours);

const PRIORITY_RANK: Record<NotificationPriority, number> = {
  critical: 0,
  urgent: 1,
  normal: 2,
  low: 3,
};

const parseClockMinutes = (hhmm: string): number | undefined => {
  if (!HH_MM_PATTERN.test(hhmm)) return undefined;
  const [hStr, mStr] = hhmm.split(":");
  return Number(hStr) * 60 + Number(mStr);
};

export const isValidQuietHours = (
  quietHours: QuietHoursWindow,
): quietHours is KinPersonQuietHours =>
  isKinPersonQuietHours(quietHours) &&
  HH_MM_PATTERN.test(quietHours.from) &&
  HH_MM_PATTERN.test(quietHours.to);

export const isValidIanaZone = (zone: string): boolean => validZone(zone) !== undefined;

const localDateInZone = (nowMs: number, recipientZone: string): string => {
  const zoned = DateTime.makeZoned(nowMs, { timeZone: recipientZone });
  if (Option.isSome(zoned)) {
    return DateTime.formatIsoDate(zoned.value);
  }
  return DateTime.formatIsoDate(DateTime.makeUnsafe(nowMs));
};

export const dailyDeliveryKey = (
  recipientId: string,
  itemKey: string,
  nowMs: number,
  recipientZone: string,
): string => JSON.stringify([recipientId, itemKey, localDateInZone(nowMs, recipientZone)]);

export const isInQuietHours = (
  nowMs: number,
  recipientZone: string,
  quietHours: QuietHoursWindow,
): boolean => {
  if (!isValidIanaZone(recipientZone) || !isValidQuietHours(quietHours)) return false;
  const fromMin = parseClockMinutes(quietHours.from);
  const toMin = parseClockMinutes(quietHours.to);
  if (fromMin === undefined || toMin === undefined || fromMin === toMin) return false;

  const zoned = DateTime.makeZoned(nowMs, { timeZone: recipientZone });
  if (Option.isNone(zoned)) return false;

  const parts = DateTime.toParts(zoned.value);
  const nowMin = parts.hour * 60 + parts.minute;

  return fromMin < toMin
    ? nowMin >= fromMin && nowMin < toMin
    : nowMin >= fromMin || nowMin < toMin;
};

/**
 * Resolves a local wall time on `date` in `recipientZone` to chronological UTC epoch ms candidates:
 * - Normal day: `[t]`
 * - DST fall-back (ambiguous/repeated wall time): `[earlierMs, laterMs]`
 * - DST spring-forward (nonexistent gap time): `[transitionInstantMs]` (exact start of the new offset)
 */
const resolveWallTimeInstants = (
  date: { readonly year: number; readonly month: number; readonly day: number },
  totalMin: number,
  recipientZone: string,
): ReadonlyArray<number> => {
  const wallParts = {
    year: date.year,
    month: date.month,
    day: date.day,
    hour: Math.floor(totalMin / 60),
    minute: totalMin % 60,
  };
  const earlierOpt = DateTime.makeZoned(wallParts, {
    timeZone: recipientZone,
    adjustForTimeZone: true,
    disambiguation: "earlier",
  });
  const laterOpt = DateTime.makeZoned(wallParts, {
    timeZone: recipientZone,
    adjustForTimeZone: true,
    disambiguation: "later",
  });
  if (Option.isNone(earlierOpt) || Option.isNone(laterOpt)) return [];

  const earlierMs = DateTime.toEpochMillis(earlierOpt.value);
  const laterMs = DateTime.toEpochMillis(laterOpt.value);
  if (earlierMs === laterMs) return [earlierMs];

  const earlierOffset = DateTime.zonedOffset(earlierOpt.value);
  const laterOffset = DateTime.zonedOffset(laterOpt.value);

  // Fall-back: offset decreased (e.g. -04:00 -> -05:00), so the wall time occurs twice.
  if (earlierOffset > laterOffset) {
    return [earlierMs, laterMs];
  }

  // Spring-forward: offset increased (e.g. -05:00 -> -04:00); binary search for exact transition minute.
  let lo = Math.floor(earlierMs / MINUTE_MS);
  let hi = Math.ceil(laterMs / MINUTE_MS);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const midZoned = DateTime.makeZoned(mid * MINUTE_MS, { timeZone: recipientZone });
    if (Option.isSome(midZoned) && DateTime.zonedOffset(midZoned.value) === earlierOffset) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return [lo * MINUTE_MS];
};

export const nextQuietEndMs = (
  nowMs: number,
  recipientZone: string,
  quietHours: QuietHoursWindow,
): number => {
  const toMin = parseClockMinutes(quietHours.to);
  const currentZoned = DateTime.makeZoned(nowMs, { timeZone: recipientZone });
  if (toMin === undefined || Option.isNone(currentZoned)) {
    return Math.ceil(nowMs / MINUTE_MS) * MINUTE_MS;
  }

  const currentParts = DateTime.toParts(currentZoned.value);
  // Step from local noon so 23-hour / 25-hour DST days never skip or repeat a calendar day.
  let noonMs = resolveWallTimeInstants(currentParts, 12 * 60, recipientZone)[0] ?? nowMs;

  for (let step = 0; step < 3; step += 1) {
    const dayZoned = DateTime.makeZoned(noonMs, { timeZone: recipientZone });
    if (Option.isSome(dayZoned)) {
      const dayParts = DateTime.toParts(dayZoned.value);
      const candidates = resolveWallTimeInstants(dayParts, toMin, recipientZone);
      for (const rawCandidate of candidates) {
        if (rawCandidate > nowMs) {
          let candidate = rawCandidate;
          let guard = 0;
          while (isInQuietHours(candidate, recipientZone, quietHours) && guard < 1_440) {
            candidate += MINUTE_MS;
            guard += 1;
          }
          return candidate;
        }
      }
    }
    noonMs += DAY_MS;
  }

  return Math.ceil(nowMs / MINUTE_MS) * MINUTE_MS;
};

export const evaluateNotificationPolicy = (
  input: NotificationPolicyInput,
): NotificationDecision => {
  if (!isValidIanaZone(input.recipientZone)) {
    return { action: "invalid_zone", recipientZone: input.recipientZone };
  }

  if (input.quietHours !== undefined && !isValidQuietHours(input.quietHours)) {
    return { action: "invalid_quiet_hours", quietHours: input.quietHours };
  }

  const nowDeliveryKey = dailyDeliveryKey(
    input.recipientId,
    input.itemKey,
    input.nowMs,
    input.recipientZone,
  );

  if (input.orgPaused && input.priority !== "critical") {
    return { action: "held_paused", deliveryKey: nowDeliveryKey };
  }

  const recent =
    input.recentDeliveryKeys instanceof Set
      ? input.recentDeliveryKeys
      : new Set(input.recentDeliveryKeys);

  if (
    input.quietHours !== undefined &&
    input.priority !== "urgent" &&
    input.priority !== "critical" &&
    isInQuietHours(input.nowMs, input.recipientZone, input.quietHours)
  ) {
    const deliverAtMs = nextQuietEndMs(input.nowMs, input.recipientZone, input.quietHours);
    // Count deferred notices against the local day they will actually be delivered.
    const deferredDeliveryKey = dailyDeliveryKey(
      input.recipientId,
      input.itemKey,
      deliverAtMs,
      input.recipientZone,
    );
    if (recent.has(deferredDeliveryKey)) {
      return { action: "rate_capped", deliveryKey: deferredDeliveryKey };
    }
    return {
      action: "defer",
      deliverAtMs,
      deliveryKey: deferredDeliveryKey,
      reason: "quiet_hours",
    };
  }

  if (input.priority !== "critical" && recent.has(nowDeliveryKey)) {
    return { action: "rate_capped", deliveryKey: nowDeliveryKey };
  }

  return { action: "deliver", deliveryKey: nowDeliveryKey };
};

export const coalesceNotificationBatch = <Payload>(
  input: CoalesceBatchInput<Payload>,
): CoalesceBatchResult<Payload> => {
  if (!Number.isFinite(input.batchWindowMs) || input.batchWindowMs <= 0) {
    throw new RangeError(
      `batchWindowMs must be a positive finite number, got ${String(input.batchWindowMs)}`,
    );
  }
  if (input.candidates.length > MAX_COALESCE_ITEMS) {
    throw new RangeError(
      `candidates length (${input.candidates.length}) exceeds MAX_COALESCE_ITEMS (${MAX_COALESCE_ITEMS})`,
    );
  }

  const windowMs = input.batchWindowMs;
  const windowStartMs = Math.floor(input.nowMs / windowMs) * windowMs;
  const windowEndMs = windowStartMs + windowMs;

  // Evaluate highest-priority candidates first so critical items win over lower-priority
  // duplicates of the same item in a single batch and every batch is priority-ordered.
  const prioritized = input.candidates.toSorted(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
  );

  const seenKeys = new Set(input.recentDeliveryKeys);
  const batchKeys = new Set<string>();
  const batchItems = new Set<string>();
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
  const invalid: Array<{
    readonly candidate: BatchCandidate<Payload>;
    readonly reason: "invalid_zone" | "invalid_quiet_hours";
  }> = [];

  for (const candidate of prioritized) {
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

    if (decision.action === "invalid_zone" || decision.action === "invalid_quiet_hours") {
      invalid.push({ candidate, reason: decision.action });
      continue;
    }
    if (decision.action === "held_paused") {
      heldPaused.push({ candidate, deliveryKey: decision.deliveryKey });
      continue;
    }
    if (decision.action === "rate_capped") {
      rateCapped.push({ candidate, deliveryKey: decision.deliveryKey });
      continue;
    }

    // Prevent delivering or deferring the same (recipientId, itemKey) twice within one batch
    // (e.g. critical delivering now and low deferring to tomorrow morning during overnight quiet hours).
    const batchItemKey = JSON.stringify([candidate.recipientId, candidate.itemKey]);
    if (batchItems.has(batchItemKey) || batchKeys.has(decision.deliveryKey)) {
      rateCapped.push({ candidate, deliveryKey: decision.deliveryKey });
      continue;
    }

    seenKeys.add(decision.deliveryKey);
    batchKeys.add(decision.deliveryKey);
    batchItems.add(batchItemKey);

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
      const deferBucketKey = JSON.stringify([candidate.recipientId, decision.deliverAtMs]);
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
    invalid,
  };
};
