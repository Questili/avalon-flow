import { describe, expect, it } from "vite-plus/test";
import { kinDockShownBadges } from "./kinBar";

import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { type EnvironmentId } from "@t3tools/contracts";

import {
  kinHomeEnded,
  kinMountedTabs,
  kinNewlyEnded,
  kinPhoneTabBody,
  kinTabThemes,
} from "./kinHomeTabs";
import {
  buildKinPhoneCachedDock,
  kinPhoneColdOpenDock,
  kinPhoneDockActiveReplace,
  kinPhoneDockBadges,
  kinPhoneDockLayout,
  kinPhoneTabNow,
  kinPhoneDockMutate,
  normalizeKinPhoneCachedDock,
} from "./kinPhoneDock";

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

describe("dynamic Spaces phone shell dock", () => {
  const spaces = [
    { space: "clinic", name: "Clinic", paused: false },
    { space: "stock", name: "Stock", paused: false },
    { space: "repairs", name: "Repairs", paused: false },
    { space: "old_desk", name: "Old desk", paused: true },
  ] as const;

  it("draws only Home, Chats, Files, and dynamic Spaces, and rejects hard-coded domain tabs", () => {
    expect(kinPhoneTabBody({ tab: "chats", accessEnded: false, company: true })).toEqual({
      _tag: "chats",
    });
    expect(kinPhoneTabBody({ tab: "files", accessEnded: false, company: true })).toEqual({
      _tag: "files",
    });
    expect(kinPhoneTabBody({ tab: "waiting", accessEnded: false, company: true })).toEqual({
      _tag: "waiting",
    });
    expect(kinPhoneTabBody({ tab: "engine:clinic", accessEnded: false, company: true })).toEqual({
      _tag: "engine",
      space: "clinic",
    });
    for (const rejected of [
      "tasks",
      "money",
      "clients",
      "deals",
      "space:tasks",
      "engine:",
      "engine:Bad-Id",
    ]) {
      expect(kinPhoneTabBody({ tab: rejected, accessEnded: false, company: true })).toEqual({
        _tag: "chats",
      });
    }
    for (const tab of ["chats", "files", "waiting", "engine:clinic"]) {
      expect(kinPhoneTabBody({ tab, accessEnded: true, company: true })).toEqual({
        _tag: "accessEnded",
      });
    }
    expect(kinPhoneTabBody({ tab: "engine:clinic", accessEnded: false, company: false })).toEqual({
      _tag: "chats",
    });
  });

  it("builds Home, Chats, Files plus up to two chosen Spaces, or the first two of the starting order", () => {
    const empty = kinPhoneDockLayout({ spaces: [], chosen: null, start: ["clinic"] });
    expect(empty.tabs).toEqual(["waiting", "chats", "files"]);
    expect(empty.pinnedSpaces).toEqual([]);
    expect(empty.unpinnedSpaces).toEqual([]);

    const byDefault = kinPhoneDockLayout({
      spaces: [
        { space: "old_desk", name: "Old desk", paused: true },
        { space: "clinic", name: "Clinic", paused: false },
        { space: "stock", name: "Stock", paused: false },
      ],
      chosen: null,
      start: ["clinic", "stock", "old_desk"],
    });
    expect(byDefault.tabs).toEqual(["waiting", "chats", "files", "engine:clinic", "engine:stock"]);
    expect(byDefault.titles).toEqual({ "engine:clinic": "Clinic", "engine:stock": "Stock" });
    expect(byDefault.unpinnedSpaces.map((s) => s.space)).toEqual(["old_desk"]);

    // Explicit empty choice pins zero Spaces while keeping all live Spaces in the sheet.
    const none = kinPhoneDockLayout({ spaces, chosen: [], start: ["clinic"] });
    expect(none.tabs).toEqual(["waiting", "chats", "files"]);
    expect(none.unpinnedSpaces.map((s) => s.space)).toEqual([
      "clinic",
      "stock",
      "repairs",
      "old_desk",
    ]);

    // Custom order drops Spaces the person lost access to and stays capped at 2.
    const chosen = kinPhoneDockLayout({
      spaces,
      chosen: ["revoked", "repairs", "clinic", "stock"],
      start: ["stock", "old_desk"],
    });
    expect(chosen.tabs).toEqual(["waiting", "chats", "files", "engine:repairs", "engine:clinic"]);
    expect(chosen.pinnedSpaces).toEqual(["repairs", "clinic"]);
  });

  it("keeps a chosen Space on the bar as what holds it, with one badge, and as itself once out", () => {
    const inside = { space: "front", name: "Front" };
    const held = [
      { space: "front", name: "Front", paused: false },
      { space: "clinic", name: "Clinic", paused: false, inside },
      { space: "stock", name: "Stock", paused: true, inside },
      { space: "repairs", name: "Repairs", paused: false },
    ];
    const chosen = ["stock", "clinic", "repairs"];
    const layout = kinPhoneDockLayout({ spaces: held, chosen, start: [] });
    expect(layout.pinnedSpaces).toEqual(["front", "repairs"]);
    expect(layout.titles).toEqual({ "engine:front": "Front", "engine:repairs": "Repairs" });
    expect(layout.unpinnedSpaces).toEqual([]);
    expect(kinPhoneTabNow("engine:clinic", layout.places)).toBe("engine:front");
    expect(kinPhoneTabNow("files", layout.places)).toBe("files");
    expect(
      kinPhoneDockBadges({
        unread: null,
        waitingCount: 0,
        spaceCounts: { clinic: 2, stock: 1 },
        places: layout.places,
      }),
    ).toEqual({ "engine:front": "3" });

    // Someone who can open one part still finds it under the holder's name.
    const one = kinPhoneDockLayout({ spaces: [held[1]!], chosen: null, start: ["front"] });
    expect(one.tabs.slice(3)).toEqual(["engine:front"]);
    expect(one.places[0]).toMatchObject({ name: "Front", opens: "clinic" });

    const out = held.map(({ space, name, paused }) => ({ space, name, paused }));
    expect(kinPhoneDockLayout({ spaces: out, chosen, start: [] }).pinnedSpaces).toEqual([
      "stock",
      "clinic",
    ]);
  });

  it("toggles, replaces, reorders, and resets chosen Spaces safely", () => {
    expect(
      kinPhoneDockMutate({
        spaces,
        currentPinned: ["clinic"],
        action: { kind: "toggle", space: "stock" },
      }),
    ).toEqual({ kind: "save", chosen: ["clinic", "stock"] });

    expect(
      kinPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "toggle", space: "repairs" },
      }),
    ).toEqual({ kind: "full", current: ["clinic", "stock"] });

    expect(
      kinPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "toggle", space: "clinic" },
      }),
    ).toEqual({ kind: "save", chosen: ["stock"] });

    expect(
      kinPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "replace", replace: "clinic", add: "repairs" },
      }),
    ).toEqual({ kind: "save", chosen: ["repairs", "stock"] });

    expect(
      kinPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "move", space: "stock", delta: -1 },
      }),
    ).toEqual({ kind: "save", chosen: ["stock", "clinic"] });

    expect(
      kinPhoneDockMutate({
        spaces,
        currentPinned: ["clinic"],
        action: { kind: "reset" },
      }),
    ).toEqual({ kind: "save", chosen: null });

    expect(
      kinPhoneDockActiveReplace({
        target: spaces[2],
        pinnedSpaces: ["clinic", "stock"],
        spaces,
      }),
    ).toBe(spaces[2]);
    expect(
      kinPhoneDockActiveReplace({
        target: spaces[2],
        pinnedSpaces: ["clinic", "repairs"],
        spaces,
      }),
    ).toBeNull();
  });

  it("caches cold-open dynamic dock without allowing legacy domain tabs through, and badges Home and Chats", () => {
    const normalized = normalizeKinPhoneCachedDock({
      v: 1,
      tabs: [
        "chats",
        "tasks",
        "money",
        "files",
        "waiting",
        "engine:clinic",
        "engine:stock",
        "engine:extra",
      ],
      titles: { "engine:clinic": "Clinic", "engine:extra": "Extra" },
      icons: { "engine:clinic": "medical", "engine:stock": "nonsense", "engine:extra": "box" },
    });
    expect(normalized).toEqual({
      tabs: ["chats", "files", "waiting", "engine:clinic", "engine:stock"],
      titles: { "engine:clinic": "Clinic", "engine:stock": "stock" },
      icons: { "engine:clinic": "medical" },
    });
    expect(
      kinPhoneColdOpenDock({
        live: null,
        cached: normalizeKinPhoneCachedDock(
          buildKinPhoneCachedDock({
            tabs: ["chats", "files", "waiting", "engine:clinic"],
            titles: { "engine:clinic": "Clinic" },
            icons: { "engine:clinic": "medical" },
          }),
        ),
      }),
    ).toEqual({
      tabs: ["chats", "files", "waiting", "engine:clinic"],
      titles: { "engine:clinic": "Clinic" },
      icons: { "engine:clinic": "medical" },
      known: false,
    });
    expect(kinPhoneColdOpenDock({ live: null, cached: null })).toEqual({
      tabs: ["waiting", "chats", "files"],
      titles: {},
      icons: {},
      known: false,
    });
    expect(
      kinPhoneDockBadges({
        unread: "5",
        waitingCount: 120,
        spaceCounts: { clinic: 4, stock: 0, gone: 9 },
        places: kinPhoneDockLayout({ spaces, chosen: null, start: [] }).places,
      }),
    ).toEqual({
      chats: "5",
      waiting: "99+",
      "engine:clinic": "4",
    });
    expect(kinPhoneDockBadges({ unread: null, waitingCount: 0 })).toEqual({});
    // News alone is a dot, and what needs the person outranks it.
    const dot = kinPhoneDockBadges({ unread: null, waitingCount: 0, news: true });
    expect([...kinDockShownBadges(["waiting"], dot)]).toEqual([["waiting", ""]]);
    expect(kinPhoneDockBadges({ unread: null, waitingCount: 2, news: true }).waiting).toBe("2");
  });
});

it("draws a badge only on a tab the dock holds", () => {
  expect(
    kinDockShownBadges(["chats", "space:proof-studio", "files"], {
      chats: "4",
      tasks: "2",
      "space:proof-studio": "1",
      "space:unpinned": "7",
    }),
  ).toEqual(
    new Map([
      ["chats", "4"],
      ["space:proof-studio", "1"],
    ]),
  );
  expect(kinDockShownBadges(["chats"], undefined).size).toBe(0);
});
