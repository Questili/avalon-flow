import { describe, expect, it } from "vite-plus/test";

import { kinHomeOpensSpace, kinHomeTabBody, kinTabOpensSpace } from "./kinHomeTabs";

const withSpaces = [{ id: "tasks" }, { id: "money" }, { id: "clients" }, { id: "projects" }];

describe("work homes open as Spaces", () => {
  it("opens a starter Prospects the host leaves unlisted, and keeps an older host's places", () => {
    expect(kinHomeOpensSpace("prospects", withSpaces)).toBe(true);
    expect(kinHomeOpensSpace("tasks", withSpaces)).toBe(true);
    expect(kinHomeOpensSpace("prospects", [])).toBe(false);
    expect(kinHomeOpensSpace("tasks", [])).toBe(false);
    // Money left out by the host is closed to this person: its place says why.
    expect(kinHomeOpensSpace("money", [{ id: "tasks" }])).toBe(false);
    expect(kinHomeOpensSpace("projects", [{ id: "projects", archived: true }])).toBe(false);
    expect(
      kinHomeOpensSpace("prospects", [...withSpaces, { id: "prospects", archived: true }]),
    ).toBe(false);
  });

  it("draws a dock tab's Space before the host answers, then follows what it lists", () => {
    for (const tab of ["tasks", "money", "clients"])
      expect(kinTabOpensSpace(tab, false, null)).toBe(true);
    expect(kinTabOpensSpace("tasks", false, [])).toBe(false);
    expect(kinTabOpensSpace("money", true, withSpaces)).toBe(true);
    expect(kinTabOpensSpace("files", false, null)).toBe(false);
    expect(kinTabOpensSpace("deals", false, withSpaces)).toBe(true);
    expect(kinTabOpensSpace("deals", false, [])).toBe(false);
    const body = (tab: string, spaces: typeof withSpaces | null) =>
      kinHomeTabBody({
        tab,
        space: kinTabOpensSpace(tab, false, spaces),
        accessEnded: false,
        work: true,
      });
    expect(body("deals", withSpaces)).toEqual({ _tag: "space", space: "prospects" });
    expect(body("deals", [])).toEqual({ _tag: "place", place: "clients", searchDeals: true });
    expect(body("money", null)).toEqual({ _tag: "space", space: "money" });
    expect(body("money", [])).toEqual({ _tag: "place", place: "money", searchDeals: false });
  });
});
