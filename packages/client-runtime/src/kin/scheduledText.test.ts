import { expect, it } from "vite-plus/test";
import { scheduledRelativeTime } from "./scheduledText.ts";

it("phrases the time until the next instant independently of the display zone", () => {
  const now = Date.parse("2026-12-05T09:00:00.000Z");
  expect(scheduledRelativeTime("2026-12-05T09:00:00.000Z", now)).toBe("Due now");
  expect(scheduledRelativeTime("2026-12-05T09:00:00.001Z", now)).toBe("in 1 min");
  expect(scheduledRelativeTime("2026-12-05T10:20:00.000Z", now)).toBe("in 1 h 20 min");
  expect(scheduledRelativeTime("2026-12-07T09:00:00.000Z", now)).toBe("in 2 days");
});
