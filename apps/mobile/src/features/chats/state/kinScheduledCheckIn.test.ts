import type { KinCheckIn, KinScheduledDetail, KinScheduledId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinScheduledCheckInId, kinScheduledWithCheckIn } from "./kinScheduledCheckIn";

const none = { pause: false, resume: false, delete: false, runNow: false, edit: false };
const detail = (completed = false) =>
  ({
    item: { id: "native:checkin-afternoon", completed, can: none },
    words: "",
    runs: [],
  }) as unknown as KinScheduledDetail;
const checkIn = (on: boolean) => ({ scheduleId: "checkin-afternoon", on }) as unknown as KinCheckIn;

describe("kinScheduledWithCheckIn", () => {
  it("offers Resume on a paused check-in and Pause on a running one", () => {
    expect(kinScheduledWithCheckIn(detail(), checkIn(false)).item.can).toEqual({
      ...none,
      resume: true,
    });
    expect(kinScheduledWithCheckIn(detail(), checkIn(true)).item.can).toEqual({
      ...none,
      pause: true,
    });
  });

  it("offers nothing to someone who can't use the check-in's switch", () => {
    expect(kinScheduledWithCheckIn(detail(), null).item.can).toEqual(none);
  });

  it("finds the check-in behind a Scheduled item, and none behind any other", () => {
    expect(kinScheduledCheckInId("native:checkin-morning" as KinScheduledId)).toBe(
      "checkin-morning",
    );
    expect(kinScheduledCheckInId("mem-1" as KinScheduledId)).toBeNull();
  });
});
