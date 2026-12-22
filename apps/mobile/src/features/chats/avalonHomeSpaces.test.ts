import { describe, expect, it } from "vite-plus/test";

import { avalonHomeOpensSpace, avalonHomeTabBody, avalonTabOpensSpace } from "./avalonHomeTabs";

const withSpaces = [{ id: "tasks" }, { id: "money" }, { id: "clients" }, { id: "projects" }];

describe("work homes open as Spaces", () => {
  it("opens a starter Prospects the host leaves unlisted, and keeps an older host's places", () => {
    expect(avalonHomeOpensSpace("prospects", withSpaces)).toBe(true);
    expect(avalonHomeOpensSpace("tasks", withSpaces)).toBe(true);
    expect(avalonHomeOpensSpace("prospects", [])).toBe(false);
    expect(avalonHomeOpensSpace("tasks", [])).toBe(false);
    // Money left out by the host is closed to this person: its place says why.
    expect(avalonHomeOpensSpace("money", [{ id: "tasks" }])).toBe(false);
    expect(avalonHomeOpensSpace("projects", [{ id: "projects", archived: true }])).toBe(false);
    expect(
      avalonHomeOpensSpace("prospects", [...withSpaces, { id: "prospects", archived: true }]),
    ).toBe(false);
  });

  it("draws a dock tab's Space before the host answers, then follows what it lists", () => {
    for (const tab of ["tasks", "money", "clients"])
      expect(avalonTabOpensSpace(tab, false, null)).toBe(true);
    expect(avalonTabOpensSpace("tasks", false, [])).toBe(false);
    expect(avalonTabOpensSpace("money", true, withSpaces)).toBe(true);
    expect(avalonTabOpensSpace("files", false, null)).toBe(false);
    expect(avalonTabOpensSpace("deals", false, withSpaces)).toBe(true);
    expect(avalonTabOpensSpace("deals", false, [])).toBe(false);
    const body = (tab: string, spaces: typeof withSpaces | null) =>
      avalonHomeTabBody({
        tab,
        space: avalonTabOpensSpace(tab, false, spaces),
        accessEnded: false,
        work: true,
      });
    expect(body("deals", withSpaces)).toEqual({ _tag: "space", space: "prospects" });
    expect(body("deals", [])).toEqual({ _tag: "place", place: "clients", searchDeals: true });
    expect(body("money", null)).toEqual({ _tag: "space", space: "money" });
    expect(body("money", [])).toEqual({ _tag: "place", place: "money", searchDeals: false });
  });
});
