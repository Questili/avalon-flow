import { describe, expect, it } from "vite-plus/test";

import { avalonLimitsOffLines, avalonLimitsOn } from "./avalonLimitsOff.ts";

describe("limits switched off on the host", () => {
  it("tells the owner where they're switched on, and everyone else only that they're off", () => {
    expect(avalonLimitsOffLines("owner")).toEqual([
      "Limits are switched off on Avalon Flow's computer.",
      "To turn them on, set AVALON_AGENT_WORK_LIMITS=true where Avalon Flow is installed.",
    ]);
    expect(avalonLimitsOffLines("co_owner")).toEqual(avalonLimitsOffLines("owner"));
    for (const viewer of ["member", null, undefined] as const)
      expect(avalonLimitsOffLines(viewer)).toEqual([
        "Limits are switched off on Avalon Flow's computer.",
      ]);
  });

  it("reads a view that doesn't say as on, since an older host still applies its limits", () => {
    expect([{ limitsOn: false }, { limitsOn: true }, {}, null].map(avalonLimitsOn)).toEqual([
      false,
      true,
      true,
      true,
    ]);
  });
});
