import type { NavigationState, PartialState } from "@react-navigation/native";

/**
 * The root routes an Avalon-only app keeps besides Avalon's own screens: Home, pairing, and the settings
 * that are about this app. Everything else is a coding screen, which that build never registers,
 * so a route added upstream stays out until it is listed here.
 */
export const AVALON_ONLY_SHARED_ROUTES = [
  "Home",
  // Settings → Language, from Avalon's own Settings.
  "SettingsLanguage",
  // AI account sign-in, from Settings and from the first agent's form when nothing is signed in.
  "SettingsProviderAccounts",
  "SettingsAbout",
  "SettingsOpenSourceLicenses",
  "SettingsOpenSourceLicense",
  "SettingsLegal",
  "SettingsEnvironmentNew",
  "ConnectionsNew",
  // A document attached in an Avalon chat opens in the shared file viewer.
  "ThreadAttachment",
  "ComponentCatalog",
] as const;

/** Settings sub-pages in an Avalon-only build that sit under `SettingsAvalon` (never `Settings`). */
const AVALON_ONLY_SETTINGS_SUBPAGES = new Set([
  "SettingsLanguage",
  "SettingsProviderAccounts",
  "SettingsAbout",
  "SettingsOpenSourceLicenses",
  "SettingsOpenSourceLicense",
  "SettingsEnvironmentNew",
  "AvalonAppearance",
]);

/**
 * The pairing form in an Avalon-only app: a full page with the platform's own Back, never a
 * half-height sheet, which clipped its Code field against the bottom edge and, on iOS, had no
 * way to close but a drag.
 */
export function avalonOnlyPairingScreen<Screen extends { readonly options?: object }>(
  screen: Screen,
  pageOptions: object,
  title: string,
): Screen {
  return { ...screen, options: { ...pageOptions, title } };
}

/** Avalon's own routes an Avalon-only app leaves out: there Home is the chat list. */
const AVALON_ONLY_DROPPED_AVALON_ROUTES = new Set(["AvalonChats"]);

export function avalonOnlyRouteNames(avalonRoutes: ReadonlyArray<string>): ReadonlySet<string> {
  return new Set([
    ...AVALON_ONLY_SHARED_ROUTES,
    ...avalonRoutes.filter((name) => !AVALON_ONLY_DROPPED_AVALON_ROUTES.has(name)),
  ]);
}

/** The screens a build registers: all of them, or only `allowed` when it is Avalon-only. */
export function avalonOnlyScreens<Screens extends Readonly<Record<string, unknown>>>(
  screens: Screens,
  allowed: ReadonlySet<string> | null,
): Screens {
  if (allowed === null) return screens;
  // The navigator's types still name every route; an Avalon-only build only ever opens the kept ones.
  return Object.fromEntries(
    Object.entries(screens).filter(([name]) => allowed.has(name)),
  ) as Screens;
}

type LinkState = PartialState<NavigationState>;
type RouteLike = { readonly name: string; readonly key?: string; readonly params?: object };

/**
 * Where a link opens in an Avalon-only app. A link to a coding screen (a thread, a pull request,
 * usage, a setting this app doesn't have) or to nothing at all opens Home, which is the chat list.
 */
export function avalonOnlyLinkState(
  state: LinkState | undefined,
  allowed: ReadonlySet<string>,
): LinkState {
  return state !== undefined &&
    state.routes.length > 0 &&
    state.routes.every((route) => allowed.has(route.name))
    ? state
    : { routes: [{ name: "Home" }] };
}

/**
 * Normalizes a parsed link state for Settings routes in an Avalon-only build, anchoring sub-pages
 * under `SettingsAvalon` (never inserting T3's unregistered `Settings` route).
 */
export function avalonOnlySettingsLinkState(state: LinkState | undefined): LinkState | undefined {
  if (!state) return state;
  const routes = [...state.routes];
  const hasRoot = routes.some((route) => route.name === "SettingsAvalon");
  const firstSubpage = routes.findIndex((route) => AVALON_ONLY_SETTINGS_SUBPAGES.has(route.name));
  if (firstSubpage < 0 || hasRoot) return state;
  routes.splice(firstSubpage, 0, { name: "SettingsAvalon" });
  return { ...state, index: routes.length - 1, routes };
}

/**
 * Builds the `RESET` action for `settings/*` links while an Avalon-only app is running, landing on
 * `[Home, SettingsAvalon, ...subpage]` without ever referencing T3's unregistered `Settings` route.
 */
export function avalonOnlySettingsLinkAction(
  state: LinkState | undefined,
  current: { readonly key?: string; readonly routes: readonly RouteLike[] } | undefined,
) {
  if (!state || state.routes.length === 0) return undefined;
  const top = state.routes.at(-1);
  if (!top || top.state) return undefined;
  const isSettingsRoot = top.name === "SettingsAvalon";
  const isSettingsSubpage = AVALON_ONLY_SETTINGS_SUBPAGES.has(top.name);
  if (!isSettingsRoot && !isSettingsSubpage) return undefined;
  const home = current?.routes.find((route) => route.name === "Home") ?? { name: "Home" };
  const settingsRoot = current?.routes.find((route) => route.name === "SettingsAvalon") ?? {
    name: "SettingsAvalon",
  };
  const routes: RouteLike[] = [
    home,
    isSettingsRoot
      ? { ...settingsRoot, ...(top.params ? { params: top.params } : {}) }
      : settingsRoot,
    ...(isSettingsSubpage
      ? [{ name: top.name, ...(top.params ? { params: top.params } : {}) }]
      : []),
  ];
  return {
    type: "RESET" as const,
    payload: { index: routes.length - 1, routes },
    ...(current?.key ? { target: current.key } : {}),
  };
}

/**
 * Whether a link's state is Home alone. Navigating there would push a second Home over whatever
 * is open, so the app resets to it instead.
 */
export function isHomeLinkState(state: LinkState | undefined): boolean {
  return state?.routes.length === 1 && state.routes[0]?.name === "Home";
}
