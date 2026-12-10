import { describe, expect, it } from "vite-plus/test";

import { kinHomeTabBody, kinMountedTabs, kinNewlyEnded } from "./kinHomeTabs";

describe("kinMountedTabs", () => {
  it("a visited tab stays mounted when another is opened", () => {
    const offered = ["chats", "tasks", "money"];
    const first = kinMountedTabs([], "chats", offered);
    const second = kinMountedTabs(first, "tasks", offered);
    expect(second).toEqual(["chats", "tasks"]);
    expect(kinMountedTabs(second, "chats", offered)).toBe(second);
  });

  it("a tab no longer offered is dropped", () => {
    expect(kinMountedTabs(["chats", "money", "tasks"], "tasks", ["chats", "tasks"])).toEqual([
      "chats",
      "tasks",
    ]);
  });

  it("an unvisited tab is not mounted", () => {
    expect(kinMountedTabs(["chats"], "files", ["chats", "tasks", "money", "files"])).toEqual([
      "chats",
      "files",
    ]);
  });
});

describe("kinHomeTabBody", () => {
  it.each(["chats", "tasks", "money", "clients", "files", "list:L-1"])(
    "%s says access ended and draws no company data once the host ends it",
    (tab) => {
      expect(
        kinHomeTabBody({ tab, accessEnded: true, list: tab.startsWith("list:"), work: true }),
      ).toBe("accessEnded");
    },
  );

  it("draws each place while access lasts", () => {
    expect(kinHomeTabBody({ tab: "tasks", accessEnded: false, list: false, work: true })).toBe(
      "place",
    );
    expect(kinHomeTabBody({ tab: "list:L-1", accessEnded: false, list: true, work: true })).toBe(
      "list",
    );
    expect(kinHomeTabBody({ tab: "chats", accessEnded: false, list: false, work: true })).toBe(
      "chats",
    );
  });
});

describe("kinNewlyEnded", () => {
  it("names only the access that ended since the last look, so each company is dropped once", () => {
    expect(kinNewlyEnded([], ["env-a"])).toEqual(["env-a"]);
    expect(kinNewlyEnded(["env-a"], ["env-a", "env-b"])).toEqual(["env-b"]);
    expect(kinNewlyEnded(["env-a", "env-b"], ["env-b"])).toEqual([]);
  });
});
