import { describe, expect, it } from "vite-plus/test";

import {
  avalonSettingDiffers,
  avalonSettingSetAll,
  avalonSettingSpread,
} from "./avalonSettingsSpread.ts";

describe("avalonSettingSpread", () => {
  it.each([
    ["nothing", [], { kind: "none" }],
    ["all on", ["ask", "ask", "ask"], { kind: "same", value: "ask" }],
    ["all off", ["off", "off"], { kind: "same", value: "off" }],
    ["mixed, most off", ["ask", "off", "off"], { kind: "mixed", common: "off" }],
    ["mixed tie, the first thing's", ["ask", "off"], { kind: "mixed", common: "ask" }],
  ])("%s", (_name, values, spread) => {
    expect(avalonSettingSpread<string>(values)).toEqual(spread);
  });

  it("compares with the given equality", () => {
    const spread = avalonSettingSpread(
      [
        [1, 2],
        [1, 2],
      ],
      (a, b) => a.join() === b.join(),
    );
    expect(spread.kind).toBe("same");
  });
});

describe("avalonSettingDiffers", () => {
  it("names only the thing that differs from the rest", () => {
    const spread = avalonSettingSpread(["ask", "ask", "off"]);
    expect(avalonSettingDiffers("off", spread)).toBe(true);
    expect(avalonSettingDiffers("ask", spread)).toBe(false);
    expect(avalonSettingDiffers("off", avalonSettingSpread(["off", "off"]))).toBe(false);
  });
});

describe("avalonSettingSetAll", () => {
  it("writes only the things that don't have the value yet", () => {
    const items = [
      { id: "a", mode: "off" },
      { id: "b", mode: "ask" },
      { id: "c", mode: "off" },
    ];
    expect(avalonSettingSetAll(items, (item) => item.mode, "ask").map((item) => item.id)).toEqual([
      "a",
      "c",
    ]);
    expect(avalonSettingSetAll([{ mode: "ask" }], (item) => item.mode, "ask")).toEqual([]);
  });
});
