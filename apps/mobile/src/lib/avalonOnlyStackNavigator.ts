import { CommonActions, getStateFromPath, type StaticConfig } from "@react-navigation/native";
import type { NativeStackTypeBag } from "@react-navigation/native-stack";
import { avalonJoinFragmentAsQuery } from "@t3tools/shared/avalonJoinLink";
import { createElement, type ComponentProps } from "react";
import { Platform } from "react-native";
import { startDevAutoConnect, withoutPairingTarget } from "../features/connection/devAutoConnect";
import { createWorkspaceStackNavigator as createPlatformStackNavigator } from "../features/layout/createWorkspaceStackNavigator";
import { AdaptiveWorkspaceLayout as PlatformWorkspaceLayout } from "../features/layout/AdaptiveWorkspaceLayout";
import { AppHomeScreen } from "../features/layout/workspace/AppHomeScreen";
import { pageRoute } from "../features/layout/route-options";
import { withAvalonUpdateGate } from "../features/chats/AvalonUpdateScreen";
import { withAvalonScreenBoundary } from "../features/chats/components/AvalonScreenBoundary";
import { AvalonAiAccountsScreen } from "../features/chats/AvalonAiAccountsScreen";
import { AVALON_SCREENS } from "../features/chats/routes";
import { avalonLinkLanding } from "../features/chats/avalonLinkLanding";
import { readAvalonIsHome } from "../features/chats/state/avalonHome";
import { rootNavigationRef } from "./rootNavigation";
import { CONNECT_TO_TEAM } from "../features/chats/avalonOnlyCopy";
import { AVALON_ONLY } from "./avalonOnly";
import { AvalonSheetGround } from "./avalonSheetCover";
import * as avalonRoutes from "./avalonOnlyRoutes";

const AVALON_ONLY_ROUTES = AVALON_ONLY
  ? avalonRoutes.avalonOnlyRouteNames(Object.keys(AVALON_SCREENS))
  : null;

export function avalonOnlyStateFromPath(...[path, options]: Parameters<typeof getStateFromPath>) {
  if (AVALON_ONLY_ROUTES === null) return undefined;
  const state = avalonRoutes.avalonOnlyLinkState(
    getStateFromPath(avalonJoinFragmentAsQuery(path), options),
    AVALON_ONLY_ROUTES,
  );
  const settings = avalonRoutes.avalonOnlySettingsLinkState(state);
  return startDevAutoConnect(withoutPairingTarget(settings));
}

// Settings → Avalon Flow belongs to the Settings tab, not over Home.
const AVALON_LINKED_ROUTES = new Set(
  Object.keys(AVALON_SCREENS).filter((name) => name !== "SettingsAvalon"),
);

export const avalonOnlyActionFromState = (
  state: Parameters<typeof avalonRoutes.isHomeLinkState>[0],
) => {
  const current = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
  if (AVALON_ONLY_ROUTES !== null) {
    if (avalonRoutes.isHomeLinkState(state))
      return CommonActions.reset({
        index: 0,
        routes: [{ name: "Home", params: { avalonOpenChats: true } }],
      });
    const settingsAction = avalonRoutes.avalonOnlySettingsLinkAction(state, current);
    if (settingsAction !== undefined) return settingsAction;
  }
  return avalonLinkLanding({
    link: state,
    current,
    avalonIsHome: readAvalonIsHome(),
    avalonRoutes: AVALON_LINKED_ROUTES,
  });
};

type StackConfig = StaticConfig<NativeStackTypeBag> & { readonly screens: object };

/**
 * The root stack with Avalon in it: Avalon's screens, a Home that opens Avalon wherever Avalon is home, and in a
 * Avalon-only build Avalon's pairing title and only the routes that build keeps.
 */
export const createWorkspaceStackNavigator = <const Config extends StackConfig>(config: Config) =>
  createPlatformStackNavigator(withAvalon(config));

function withAvalon<Config extends StackConfig>(config: Config) {
  const avalonScreens = withAvalonScreenBoundary(withAvalonUpdateGate(AVALON_SCREENS));
  const screens: Record<string, unknown> = {};
  for (const [name, screen] of Object.entries(config.screens)) {
    if (name === "SettingsLegal") Object.assign(screens, avalonScreens);
    screens[name] = screen;
  }
  // If T3 renames SettingsLegal, Avalon's screens still register, at the end.
  Object.assign(screens, { ...avalonScreens, ...screens });
  screens.Home = { ...(screens.Home as object), screen: AppHomeScreen };
  if (AVALON_ONLY) {
    Object.assign(
      screens,
      withAvalonScreenBoundary({
        SettingsProviderAccounts: {
          ...(screens.SettingsProviderAccounts as object),
          screen: AvalonAiAccountsScreen,
        },
      }),
    );
    for (const name of ["SettingsEnvironmentNew", "ConnectionsNew"]) {
      const screen = screens[name] as { readonly options?: object } | undefined;
      if (screen === undefined) continue;
      screens[name] = avalonRoutes.avalonOnlyPairingScreen(screen, pageRoute(), CONNECT_TO_TEAM);
    }
  }
  return {
    ...(config as StackConfig),
    screens: avalonRoutes.avalonOnlyScreens(screens, AVALON_ONLY_ROUTES),
  } as Config & { readonly screens: Config["screens"] & typeof AVALON_SCREENS };
}

/**
 * Android's workspace shell draws the coding rail, sidebar and bottom bar around every page; in a
 * Avalon-only build the pages are a plain stack, without the coding command palette beside them.
 */
function AndroidWorkspaceLayout(props: ComponentProps<typeof PlatformWorkspaceLayout>) {
  return createElement(
    AvalonSheetGround,
    null,
    !AVALON_ONLY
      ? createElement(PlatformWorkspaceLayout, props)
      : // RootStackLayout passes `[stack, overlay]`; index 0 is the stack.
        Array.isArray(props.children)
        ? props.children[0]
        : props.children,
  );
}

export const AdaptiveWorkspaceLayout =
  Platform.OS === "android" ? AndroidWorkspaceLayout : PlatformWorkspaceLayout;
