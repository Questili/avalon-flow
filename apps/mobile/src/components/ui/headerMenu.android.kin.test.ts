import { describe, expect, it } from "vite-plus/test";

import type { AppBarAction, AppBarMenu } from "./AppBar.types";
import { foldOverflowIntoMoreMenu, splitAndroidHeaderActions } from "./headerMenu.android";

const noop = () => {};
const search: AppBarAction = {
  accessibilityLabel: "Search",
  icon: "magnifyingglass",
  onPress: noop,
};
const ask: AppBarAction = {
  accessibilityLabel: "Ask Chief of staff",
  icon: "bubble.left",
  onPress: noop,
};
const add: AppBarAction = {
  accessibilityLabel: "New task",
  icon: "plus",
  primary: true,
  onPress: noop,
};
const settings: AppBarAction = {
  accessibilityLabel: "Settings",
  icon: "gearshape",
  primary: true,
  onPress: noop,
};
const refresh: AppBarAction = {
  accessibilityLabel: "Refresh",
  icon: "arrow.clockwise",
  overflowOnly: true,
  onPress: noop,
};
const labels = (actions: ReadonlyArray<AppBarAction>) =>
  actions.map((action) => action.accessibilityLabel);

describe("splitAndroidHeaderActions", () => {
  it("keeps a list's add and Settings as buttons on a phone, folding the rest", () => {
    // Tasks as a tab: AppBar puts Search first, then the screen's actions, then Refresh.
    const split = splitAndroidHeaderActions([search, ask, add, settings, refresh], false);
    expect(labels(split.visibleActions)).toEqual(["Search", "New task", "Settings"]);
    expect(labels(split.overflowActions)).toEqual(["Ask Chief of staff", "Refresh"]);
  });

  it("leaves a bar without a primary action as it was", () => {
    const split = splitAndroidHeaderActions(
      [search, ask, { ...add, primary: false }, refresh],
      false,
    );
    expect(labels(split.visibleActions)).toEqual(["Search"]);
    expect(labels(split.overflowActions)).toEqual(["Ask Chief of staff", "New task", "Refresh"]);
  });

  it("shows three plain buttons on a wide bar, as before", () => {
    const split = splitAndroidHeaderActions(
      [search, ask, { ...add, primary: false }, refresh],
      true,
    );
    expect(labels(split.visibleActions)).toEqual(["Search", "Ask Chief of staff", "New task"]);
  });
});

describe("foldOverflowIntoMoreMenu", () => {
  const more: AppBarMenu = {
    title: "More",
    icon: "ellipsis",
    items: [{ id: "copy", title: "Copy text", onPress: noop }],
  };
  const contents: AppBarMenu = { title: "Contents", icon: "text.alignleft", items: [] };

  it("lists Refresh under the screen's own More menu instead of a second ⋮", () => {
    let refreshed = 0;
    const folded = foldOverflowIntoMoreMenu(
      [{ ...refresh, onPress: () => refreshed++ }],
      [contents, more],
    );
    expect(folded.actions).toEqual([]);
    expect(folded.menus?.[0]).toBe(contents);
    const items = folded.menus?.[1]?.items ?? [];
    expect(items.map((item) => item.title)).toEqual(["Copy text", "Refresh"]);
    const last = items.at(-1);
    if (last !== undefined && "onPress" in last) last.onPress();
    expect(refreshed).toBe(1);
  });

  it("keeps the overflow when the screen has no More menu", () => {
    const folded = foldOverflowIntoMoreMenu([search, refresh], [contents]);
    expect(labels(folded.actions ?? [])).toEqual(["Search", "Refresh"]);
    expect(folded.menus).toEqual([contents]);
  });
});
