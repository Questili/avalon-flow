import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { MINUTE_MS } from "../durations.ts";
import {
  coalesceNotificationBatch,
  dailyDeliveryKey,
  evaluateNotificationPolicy,
  isInQuietHours,
  isValidIanaZone,
} from "./NotificationPolicy.ts";

const at = (iso: string) => Date.parse(iso);
const toIso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

describe("NotificationPolicy", () => {
  it("handles multi-timezone recipients and midnight wraparound quiet hours", () => {
    const quiet = { from: "22:00", to: "08:00" };
    // 2026-11-16T18:00:00Z:
    // - Asia/Kolkata (+05:30): 23:30 (quiet -> defer until 2026-11-17 08:00 IST = 02:30Z)
    // - America/New_York (-05:00): 13:00 (awake -> deliver)
    // - UTC: 18:00 (awake -> deliver)
    const nowMs = at("2026-11-16T18:00:00Z");

    const kolkata = evaluateNotificationPolicy({
      recipientId: "p-ist",
      recipientZone: "Asia/Kolkata",
      itemKey: "invoice:1",
      nowMs,
      quietHours: quiet,
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(kolkata.action, "defer");
    if (kolkata.action === "defer") {
      assert.strictEqual(toIso(kolkata.deliverAtMs), "2026-11-17T02:30:00.000Z");
    }

    const newYork = evaluateNotificationPolicy({
      recipientId: "p-nyc",
      recipientZone: "America/New_York",
      itemKey: "invoice:1",
      nowMs,
      quietHours: quiet,
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(newYork.action, "deliver");

    const utc = evaluateNotificationPolicy({
      recipientId: "p-utc",
      recipientZone: "UTC",
      itemKey: "invoice:1",
      nowMs,
      quietHours: quiet,
      priority: "low",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(utc.action, "deliver");

    // 2026-11-17T03:00:00Z:
    // - UTC: 03:00 (quiet after midnight -> defer until 2026-11-17 08:00Z)
    const utcAfterMidnight = evaluateNotificationPolicy({
      recipientId: "p-utc",
      recipientZone: "UTC",
      itemKey: "invoice:2",
      nowMs: at("2026-11-17T03:00:00Z"),
      quietHours: quiet,
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(utcAfterMidnight.action, "defer");
    if (utcAfterMidnight.action === "defer") {
      assert.strictEqual(toIso(utcAfterMidnight.deliverAtMs), "2026-11-17T08:00:00.000Z");
    }
  });

  it("computes exact deliverAtMs across DST spring-forward and fall-back transitions", () => {
    const quiet = { from: "22:00", to: "08:00" };

    // America/New_York spring forward on 2026-03-08 (EST -05:00 -> EDT -04:00).
    // 2026-03-07 23:00 EST is 2026-03-08T04:00:00Z.
    // 2026-03-08 08:00 EDT is 2026-03-08T12:00:00Z (8 elapsed hours, not 9).
    const springForward = evaluateNotificationPolicy({
      recipientId: "p-nyc",
      recipientZone: "America/New_York",
      itemKey: "dst:spring",
      nowMs: at("2026-03-08T04:00:00Z"),
      quietHours: quiet,
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(springForward.action, "defer");
    if (springForward.action === "defer") {
      assert.strictEqual(toIso(springForward.deliverAtMs), "2026-03-08T12:00:00.000Z");
    }

    // America/New_York fall back on 2026-11-01 (EDT -04:00 -> EST -05:00).
    // 2026-10-31 23:00 EDT is 2026-11-01T03:00:00Z.
    // 2026-11-01 08:00 EST is 2026-11-01T13:00:00Z (10 elapsed hours, not 9).
    const fallBack = evaluateNotificationPolicy({
      recipientId: "p-nyc",
      recipientZone: "America/New_York",
      itemKey: "dst:fall",
      nowMs: at("2026-11-01T03:00:00Z"),
      quietHours: quiet,
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(fallBack.action, "defer");
    if (fallBack.action === "defer") {
      assert.strictEqual(toIso(fallBack.deliverAtMs), "2026-11-01T13:00:00.000Z");
    }
  });

  it("allows urgent notifications to bypass quiet hours while holding non-critical when orgPaused", () => {
    const quiet = { from: "22:00", to: "08:00" };
    const nowMs = at("2026-11-16T23:30:00Z");

    const urgentDuringQuiet = evaluateNotificationPolicy({
      recipientId: "p-utc",
      recipientZone: "UTC",
      itemKey: "incident:1",
      nowMs,
      quietHours: quiet,
      priority: "urgent",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(urgentDuringQuiet.action, "deliver");

    const urgentWhenPaused = evaluateNotificationPolicy({
      recipientId: "p-utc",
      recipientZone: "UTC",
      itemKey: "incident:1",
      nowMs,
      quietHours: quiet,
      priority: "urgent",
      orgPaused: true,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(urgentWhenPaused.action, "held_paused");

    const criticalWhenPaused = evaluateNotificationPolicy({
      recipientId: "p-utc",
      recipientZone: "UTC",
      itemKey: "incident:1",
      nowMs,
      quietHours: quiet,
      priority: "critical",
      orgPaused: true,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(criticalWhenPaused.action, "deliver");
  });

  it("enforces at-most-once-per-day per (recipient, itemKey) cap on the recipient's local day", () => {
    const zone = "Asia/Kolkata";
    // 2026-11-16T18:00:00Z = 2026-11-16 23:30 IST (local day 2026-11-16)
    const firstNow = at("2026-11-16T18:00:00Z");
    const firstKey = dailyDeliveryKey("p-ist", "task:9", firstNow, zone);

    const sameDay = evaluateNotificationPolicy({
      recipientId: "p-ist",
      recipientZone: zone,
      itemKey: "task:9",
      nowMs: at("2026-11-16T18:20:00Z"), // 23:50 IST (still 2026-11-16)
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [firstKey],
    });
    assert.strictEqual(sameDay.action, "rate_capped");

    // 2026-11-16T18:35:00Z = 2026-11-17 00:05 IST (next local day in Kolkata)
    const nextLocalDay = evaluateNotificationPolicy({
      recipientId: "p-ist",
      recipientZone: zone,
      itemKey: "task:9",
      nowMs: at("2026-11-16T18:35:00Z"),
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [firstKey],
    });
    assert.strictEqual(nextLocalDay.action, "deliver");
  });

  it("coalesces eligible items into one batch window per recipient and caps duplicates within the batch", () => {
    const nowMs = at("2026-11-16T14:07:00Z");
    const result = coalesceNotificationBatch({
      nowMs,
      batchWindowMs: 15 * MINUTE_MS,
      orgPaused: false,
      recentDeliveryKeys: [],
      candidates: [
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "task:1",
          priority: "normal",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "First",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "task:2",
          priority: "low",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "Second",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "task:1",
          priority: "normal",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "Duplicate in same batch",
        },
        {
          recipientId: "p-ist",
          recipientZone: "Asia/Kolkata",
          itemKey: "task:3",
          priority: "normal",
          quietHours: { from: "19:00", to: "08:00" }, // 19:37 IST -> quiet
          payload: "Deferred for IST",
        },
      ],
    });

    assert.strictEqual(result.deliverableBatches.length, 1);
    assert.strictEqual(result.deliverableBatches[0]?.recipientId, "p-utc");
    assert.deepStrictEqual(
      result.deliverableBatches[0]?.items.map((item) => item.itemKey),
      ["task:1", "task:2"],
    );
    assert.strictEqual(
      toIso(result.deliverableBatches[0]!.windowStartMs),
      "2026-11-16T14:00:00.000Z",
    );
    assert.strictEqual(
      toIso(result.deliverableBatches[0]!.windowEndMs),
      "2026-11-16T14:15:00.000Z",
    );

    assert.strictEqual(result.rateCapped.length, 1);
    assert.strictEqual(result.rateCapped[0]?.candidate.itemKey, "task:1");

    assert.strictEqual(result.deferredBatches.length, 1);
    assert.strictEqual(result.deferredBatches[0]?.recipientId, "p-ist");
    assert.strictEqual(toIso(result.deferredBatches[0]!.deliverAtMs), "2026-11-17T02:30:00.000Z");
  });

  it("validates IANA timezones and disables quiet hours when from equals to", () => {
    assert.isTrue(isValidIanaZone("UTC"));
    assert.isTrue(isValidIanaZone("Asia/Kolkata"));
    assert.isFalse(isValidIanaZone("Mars/Olympus_Mons"));
    assert.isFalse(
      isInQuietHours(at("2026-11-16T12:00:00Z"), "UTC", { from: "08:00", to: "08:00" }),
    );
  });
});
