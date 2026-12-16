import { describe, expect, it } from "vite-plus/test";

import { kinLimitsOffLines, kinLimitsOn } from "./kinLimitsOff.ts";

describe("limits switched off on the host", () => {
  it("tells the owner where they're switched on, and everyone else only that they're off", () => {
    expect(kinLimitsOffLines("owner")).toEqual([
      "Limits are switched off on Avalon Flow's computer.",
      "To turn them on, set KIN_AGENT_WORK_LIMITS=true where Avalon Flow is installed.",
    ]);
    expect(kinLimitsOffLines("co_owner")).toEqual(kinLimitsOffLines("owner"));
    for (const viewer of ["member", null, undefined] as const)
      expect(kinLimitsOffLines(viewer)).toEqual([
        "Limits are switched off on Avalon Flow's computer.",
      ]);
  });

  it("reads a view that doesn't say as on, since an older host still applies its limits", () => {
    expect([{ limitsOn: false }, { limitsOn: true }, {}, null].map(kinLimitsOn)).toEqual([
      false,
      true,
      true,
      true,
    ]);
  });
});
