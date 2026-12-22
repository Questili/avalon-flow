import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { MINUTE_MS } from "../durations.ts";
import {
  coalesceNotificationBatch,
  dailyDeliveryKey,
  evaluateNotificationPolicy,
  isInQuietHours,
  isValidIanaZone,
  isValidQuietHours,
  MAX_COALESCE_ITEMS,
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

  it("handles DST fall-back second pass and spring-forward gap end times accurately", () => {
    // Fall-back day: 2026-11-01 in America/New_York, quiet hours 22:00-01:30.
    // Second pass 01:15 EST is 2026-11-01T06:15:00Z.
    // 01:30 EDT (05:30Z) is already past; must resolve to 01:30 EST (06:30Z, +15m), NOT next day (+24h15m).
    const fallBackSecondPass = evaluateNotificationPolicy({
      recipientId: "p-nyc",
      recipientZone: "America/New_York",
      itemKey: "dst:fallback-second-pass",
      nowMs: at("2026-11-01T06:15:00Z"),
      quietHours: { from: "22:00", to: "01:30" },
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(fallBackSecondPass.action, "defer");
    if (fallBackSecondPass.action === "defer") {
      assert.strictEqual(toIso(fallBackSecondPass.deliverAtMs), "2026-11-01T06:30:00.000Z");
      assert.strictEqual(
        fallBackSecondPass.deliverAtMs - at("2026-11-01T06:15:00Z"),
        15 * MINUTE_MS,
      );
    }

    // Spring-forward day: 2026-03-08 in America/New_York, quiet hours 22:00-02:30.
    // 02:30 does not exist (02:00 EST jumps to 03:00 EDT = 07:00Z).
    // Must resolve to exact transition instant 07:00Z (03:00 EDT), not 07:30Z.
    const springGap = evaluateNotificationPolicy({
      recipientId: "p-nyc",
      recipientZone: "America/New_York",
      itemKey: "dst:spring-gap",
      nowMs: at("2026-03-08T04:00:00Z"), // 23:00 EST on Mar 7
      quietHours: { from: "22:00", to: "02:30" },
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(springGap.action, "defer");
    if (springGap.action === "defer") {
      assert.strictEqual(toIso(springGap.deliverAtMs), "2026-03-08T07:00:00.000Z");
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

  it("computes deferred delivery keys from deliverAtMs and prevents delimiter collisions", () => {
    // Deferred at 23:00 Jan 1 UTC -> delivers at 07:00 Jan 2 UTC -> delivery key must belong to Jan 2.
    const jan1Late = at("2026-01-01T23:00:00Z");
    const jan2Morning = at("2026-01-02T07:00:00Z");
    const decision = evaluateNotificationPolicy({
      recipientId: "p-utc",
      recipientZone: "UTC",
      itemKey: "task:1",
      nowMs: jan1Late,
      quietHours: { from: "22:00", to: "07:00" },
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(decision.action, "defer");
    if (decision.action === "defer") {
      assert.strictEqual(decision.deliverAtMs, jan2Morning);
      assert.strictEqual(
        decision.deliveryKey,
        dailyDeliveryKey("p-utc", "task:1", jan2Morning, "UTC"),
      );
      assert.notStrictEqual(
        decision.deliveryKey,
        dailyDeliveryKey("p-utc", "task:1", jan1Late, "UTC"),
      );
    }

    // Delimiter collision check: ("a::b", "c") vs ("a", "b::c") must never collide.
    const key1 = dailyDeliveryKey("a::b", "c", jan1Late, "UTC");
    const key2 = dailyDeliveryKey("a", "b::c", jan1Late, "UTC");
    assert.notStrictEqual(key1, key2);
  });

  it("rejects malformed quiet hours and invalid timezones safely without throwing", () => {
    assert.isTrue(isValidIanaZone("UTC"));
    assert.isTrue(isValidIanaZone("Asia/Kolkata"));
    assert.isFalse(isValidIanaZone("Mars/Base"));
    assert.isFalse(isValidIanaZone(""));

    const invalidZoneDecision = evaluateNotificationPolicy({
      recipientId: "p-mars",
      recipientZone: "Mars/Base",
      itemKey: "task:1",
      nowMs: at("2026-11-16T12:00:00Z"),
      quietHours: { from: "22:00", to: "08:00" },
      priority: "normal",
      orgPaused: false,
      recentDeliveryKeys: [],
    });
    assert.strictEqual(invalidZoneDecision.action, "invalid_zone");
    assert.isFalse(
      isInQuietHours(at("2026-11-16T12:00:00Z"), "Mars/Base", { from: "22:00", to: "08:00" }),
    );

    const malformed = [
      { from: "", to: "08:00" },
      { from: "22", to: "08:00" },
      { from: "abc", to: "08:00" },
      { from: "24:00", to: "08:00" },
      { from: "22:00", to: "8am" },
    ];
    for (const bad of malformed) {
      assert.isFalse(isValidQuietHours(bad));
      assert.isFalse(isInQuietHours(at("2026-11-16T23:00:00Z"), "UTC", bad));
      const decision = evaluateNotificationPolicy({
        recipientId: "p-utc",
        recipientZone: "UTC",
        itemKey: "task:1",
        nowMs: at("2026-11-16T23:00:00Z"),
        quietHours: bad,
        priority: "normal",
        orgPaused: false,
        recentDeliveryKeys: [],
      });
      assert.strictEqual(decision.action, "invalid_quiet_hours");
    }

    assert.isFalse(
      isInQuietHours(at("2026-11-16T12:00:00Z"), "UTC", { from: "08:00", to: "08:00" }),
    );
  });

  it("coalesces eligible items by priority, deduplicates low+critical of same item, and validates inputs", () => {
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
          itemKey: "task:2",
          priority: "low",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "Low task 2",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "task:1",
          priority: "low",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "Low task 1",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "task:1",
          priority: "critical",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "Critical task 1",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "task:3",
          priority: "urgent",
          quietHours: { from: "22:00", to: "08:00" },
          payload: "Urgent task 3",
        },
        {
          recipientId: "p-ist",
          recipientZone: "Asia/Kolkata",
          itemKey: "task:4",
          priority: "normal",
          quietHours: { from: "19:00", to: "08:00" }, // 19:37 IST -> quiet
          payload: "Deferred for IST",
        },
      ],
    });

    assert.strictEqual(result.deliverableBatches.length, 1);
    assert.strictEqual(result.deliverableBatches[0]?.recipientId, "p-utc");
    // Priority order: critical > urgent > low, and task:1 appears only once (critical wins over low).
    assert.deepStrictEqual(
      result.deliverableBatches[0]?.items.map((item) => [item.itemKey, item.priority]),
      [
        ["task:1", "critical"],
        ["task:3", "urgent"],
        ["task:2", "low"],
      ],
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
    assert.strictEqual(result.rateCapped[0]?.candidate.priority, "low");

    assert.strictEqual(result.deferredBatches.length, 1);
    assert.strictEqual(result.deferredBatches[0]?.recipientId, "p-ist");
    assert.strictEqual(toIso(result.deferredBatches[0]!.deliverAtMs), "2026-11-17T02:30:00.000Z");

    assert.throws(
      () =>
        coalesceNotificationBatch({
          nowMs,
          batchWindowMs: 0,
          orgPaused: false,
          recentDeliveryKeys: [],
          candidates: [],
        }),
      RangeError,
    );
    assert.throws(
      () =>
        coalesceNotificationBatch({
          nowMs,
          batchWindowMs: Number.NaN,
          orgPaused: false,
          recentDeliveryKeys: [],
          candidates: [],
        }),
      RangeError,
    );
    assert.throws(
      () =>
        coalesceNotificationBatch({
          nowMs,
          batchWindowMs: MINUTE_MS,
          orgPaused: false,
          recentDeliveryKeys: [],
          candidates: Array.from({ length: MAX_COALESCE_ITEMS + 1 }, (_, i) => ({
            recipientId: "p-utc",
            recipientZone: "UTC",
            itemKey: `task:${i}`,
            priority: "normal" as const,
            payload: i,
          })),
        }),
      RangeError,
    );
  });

  it("deduplicates critical + low for the same item across overnight quiet hours within one batch", () => {
    // 23:00 Jan 1 UTC is inside 22:00-07:00 quiet hours:
    // critical delivers on Jan 1, low would defer to Jan 2 -> must NOT emit both!
    const nowMs = at("2026-01-01T23:00:00Z");
    const result = coalesceNotificationBatch({
      nowMs,
      batchWindowMs: 15 * MINUTE_MS,
      orgPaused: false,
      recentDeliveryKeys: [],
      candidates: [
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "incident:42",
          priority: "low",
          quietHours: { from: "22:00", to: "07:00" },
          payload: "Low incident 42",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "incident:42",
          priority: "critical",
          quietHours: { from: "22:00", to: "07:00" },
          payload: "Critical incident 42",
        },
      ],
    });

    assert.strictEqual(result.deliverableBatches.length, 1);
    assert.deepStrictEqual(
      result.deliverableBatches[0]?.items.map((i) => [i.itemKey, i.priority]),
      [["incident:42", "critical"]],
    );
    assert.strictEqual(result.deferredBatches.length, 0);
    assert.strictEqual(result.rateCapped.length, 1);
    assert.strictEqual(result.rateCapped[0]?.candidate.priority, "low");
  });

  it("deduplicates critical + low for the same item when orgPaused is true", () => {
    const nowMs = at("2026-01-01T14:00:00Z");
    const result = coalesceNotificationBatch({
      nowMs,
      batchWindowMs: 15 * MINUTE_MS,
      orgPaused: true,
      recentDeliveryKeys: [],
      candidates: [
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "incident:99",
          priority: "low",
          payload: "Low incident 99",
        },
        {
          recipientId: "p-utc",
          recipientZone: "UTC",
          itemKey: "incident:99",
          priority: "critical",
          payload: "Critical incident 99",
        },
      ],
    });

    assert.strictEqual(result.deliverableBatches.length, 1);
    assert.deepStrictEqual(
      result.deliverableBatches[0]?.items.map((i) => [i.itemKey, i.priority]),
      [["incident:99", "critical"]],
    );
    assert.strictEqual(result.heldPaused.length, 0);
    assert.strictEqual(result.rateCapped.length, 1);
    assert.strictEqual(result.rateCapped[0]?.candidate.priority, "low");
  });
});
