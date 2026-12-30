import { AVALON_ONLY } from "../../lib/avalonOnly";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import type { AppBarAction, AppBarMenu, AppBarMenuItem, AppBarProps } from "./AppBar.types";
import type { AppSymbolName } from "./AppSymbol";

/** Every header button, on both platforms: never shrunk to fit. */
export const HEADER_BUTTON = 48;

/** A bar's title grows with the text to 1.5×, so it keeps one readable line beside the buttons. */
export const HEADER_TITLE_MAX_SCALE = 1.5;

/** The title's own text scale: the system's, stopped at 1.5×. */
export const headerTitleScale = (fontScale: number) =>
  Math.min(Math.max(fontScale, 1), HEADER_TITLE_MAX_SCALE);

/** Home is shared with the coding workspace. Its owner, not the tab name, picks the title. */
export function avalonHomeTitleStyle(fontScale: number, home: "avalon" | "coding") {
  return home === "avalon"
    ? {
        fontSize: MOBILE_TYPOGRAPHY.title.fontSize * headerTitleScale(fontScale),
        fontWeight: "700" as const,
      }
    : undefined;
}

export function isAvalonHeaderRoute(route: string | undefined) {
  return AVALON_ONLY || route?.startsWith("Avalon") || route === "SettingsAvalon";
}

export function avalonHeaderOptions(fontScale: number, route: string | undefined) {
  return isAvalonHeaderRoute(route)
    ? { headerTitleStyle: avalonHomeTitleStyle(fontScale, "avalon") }
    : {};
}

export function shouldAutoFitAvalonTitle(input: {
  readonly route: string | undefined;
  readonly title: string | undefined;
  readonly subtitle: string | null | undefined;
  readonly hasTitleMenu: boolean;
  readonly hasTitleContent: boolean;
}) {
  return (
    isAvalonHeaderRoute(input.route) &&
    !input.hasTitleMenu &&
    !input.hasTitleContent &&
    !input.subtitle &&
    typeof input.title === "string" &&
    input.title.length > 14
  );
}

/**
 * Room the title keeps beside a bar's buttons: at least 112, or about its own width (11 per
 * letter of a 21-point title, plus its inset), growing with its text.
 */
export function headerTitleRoom(fontScale: number, title = "") {
  return Math.round(Math.max(112, title.length * 11 + 16) * headerTitleScale(fontScale));
}

/**
 * How many buttons fit after the title's room: at most four on a phone, six on a wide bar.
 * `leading` and `trailing` count the buttons the bar draws outside this plan (Back, a confirm).
 */
export function headerButtonRoom(input: {
  readonly width: number;
  readonly fontScale: number;
  readonly title?: string | undefined;
  readonly leading: number;
  readonly trailing: number;
  /** The bar's own side padding and the gap after its title. */
  readonly inset: number;
}) {
  const free =
    input.width -
    input.inset -
    (input.leading + input.trailing) * HEADER_BUTTON -
    headerTitleRoom(input.fontScale, input.title);
  const limit = (input.width >= 600 ? 6 : 4) - input.trailing;
  return Math.max(0, Math.min(Math.floor(free / HEADER_BUTTON), limit));
}

export function iosHeaderRoom(
  bar: AppBarProps,
  screen: { readonly width: number; readonly fontScale: number },
  sidebar: boolean,
  inspector: boolean,
) {
  return headerButtonRoom({
    width: screen.width,
    fontScale: screen.fontScale,
    title: bar.title,
    leading: bar.onClose || bar.onBack || bar.onBackToList || sidebar ? 1 : 0,
    trailing: (bar.trailing ? 1 : 0) + (bar.confirm ? 1 : 0) + (inspector ? 1 : 0),
    inset: 32,
  });
}

export type HeaderEntry<Action, Menu> =
  | { readonly kind: "action"; readonly item: Action }
  | { readonly kind: "menu"; readonly item: Menu };

const symbolName = (icon: AppSymbolName, platform: "ios" | "android") =>
  typeof icon === "string" ? icon : icon[platform];

/** What stands over a menu's rows. Under "…" and "+" a title says only "More" or "Add", so it names the button. */
export const headerMenuHeading = (menu: Pick<AppBarMenu, "icon" | "status" | "title">) =>
  menu.status ?? (menu.icon === "ellipsis" || menu.icon === "plus" ? undefined : menu.title);

const isGenericMoreTitle = (title: string | undefined, moreTitle: string | undefined) =>
  title === undefined ||
  title === "More" ||
  title === "More actions" ||
  (moreTitle !== undefined && title === moreTitle);

/**
 * Keeps primary search, add and Settings, then fills room with optional search, menus and actions.
 * Anything left goes into one overflow: the page's generic More menu (`ellipsis`), or a new More
 * menu with any topic-named `ellipsis` menu (such as "Your layout") nested as its own submenu.
 */
export function fitHeader<
  Action extends Pick<AppBarAction, "primary" | "overflowOnly">,
  Menu extends Pick<AppBarMenu, "icon" | "primary" | "drawn"> & { readonly title?: string },
>(input: {
  readonly search?: Action | undefined;
  readonly actions: ReadonlyArray<Action>;
  readonly menus: ReadonlyArray<Menu>;
  readonly room: number;
  readonly platform: "ios" | "android";
  readonly moreTitle?: string | undefined;
}) {
  const more = input.menus.find((menu) => symbolName(menu.icon, input.platform) === "ellipsis");
  const menus = input.menus.filter((menu) => menu !== more);
  const primaryMenus = menus.filter((menu) => menu.primary === true);
  const primaryActions = input.actions.filter((a) => a.primary === true && !a.overflowOnly);
  const rest: ReadonlyArray<HeaderEntry<Action, Menu>> = [
    ...(input.search === undefined ? [] : [{ kind: "action" as const, item: input.search }]),
    ...menus
      .filter((menu) => menu.primary !== true)
      .map((item) => ({ kind: "menu" as const, item })),
    ...input.actions
      .filter((action) => action.primary !== true && !action.overflowOnly)
      .map((item) => ({ kind: "action" as const, item })),
  ];
  const forced = input.actions.filter((action) => action.overflowOnly === true);
  const free = input.room - primaryActions.length - primaryMenus.length;
  const pinned = input.search?.primary ? 1 : 0;
  const overflow = more !== undefined || forced.length > 0 || rest.length > Math.max(pinned, free);
  const shown = overflow ? rest.slice(0, Math.max(pinned, free - 1)) : rest;
  const folded = rest.slice(shown.length);
  const nestMore =
    more !== undefined && folded.length > 0 && !isGenericMoreTitle(more.title, input.moreTitle);
  return {
    shown,
    primaryMenus,
    primaryActions,
    overflow: overflow
      ? nestMore
        ? {
            more: undefined,
            folded: [...folded, { kind: "menu" as const, item: more }],
            forced,
            drawn: more.drawn,
          }
        : { more, folded, forced, drawn: more?.drawn }
      : null,
  };
}

type Foldable = Pick<
  AppBarAction,
  | "accessibilityLabel"
  | "icon"
  | "onPress"
  | "disabled"
  | "loading"
  | "selected"
  | "subtitle"
  | "destructive"
>;

/** The overflow's rows: the page's More items first, then what didn't fit, then Refresh. */
export function headerOverflowItems(
  overflow: {
    readonly more: Pick<AppBarMenu, "items"> | undefined;
    readonly folded: ReadonlyArray<
      HeaderEntry<Foldable, Pick<AppBarMenu, "title" | "icon" | "items">>
    >;
    readonly forced: ReadonlyArray<Foldable>;
  },
  platform: "ios" | "android",
): AppBarMenuItem[] {
  const row = (action: Foldable, id: string): AppBarMenuItem => ({
    id,
    title: action.accessibilityLabel,
    icon: symbolName(action.icon, platform),
    ...(action.subtitle === undefined ? {} : { subtitle: action.subtitle }),
    disabled: action.disabled === true || action.loading === true,
    selected: action.selected === true,
    destructive: action.destructive === true,
    onPress: action.onPress,
  });
  const rows: AppBarMenuItem[] = [
    ...(overflow.more?.items ?? []),
    ...overflow.folded.map((entry, index) =>
      entry.kind === "menu"
        ? {
            id: `overflow:${index}`,
            title: entry.item.title,
            icon: symbolName(entry.item.icon, platform),
            items: entry.item.items,
          }
        : row(entry.item, `overflow:${index}`),
    ),
    ...overflow.forced.map((action, index) => row(action, `overflow:last:${index}`)),
  ];
  return platform === "android" ? destructiveLast(rows) : rows;
}

/** Android draws a menu's sections as one run of rows, so a red row ending a section isn't last. */
function destructiveLast(items: ReadonlyArray<AppBarMenuItem>): AppBarMenuItem[] {
  const rows = items.flatMap((item): ReadonlyArray<AppBarMenuItem> =>
    "items" in item && item.inline && !item.title ? destructiveLast(item.items) : [item],
  );
  const red = (item: AppBarMenuItem) => !("items" in item) && item.destructive === true;
  return [...rows.filter((item) => !red(item)), ...rows.filter(red)];
}

/**
 * The right side of an iOS bar, in UIKit's order (from the edge inwards): the overflow, the
 * primary buttons, what fits, then search. A bar with neither primary nor search keeps UIKit's own
 * overflow, so T3's coding screens are unchanged: they pass their `plain` entries.
 */
export function iosHeaderEntries({
  search,
  plain,
  ...input
}: {
  readonly search?: AppBarAction | "native" | undefined;
  readonly plain?: ReadonlyArray<HeaderEntry<AppBarAction, AppBarMenu>>;
  readonly actions: ReadonlyArray<AppBarAction>;
  readonly menus: ReadonlyArray<AppBarMenu>;
  readonly room: number;
  readonly moreTitle: string;
}): ReadonlyArray<HeaderEntry<AppBarAction, AppBarMenu>> {
  const action = (item: AppBarAction) => ({ kind: "action" as const, item });
  const menu = (item: AppBarMenu) => ({ kind: "menu" as const, item });
  if (!search && ![...input.menus, ...input.actions].some((item) => item.primary === true)) {
    return plain ?? [...input.actions.map(action), ...input.menus.map(menu)];
  }
  const fit = fitHeader({ ...input, platform: "ios", room: input.room - (search ? 1 : 0) });
  const overflow: AppBarMenu[] =
    fit.overflow === null
      ? []
      : [
          {
            ...(fit.overflow.more ?? { title: input.moreTitle, icon: "ellipsis" }),
            ...(fit.overflow.drawn === undefined ? {} : { drawn: fit.overflow.drawn }),
            items: headerOverflowItems(fit.overflow, "ios"),
          },
        ];
  return [
    ...overflow.map(menu),
    ...fit.primaryActions.map(action).reverse(),
    ...fit.primaryMenus.map(menu).reverse(),
    ...fit.shown.filter((entry) => entry.kind === "action"),
    ...fit.shown.filter((entry) => entry.kind === "menu"),
    ...(search && search !== "native" ? [action(search)] : []),
  ];
}
