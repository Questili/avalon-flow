import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import type { AppBarAction, AppBarMenu } from "./AppBar.types";

type Drawn = { readonly label: string; readonly icon: unknown };
type MenuRow = { readonly title?: string; readonly subactions?: ReadonlyArray<MenuRow> };
const screen = { width: 360, fontScale: 1 };
const drawn: Drawn[] = [];
const menus: Array<{ readonly label: string; readonly rows: ReadonlyArray<MenuRow> }> = [];
let menuRows: ReadonlyArray<MenuRow> = [];
const titleFonts: number[] = [];

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  useWindowDimensions: () => screen,
}));
vi.mock("@expo/ui/jetpack-compose", () => ({
  Column: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Text: (props: { readonly children?: ReactNode; readonly style?: { fontSize?: number } }) => {
    if (props.style?.fontSize !== undefined) titleFonts.push(props.style.fontSize);
    return <span>{props.children}</span>;
  },
  RNHostView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("./NativeAppBar.android", () => ({
  NativeAppBar: (props: {
    readonly title?: ReactNode;
    readonly navigationIcon?: ReactNode;
    readonly actions?: ReactNode;
  }) => (
    <div>
      {props.navigationIcon}
      {props.title}
      {props.actions}
    </div>
  ),
}));
vi.mock("./IconButton", () => ({
  IconButton: (props: { readonly accessibilityLabel: string; readonly icon: unknown }) => {
    drawn.push({ label: props.accessibilityLabel, icon: props.icon });
    if (menuRows.length > 0) {
      menus.push({ label: props.accessibilityLabel, rows: menuRows });
      menuRows = [];
    }
    return null;
  },
}));
vi.mock("./AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: (props: {
    readonly actions: ReadonlyArray<MenuRow>;
    readonly children: (open: () => void) => ReactNode;
  }) => {
    menuRows = props.actions;
    return props.children(() => {});
  },
}));
vi.mock("./AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../features/settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 21, lineHeight: 28 }),
}));
vi.mock("./useToolbarLayout", () => ({
  useToolbarLayout: () => ({ height: 48, paddingTop: 0, paddingBottom: 0 }),
}));
vi.mock("./useControlTheme", () => ({ useControlTheme: () => ({ colors: {} }) }));

import { AndroidScreenHeader } from "./AndroidScreenHeader.android";
import {
  fitHeader,
  HEADER_BUTTON,
  headerButtonRoom,
  iosHeaderEntries,
  kinHeaderOptions,
} from "./headerFit";

const noop = () => {};
const act = (label: string, icon: string, more: Partial<AppBarAction> = {}): AppBarAction => ({
  accessibilityLabel: label,
  icon: icon as AppBarAction["icon"],
  onPress: noop,
  ...more,
});
const menu = (title: string, icon: string, more: Partial<AppBarMenu> = {}): AppBarMenu => ({
  title,
  icon: icon as AppBarMenu["icon"],
  items: [{ id: `${title}:one`, title: `${title} item`, onPress: noop }],
  ...more,
});
const search = act("Search", "magnifyingglass", { primary: true });
const settings = act("Settings", "gearshape", { primary: true });
const refresh = act("Refresh", "arrow.clockwise", { overflowOnly: true });
const ask = act("Ask Chief of staff", "bubble.left");
const filter = menu("Filter", "line.3.horizontal.decrease.circle");
const more = menu("More", "ellipsis");

interface Bar {
  readonly back: boolean;
  /** The bar's title; a tab's is its name. */
  readonly title?: string;
  readonly search?: AppBarAction;
  readonly actions: ReadonlyArray<AppBarAction>;
  readonly menus: ReadonlyArray<AppBarMenu>;
  /** What a newcomer must find without opening a menu. */
  readonly mustShow: ReadonlyArray<string>;
}

// Each page's bar as its screen builds it (KinProjectScreen, KinDocScreen, KinClientScreen,
// KinDealScreen, KinWorkItemScreen), for the owner and for a lead, who may edit and add.
const PAGES: Record<string, Bar> = {
  "project, owner": {
    back: true,
    actions: [ask, act("Edit", "pencil"), act("Add a task", "plus", { primary: true })],
    menus: [more],
    mustShow: ["Add a task"],
  },
  "project, lead with several agents": {
    back: true,
    actions: [act("Edit", "pencil"), act("Add a task", "plus", { primary: true })],
    menus: [menu("Ask", "bubble.left"), more],
    mustShow: ["Add a task"],
  },
  "project, member": { back: true, actions: [ask], menus: [more], mustShow: [] },
  "doc, owner": {
    back: true,
    actions: [refresh],
    menus: [menu("Contents", "text.alignleft"), more],
    mustShow: [],
  },
  "client, owner": {
    back: true,
    actions: [refresh],
    menus: [menu("Add", "plus", { primary: true }), more],
    mustShow: ["Add"],
  },
  "deal, lead": {
    back: true,
    actions: [refresh],
    menus: [menu("Move to", "ellipsis")],
    mustShow: [],
  },
  "task, lead": { back: true, actions: [ask, refresh], menus: [more], mustShow: [] },
};

// Each Home tab's bar (KinTasksList, KinClientsList, KinDocsList, KinDealsList, KinListScreen).
const TABS: Record<string, Bar> = {
  // KinChatsScreen: New is the add menu.
  Chats: {
    back: false,
    title: "Avalon Flow",
    search,
    actions: [settings],
    menus: [menu("New", "plus", { primary: true })],
    mustShow: ["New", "Settings"],
  },
  Tasks: {
    back: false,
    search,
    actions: [ask, act("New task", "plus", { primary: true }), settings, refresh],
    menus: [filter],
    mustShow: ["New task", "Settings"],
  },
  Clients: {
    back: false,
    search,
    actions: [
      ask,
      act("Bring in clients", "square.and.arrow.down"),
      act("New client", "plus", { primary: true }),
      settings,
      refresh,
    ],
    menus: [filter],
    mustShow: ["New client", "Settings"],
  },
  Docs: {
    back: false,
    search,
    actions: [ask, act("Ask an agent to start one", "plus", { primary: true }), settings, refresh],
    menus: [filter],
    mustShow: ["Ask an agent to start one", "Settings"],
  },
  Deals: {
    back: false,
    search,
    actions: [ask, act("New deal", "plus", { primary: true }), settings, refresh],
    menus: [filter],
    mustShow: ["New deal", "Settings"],
  },
  Lists: {
    back: false,
    search,
    actions: [
      act("New invoice", "plus", { primary: true }),
      act("List settings", "slider.horizontal.3"),
      settings,
      refresh,
    ],
    menus: [filter],
    mustShow: ["New invoice", "Settings"],
  },
};

const labelsOf = (bar: Bar) => [
  ...(bar.search === undefined ? [] : [bar.search.accessibilityLabel]),
  ...bar.actions.map((a) => a.accessibilityLabel),
  ...bar.menus.filter((m) => m.icon !== "ellipsis").map((m) => m.title),
];
const rowTitles = (rows: ReadonlyArray<MenuRow>): string[] =>
  rows.flatMap((row) => [row.title ?? "", ...rowTitles(row.subactions ?? [])]);

function drawAndroid(bar: Bar, name = "Page") {
  drawn.length = 0;
  menus.length = 0;
  titleFonts.length = 0;
  renderToStaticMarkup(
    <AndroidScreenHeader
      title={bar.title ?? name}
      {...(bar.back ? { onBack: noop } : {})}
      {...(bar.search === undefined ? {} : { search: bar.search })}
      actions={bar.actions}
      menus={bar.menus}
    />,
  );
  const buttons = drawn.filter((b) => b.label !== "Navigate up");
  const overflow = buttons.filter((b) => b.icon === "ellipsis");
  const folded = menus
    .filter((m) => overflow.some((b) => b.label === m.label))
    .flatMap((m) => rowTitles(m.rows));
  expect(titleFonts).toHaveLength(1);
  return { buttons, overflow, folded, titleFont: titleFonts[0]! };
}

const SIZES = [
  { name: "normal text", fontScale: 1 },
  { name: "largest text", fontScale: 2 },
] as const;

describe.each(SIZES)("Android, $name", ({ fontScale }) => {
  it.each(
    [360, 411].flatMap((width) =>
      [
        // A page's title is its own name, which may cut short; a tab's is fixed and must fit.
        ...Object.entries(PAGES).map(([name, bar]): [string, Bar] => [
          name,
          { title: "Brief", ...bar },
        ]),
        ...Object.entries(TABS),
      ].map(([name, bar]) => [width, name, bar] as const),
    ),
  )(
    "%s dp, %s: one overflow at most, the must-haves shown, nothing lost, the title whole",
    (width, name, bar) => {
      screen.width = width;
      screen.fontScale = fontScale;
      const { buttons, overflow, folded, titleFont } = drawAndroid(bar, name);
      expect(overflow.length).toBeLessThanOrEqual(1);
      if (bar.search) {
        expect(buttons[0]?.label).toBe(bar.search.accessibilityLabel);
        expect(folded).not.toContain(bar.search.accessibilityLabel);
      }
      for (const label of bar.mustShow) {
        expect(buttons.map((b) => b.label)).toContain(label);
      }
      for (const label of labelsOf(bar)) {
        const shown = buttons.some((b) => b.label === label);
        expect(shown || folded.includes(label), label).toBe(true);
      }
      // The title stops growing at 1.5×, and fits beside the buttons at about half an em a letter.
      const drawnFont = titleFont * fontScale;
      expect(drawnFont).toBeLessThanOrEqual(21 * 1.5 + 0.01);
      const used = (buttons.length + (bar.back ? 1 : 0)) * HEADER_BUTTON + 24;
      const title = bar.title ?? name;
      expect(width - used, title).toBeGreaterThanOrEqual(title.length * 0.53 * drawnFont);
    },
  );
});

it("brings folded buttons back when there is room", () => {
  screen.width = 800;
  screen.fontScale = 1;
  const { buttons } = drawAndroid(TABS.Tasks!, "Tasks");
  expect(buttons.map((b) => b.label)).toEqual([
    "Search",
    "Filter",
    "Ask Chief of staff",
    "New task",
    "Settings",
    "More actions",
  ]);
});

it("folds other actions first, then menus, then only optional search", () => {
  const order = (primary: boolean) =>
    [6, 5, 4, 3, 2].map((room) =>
      fitHeader({
        ...TABS.Tasks!,
        search: { ...search, primary },
        room,
        platform: "android",
      }).shown.map((entry) =>
        entry.kind === "menu" ? entry.item.title : entry.item.accessibilityLabel,
      ),
    );
  const wide = [["Search", "Filter", "Ask Chief of staff"], ["Search", "Filter"], ["Search"]];
  expect(order(false)).toEqual([...wide, [], []]);
  expect(order(true)).toEqual([...wide, ["Search"], ["Search"]]);
});

describe.each(SIZES)("iOS at 393 pt, $name", ({ fontScale }) => {
  it.each(Object.entries(TABS))(
    "%s keeps add and Settings and at most four buttons",
    (name, bar) => {
      const room = headerButtonRoom({
        width: 393,
        fontScale,
        title: bar.title ?? name,
        leading: 0,
        trailing: 0,
        inset: 32,
      });
      // UIKit places the last entry closest to the title.
      const entries = iosHeaderEntries({ ...bar, room, moreTitle: "More actions" });
      const shown = entries.map((entry) =>
        entry.kind === "menu" ? entry.item.title : entry.item.accessibilityLabel,
      );
      expect(shown.at(-1)).toBe("Search");
      for (const label of bar.mustShow) expect(shown).toContain(label);
      expect(shown.filter((label) => label === "More actions").length).toBeLessThanOrEqual(1);
      expect(entries.length).toBeLessThanOrEqual(4);
      // UIKit draws the first entry at the edge, so Settings sits just inside the overflow.
      expect(shown.slice(0, 2)).toContain("Settings");
    },
  );
});

it("reserves search beside the iOS title even when the other buttons are optional", () => {
  const bar = { actions: [ask], menus: [filter], room: 2, moreTitle: "More" };
  const entries = iosHeaderEntries({ ...bar, search });
  expect(
    entries.map((entry) =>
      entry.kind === "menu" ? entry.item.title : entry.item.accessibilityLabel,
    ),
  ).toEqual(["More", "Search"]);
  // With UIKit's placement item the stack inserts the lens, not the action renderer.
  const native = iosHeaderEntries({ ...bar, search: "native" });
  expect(native).toEqual(entries.slice(0, -1));
  expect(iosHeaderEntries(bar).map((entry) => entry.item)).toEqual([ask, filter]);
});

it("sizes Avalon titles for the same space reserved beside the toolbar buttons", () => {
  expect(kinHeaderOptions(1, "KinWork").headerTitleStyle?.fontSize).toBe(21);
  expect(kinHeaderOptions(1.75, "KinChat").headerTitleStyle?.fontSize).toBe(31.5);
});
