import { describe, expect, it } from "vite-plus/test";

import { avalonSpaceDay } from "./avalonSpace.ts";

describe("avalonSpaceDay", () => {
  const now = Date.parse("2026-11-10T12:00:00.000Z");

  it("keeps a renewal day on its calendar date west of UTC", () => {
    expect(
      avalonSpaceDay("2028-02-29", { zone: "America/Los_Angeles", locale: "en-GB", now }),
    ).toBe("29 Feb 2028");
  });

  it("formats company-zoned timestamps in the company timezone and omits the current year", () => {
    // 2026-11-15T00:00:00+05:30 is 2026-11-14T18:30:00Z (still 14 Nov in western timezones).
    expect(
      avalonSpaceDay("2026-11-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Nov");
  });

  it("includes the year when the company calendar day is in a different year", () => {
    expect(
      avalonSpaceDay("2027-01-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Jan 2027");
  });
});
