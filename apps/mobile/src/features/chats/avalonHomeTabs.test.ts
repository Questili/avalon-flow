import { describe, expect, it } from "vite-plus/test";
import { avalonDockShownBadges } from "./avalonBar";

import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import {
  avalonEndedByHost,
  avalonHomeEnded,
  avalonMountedTabs,
  avalonNewlyEnded,
  avalonPhoneTabBody,
  avalonTabThemes,
} from "./avalonHomeTabs";
import {
  buildAvalonPhoneCachedDock,
  avalonPhoneColdOpenDock,
  avalonPhoneDockActiveReplace,
  avalonPhoneDockChosen,
  avalonPhoneDockLayout,
  avalonPhoneTabNow,
  avalonPhoneDockMutate,
  normalizeAvalonPhoneCachedDock,
  type AvalonPhoneDockAction,
  type AvalonPhoneDockTab,
} from "./avalonPhoneDock";

describe("avalonMountedTabs", () => {
  it("a visited tab stays mounted when another is opened", () => {
    const offered = ["chats", "tasks", "money"];
    const first = avalonMountedTabs([], "chats", offered);
    const second = avalonMountedTabs(first, "tasks", offered);
    expect(second).toEqual(["chats", "tasks"]);
    expect(avalonMountedTabs(second, "chats", offered)).toBe(second);
  });

  it("a tab no longer offered is dropped", () => {
    expect(avalonMountedTabs(["chats", "money", "tasks"], "tasks", ["chats", "tasks"])).toEqual([
      "chats",
      "tasks",
    ]);
  });

  it("an unvisited tab is not mounted", () => {
    expect(avalonMountedTabs(["chats"], "files", ["chats", "tasks", "money", "files"])).toEqual([
      "chats",
      "files",
    ]);
  });
});

describe("avalonNewlyEnded", () => {
  it("names only the access that ended since the last look, so each company is dropped once", () => {
    expect(avalonNewlyEnded([], ["env-a"])).toEqual(["env-a"]);
    expect(avalonNewlyEnded(["env-a"], ["env-a", "env-b"])).toEqual(["env-b"]);
    expect(avalonNewlyEnded(["env-a", "env-b"], ["env-b"])).toEqual([]);
  });
});

describe("avalonHomeEnded", () => {
  const a = "env-a" as EnvironmentId;
  const b = "env-b" as EnvironmentId;
  const on = (environmentId: EnvironmentId, connected: boolean): AvalonHost => ({
    _tag: "host",
    environmentId,
    connected,
    probe: { _tag: "pending" },
  });

  it("ends Home only for the company on screen, so another paired company stays usable", () => {
    expect(avalonHomeEnded(on(b, true), [a], [a])).toBeNull();
    expect(avalonHomeEnded(on(a, false), [a], [a])).toBe("teammate");
  });

  it("treats an owner's signed-out phone like a teammate's ended access", () => {
    expect(avalonHomeEnded(on(a, false), [a], [])).toBe("owner");
  });

  it("never ends Home for someone signing this phone out themselves", () => {
    // The host refuses the session it just ended, while the phone still has the computer saved.
    const revoked = avalonEndedByHost([a, b], [a], () => true);
    expect(revoked).toEqual([b]);
    expect(avalonHomeEnded(on(a, false), revoked, revoked)).toBeNull();
  });

  it("never ends Home for a session the host did not reject", () => {
    expect(avalonHomeEnded(on(a, false), [], [])).toBeNull();
    expect(avalonHomeEnded(on(a, true), [], [])).toBeNull();
  });
});

describe("avalonTabThemes", () => {
  it("draws a tab afresh when it comes back after the theme changed while it was hidden", () => {
    const filesShown = avalonTabThemes(null, "files", "light");
    const chatsShown = avalonTabThemes(filesShown, "chats", "light");
    const switched = avalonTabThemes(chatsShown, "chats", "dark");
    expect(switched.fresh).toEqual({});
    const back = avalonTabThemes(switched, "files", "dark");
    expect(back.fresh).toEqual({ files: 1 });
    expect(avalonTabThemes(avalonTabThemes(back, "chats", "dark"), "files", "dark").fresh).toEqual({
      files: 1,
    });
  });

  it("keeps the showing tab and tabs hidden through no switch as they are", () => {
    const first = avalonTabThemes(null, "chats", "light");
    const switched = avalonTabThemes(first, "chats", "dark");
    expect(switched.fresh).toEqual({});
    expect(avalonTabThemes(switched, "chats", "dark")).toBe(switched);
    expect(
      avalonTabThemes(avalonTabThemes(switched, "tasks", "dark"), "chats", "dark").fresh,
    ).toEqual({});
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
    expect(avalonPhoneTabBody({ tab: "chats", accessEnded: false, company: true })).toEqual({
      _tag: "chats",
    });
    expect(avalonPhoneTabBody({ tab: "files", accessEnded: false, company: true })).toEqual({
      _tag: "files",
    });
    expect(avalonPhoneTabBody({ tab: "engine:clinic", accessEnded: false, company: true })).toEqual(
      {
        _tag: "engine",
        space: "clinic",
      },
    );
    for (const rejected of [
      "tasks",
      "money",
      "clients",
      "deals",
      "space:tasks",
      "engine:",
      "engine:Bad-Id",
    ]) {
      expect(avalonPhoneTabBody({ tab: rejected, accessEnded: false, company: true })).toEqual({
        _tag: "chats",
      });
    }
    for (const tab of ["chats", "files", "engine:clinic"]) {
      expect(avalonPhoneTabBody({ tab, accessEnded: true, company: true })).toEqual({
        _tag: "accessEnded",
      });
    }
    expect(
      avalonPhoneTabBody({ tab: "engine:clinic", accessEnded: false, company: false }),
    ).toEqual({
      _tag: "chats",
    });
    const finding = { accessEnded: false, company: false, finding: true };
    expect(avalonPhoneTabBody({ tab: "engine:clinic", ...finding })).toEqual({ _tag: "finding" });
    expect(avalonPhoneTabBody({ tab: "chats", ...finding })).toEqual({ _tag: "chats" });
  });

  it("builds Chats, Files plus up to three chosen Spaces, or the first three of the starting order", () => {
    const empty = avalonPhoneDockLayout({ spaces: [], chosen: null, start: ["clinic"] });
    expect(empty.tabs).toEqual(["chats", "files"]);
    expect(empty.pinnedSpaces).toEqual([]);
    expect(empty.unpinnedSpaces).toEqual([]);

    const byDefault = avalonPhoneDockLayout({
      spaces: [
        { space: "old_desk", name: "Old desk", paused: true },
        { space: "clinic", name: "Clinic", paused: false },
        { space: "stock", name: "Stock", paused: false },
      ],
      chosen: null,
      start: ["clinic", "stock", "old_desk"],
    });
    expect(byDefault.tabs).toEqual([
      "chats",
      "files",
      "engine:clinic",
      "engine:stock",
      "engine:old_desk",
    ]);
    expect(byDefault.titles).toEqual({
      "engine:clinic": "Clinic",
      "engine:stock": "Stock",
      "engine:old_desk": "Old desk",
    });
    expect(byDefault.unpinnedSpaces).toEqual([]);

    // Explicit empty choice pins zero Spaces while keeping all live Spaces in the sheet.
    const none = avalonPhoneDockLayout({ spaces, chosen: [], start: ["clinic"] });
    expect(none.tabs).toEqual(["chats", "files"]);
    expect(none.unpinnedSpaces.map((s) => s.space)).toEqual([
      "clinic",
      "stock",
      "repairs",
      "old_desk",
    ]);

    // Custom order drops Spaces the person lost access to and stays capped at 3.
    const chosen = avalonPhoneDockLayout({
      spaces,
      chosen: [
        "engine:revoked",
        "engine:repairs",
        "chats",
        "engine:clinic",
        "engine:stock",
        "engine:old_desk",
      ],
      start: ["stock", "old_desk"],
    });
    expect(chosen.tabs).toEqual(["engine:repairs", "chats", "engine:clinic", "engine:stock"]);
    expect(chosen.pinnedSpaces).toEqual(["repairs", "clinic", "stock"]);
  });

  it("keeps a chosen Space on the bar as what holds it, with one badge, and as itself once out", () => {
    const inside = { space: "front", name: "Front" };
    const held = [
      { space: "front", name: "Front", paused: false },
      { space: "clinic", name: "Clinic", paused: false, inside },
      { space: "stock", name: "Stock", paused: true, inside },
      { space: "repairs", name: "Repairs", paused: false },
    ];
    const chosen = avalonPhoneDockChosen({ v: 1, chosen: ["stock", "clinic", "repairs"] });
    const layout = avalonPhoneDockLayout({ spaces: held, chosen, start: [] });
    expect(layout.pinnedSpaces).toEqual(["front", "repairs"]);
    expect(layout.titles).toEqual({ "engine:front": "Front", "engine:repairs": "Repairs" });
    expect(layout.unpinnedSpaces).toEqual([]);
    expect(avalonPhoneTabNow("engine:clinic", layout.places)).toBe("engine:front");
    expect(avalonPhoneTabNow("files", layout.places)).toBe("files");

    // Someone who can open one part still finds it under the holder's name.
    const one = avalonPhoneDockLayout({ spaces: [held[1]!], chosen: null, start: ["front"] });
    expect(one.tabs.slice(2)).toEqual(["engine:front"]);
    expect(one.places[0]).toMatchObject({ name: "Front", opens: "clinic" });

    const out = held.map(({ space, name, paused }) => ({ space, name, paused }));
    expect(avalonPhoneDockLayout({ spaces: out, chosen, start: [] }).pinnedSpaces).toEqual([
      "stock",
      "clinic",
      "repairs",
    ]);
  });

  it("puts any tab in any place, and swaps or resets the chosen Spaces", () => {
    const tabs = ["chats", "files", "engine:clinic"] as const;
    const act = (action: AvalonPhoneDockAction, on: readonly AvalonPhoneDockTab[] = tabs) =>
      avalonPhoneDockMutate({ spaces, tabs: on, action });
    const full = [...tabs, "engine:stock", "engine:old_desk"] as const;
    expect(act({ kind: "move", from: 2, to: 0 })).toEqual({
      kind: "save",
      chosen: ["engine:clinic", "chats", "files"],
    });
    expect(act({ kind: "move", from: 1, to: 1 })).toEqual({ kind: "noop" });
    expect(act({ kind: "toggle", tab: "engine:stock" })).toEqual({
      kind: "save",
      chosen: [...tabs, "engine:stock"],
    });
    expect(act({ kind: "toggle", tab: "engine:clinic" })).toEqual({
      kind: "save",
      chosen: ["chats", "files"],
    });
    expect(act({ kind: "toggle", tab: "engine:repairs" }, full)).toEqual({ kind: "full" });
    expect(act({ kind: "replace", replace: "engine:clinic", add: "engine:repairs" }, full)).toEqual(
      {
        kind: "save",
        chosen: ["chats", "files", "engine:repairs", "engine:stock", "engine:old_desk"],
      },
    );
    expect(act({ kind: "reset" })).toEqual({ kind: "save", chosen: null });
    expect(avalonPhoneDockActiveReplace({ target: "engine:repairs", tabs: full, spaces })).toBe(
      "engine:repairs",
    );
    expect(avalonPhoneDockActiveReplace({ target: "engine:repairs", tabs, spaces })).toBeNull();
    // The list of all Spaces is one more pin: on the bar only once chosen, and it takes a place.
    expect(act({ kind: "toggle", tab: "spaces" }, full)).toEqual({ kind: "full" });
    expect(act({ kind: "toggle", tab: "spaces" })).toEqual({
      kind: "save",
      chosen: [...tabs, "spaces"],
    });
    const chosen = ["chats", "spaces", "files", "engine:clinic", "engine:stock", "engine:repairs"];
    expect(avalonPhoneDockLayout({ spaces, chosen, start: [] }).tabs).toEqual(chosen.slice(0, 5));
  });

  it("lets Chats and Files off the bar too, down to one tab", () => {
    const act = (tab: AvalonPhoneDockTab, on: readonly AvalonPhoneDockTab[]) =>
      avalonPhoneDockMutate({ spaces, tabs: on, action: { kind: "toggle", tab } });
    expect(act("chats", ["chats", "files", "engine:clinic"])).toEqual({
      kind: "save",
      chosen: ["files", "engine:clinic"],
    });
    expect(act("files", ["files", "engine:clinic"])).toEqual({
      kind: "save",
      chosen: ["engine:clinic"],
    });
    expect(act("engine:clinic", ["engine:clinic"])).toEqual({ kind: "noop" });
    const one = { spaces, chosen: ["engine:clinic"], start: ["stock"] };
    expect(avalonPhoneDockLayout(one).tabs).toEqual(["engine:clinic"]);
    // Chats and Files take no Space's place, so they go back on a bar full of Spaces.
    const full = ["engine:clinic", "engine:stock", "engine:repairs"] as const;
    expect(act("chats", full)).toEqual({ kind: "save", chosen: [...full, "chats"] });
    // Losing the only Space on it leaves the default two, never an empty bar.
    expect(avalonPhoneDockLayout({ ...one, spaces: [] }).tabs).toEqual(["chats", "files"]);
    const cached = { v: 1 as const, tabs: ["start", "engine:clinic"], titles: {}, icons: {} };
    expect(normalizeAvalonPhoneCachedDock(cached)?.tabs).toEqual(["engine:clinic"]);
  });

  it("caches cold-open dynamic dock without allowing legacy domain tabs through, and badges Chats", () => {
    const normalized = normalizeAvalonPhoneCachedDock({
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
        "engine:more",
      ],
      titles: { "engine:clinic": "Clinic", "engine:extra": "Extra" },
      icons: { "engine:clinic": "medical", "engine:stock": "nonsense", "engine:extra": "box" },
    });
    expect(normalized).toEqual({
      tabs: ["chats", "files", "engine:clinic", "engine:stock", "engine:extra"],
      titles: { "engine:clinic": "Clinic", "engine:stock": "stock", "engine:extra": "Extra" },
      icons: { "engine:clinic": "medical", "engine:extra": "box" },
    });
    expect(
      avalonPhoneColdOpenDock({
        live: null,
        cached: normalizeAvalonPhoneCachedDock(
          buildAvalonPhoneCachedDock({
            tabs: ["chats", "files", "engine:clinic"],
            titles: { "engine:clinic": "Clinic" },
            icons: { "engine:clinic": "medical" },
          }),
        ),
      }),
    ).toEqual({
      tabs: ["chats", "files", "engine:clinic"],
      titles: { "engine:clinic": "Clinic" },
      icons: { "engine:clinic": "medical" },
      known: false,
    });
    expect(avalonPhoneColdOpenDock({ live: null, cached: null })).toEqual({
      tabs: ["chats", "files"],
      titles: {},
      icons: {},
      known: false,
    });
  });
});

it("draws a badge only on a tab the dock holds", () => {
  expect(
    avalonDockShownBadges(["chats", "space:proof-studio", "files"], {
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
  expect(avalonDockShownBadges(["chats"], undefined).size).toBe(0);
});
