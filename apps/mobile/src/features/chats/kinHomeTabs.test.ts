import { describe, expect, it } from "vite-plus/test";

import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import type { EnvironmentId } from "@t3tools/contracts";

import {
  kinHomeEnded,
  kinHomeTabBody,
  kinMountedTabs,
  kinNewlyEnded,
  kinTabThemes,
} from "./kinHomeTabs";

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

describe("kinHomeEnded", () => {
  const a = "env-a" as EnvironmentId;
  const b = "env-b" as EnvironmentId;
  const on = (environmentId: EnvironmentId, connected: boolean): KinHost => ({
    _tag: "host",
    environmentId,
    connected,
    probe: { _tag: "pending" },
  });

  it("ends Home only for the company on screen, so another paired company stays usable", () => {
    expect(kinHomeEnded(on(b, true), [a], [a])).toBeNull();
    expect(kinHomeEnded(on(a, false), [a], [a])).toBe("teammate");
  });

  it("treats an owner's signed-out phone like a teammate's ended access", () => {
    expect(kinHomeEnded(on(a, false), [a], [])).toBe("owner");
  });

  it("never ends Home for a session the host did not reject", () => {
    expect(kinHomeEnded(on(a, false), [], [])).toBeNull();
    expect(kinHomeEnded(on(a, true), [], [])).toBeNull();
  });
});

describe("kinTabThemes", () => {
  it("draws a tab afresh when it comes back after the theme changed while it was hidden", () => {
    const filesShown = kinTabThemes(null, "files", "light");
    const chatsShown = kinTabThemes(filesShown, "chats", "light");
    const switched = kinTabThemes(chatsShown, "chats", "dark");
    expect(switched.fresh).toEqual({});
    const back = kinTabThemes(switched, "files", "dark");
    expect(back.fresh).toEqual({ files: 1 });
    expect(kinTabThemes(kinTabThemes(back, "chats", "dark"), "files", "dark").fresh).toEqual({
      files: 1,
    });
  });

  it("keeps the showing tab and tabs hidden through no switch as they are", () => {
    const first = kinTabThemes(null, "chats", "light");
    const switched = kinTabThemes(first, "chats", "dark");
    expect(switched.fresh).toEqual({});
    expect(kinTabThemes(switched, "chats", "dark")).toBe(switched);
    expect(kinTabThemes(kinTabThemes(switched, "tasks", "dark"), "chats", "dark").fresh).toEqual(
      {},
    );
  });
});
