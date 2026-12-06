import { describe, expect, it } from "vite-plus/test";

import { addDays, daysBetween } from "./dayText.ts";

describe("dayText", () => {
  it("counts signed days between plain dates", () => {
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(daysBetween("2026-12-31", "2026-12-01")).toBe(-30);
  });

  it("shifts plain dates across a month boundary", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
