import type { NavigationState, PartialState } from "@react-navigation/native";

/**
 * The root routes an Avalon-only app keeps besides Avalon's own screens: Home, pairing, and the settings
 * that are about this app. Everything else is a coding screen, which that build never registers,
 * so a route added upstream stays out until it is listed here.
 */
export const AVALON_ONLY_SHARED_ROUTES = [
  "Home",
  "Settings",
  "SettingsAppearance",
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
 * Whether a link's state is Home alone. Navigating there would push a second Home over whatever
 * is open, so the app resets to it instead.
 */
export function isHomeLinkState(state: LinkState | undefined): boolean {
  return state?.routes.length === 1 && state.routes[0]?.name === "Home";
}
