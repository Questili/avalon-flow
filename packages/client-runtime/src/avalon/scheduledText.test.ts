import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { expect, it } from "vite-plus/test";
import {
  scheduledAllowance,
  scheduledBehavior,
  scheduledOutcome,
  scheduledPauseLabel,
  scheduledRelativeTime,
  scheduledText,
} from "./scheduledText.ts";

it("keeps one vocabulary for what happens, pauses, results and the daily allowance", () => {
  expect(scheduledBehavior(true)).toBe("Agent runs");
  expect(scheduledBehavior(false)).toBe("Just reminds");
  expect(
    scheduledPauseLabel({
      by: { personId: AvalonPersonId.make("person-fixture"), name: "Sam" },
      note: "Travel",
    }),
  ).toBe("Paused by Sam");
  expect(scheduledPauseLabel({ by: null, note: scheduledText.pausedAfterFailures })).toBe(
    "Paused after 3 failed runs",
  );
  expect(
    scheduledOutcome({
      at: "2026-12-05T09:00:00.000Z",
      outcome: "could_not_run",
      reason: "It could not run in time.",
    }),
  ).toBe("Couldn't run: It could not run in time.");
  expect(scheduledOutcome({ at: "2026-12-05T09:00:00.000Z", outcome: "nothing_new" })).toBe(
    "Nothing new to report",
  );
  expect(scheduledOutcome({ at: "2026-12-05T09:00:00.000Z", outcome: "handed_off" })).toBe(
    "Handed to agent",
  );
  expect(scheduledAllowance({ usedToday: 4, cap: 20 })).toBe("4 of 20 agent runs used today");
  expect(scheduledText.waits).toBe("Waits until tomorrow: today's runs are used up");
});

it("phrases the time until the next instant independently of the display zone", () => {
  const now = Date.parse("2026-12-05T09:00:00.000Z");
  expect(scheduledRelativeTime("2026-12-05T09:00:00.000Z", now)).toBe("Due now");
  expect(scheduledRelativeTime("2026-12-05T09:00:00.001Z", now)).toBe("in 1 min");
  expect(scheduledRelativeTime("2026-12-05T10:20:00.000Z", now)).toBe("in 1 h 20 min");
  expect(scheduledRelativeTime("2026-12-07T09:00:00.000Z", now)).toBe("in 2 days");
});
