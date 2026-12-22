import { CommonActions, getStateFromPath, type StaticConfig } from "@react-navigation/native";
import type { NativeStackTypeBag } from "@react-navigation/native-stack";
import { kinJoinFragmentAsQuery } from "@t3tools/shared/kinJoinLink";
import type { ComponentProps } from "react";
import { Platform } from "react-native";
import { startDevAutoConnect, withoutPairingTarget } from "../features/connection/devAutoConnect";
import { restoreSettingsLinkState } from "../features/settings/settings-navigation";
import { createWorkspaceStackNavigator as createPlatformStackNavigator } from "../features/layout/createWorkspaceStackNavigator";
import { AdaptiveWorkspaceLayout as PlatformWorkspaceLayout } from "../features/layout/AdaptiveWorkspaceLayout";
import { AppHomeScreen } from "../features/layout/workspace/AppHomeScreen";
import { pageRoute } from "../features/layout/route-options";
import { withKinUpdateGate } from "../features/chats/KinUpdateScreen";
import { KIN_SCREENS } from "../features/chats/routes";
import { kinLinkLanding } from "../features/chats/kinLinkLanding";
import { readKinIsHome } from "../features/chats/state/kinHome";
import { rootNavigationRef } from "./rootNavigation";
import { CONNECT_TO_TEAM } from "../features/chats/kinOnlyCopy";
import { KIN_ONLY } from "./kinOnly";
import * as kinRoutes from "./kinOnlyRoutes";

const KIN_ONLY_ROUTES = KIN_ONLY ? kinRoutes.kinOnlyRouteNames(Object.keys(KIN_SCREENS)) : null;

export function kinOnlyStateFromPath(...[path, options]: Parameters<typeof getStateFromPath>) {
  if (KIN_ONLY_ROUTES === null) return undefined;
  const state = kinRoutes.kinOnlyLinkState(
    getStateFromPath(kinJoinFragmentAsQuery(path), options),
    KIN_ONLY_ROUTES,
  );
  const settings = restoreSettingsLinkState(state, undefined);
  return startDevAutoConnect(withoutPairingTarget(settings));
}

// Settings → Avalon Flow belongs to the Settings tab, not over Home.
const KIN_LINKED_ROUTES = new Set(
  Object.keys(KIN_SCREENS).filter((name) => name !== "SettingsKin"),
);

export const kinOnlyActionFromState = (state: Parameters<typeof kinRoutes.isHomeLinkState>[0]) => {
  if (KIN_ONLY_ROUTES !== null && kinRoutes.isHomeLinkState(state))
    return CommonActions.reset({
      index: 0,
      routes: [{ name: "Home", params: { kinOpenChats: true } }],
    });
  return kinLinkLanding({
    link: state,
    current: rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined,
    kinIsHome: readKinIsHome(),
    kinRoutes: KIN_LINKED_ROUTES,
  });
};

type StackConfig = StaticConfig<NativeStackTypeBag> & { readonly screens: object };

/**
 * The root stack with Kin in it: Kin's screens, a Home that opens Kin wherever Kin is home, and in a
 * Kin-only build Kin's pairing title and only the routes that build keeps.
 */
export const createWorkspaceStackNavigator = <const Config extends StackConfig>(config: Config) =>
  createPlatformStackNavigator(withKin(config));

function withKin<Config extends StackConfig>(config: Config) {
  const kinScreens = withKinUpdateGate(KIN_SCREENS);
  const screens: Record<string, unknown> = {};
  for (const [name, screen] of Object.entries(config.screens)) {
    if (name === "SettingsLegal") Object.assign(screens, kinScreens);
    screens[name] = screen;
  }
  // If T3 renames SettingsLegal, Kin's screens still register, at the end.
  Object.assign(screens, { ...kinScreens, ...screens });
  screens.Home = { ...(screens.Home as object), screen: AppHomeScreen };
  if (KIN_ONLY)
    for (const name of ["SettingsEnvironmentNew", "ConnectionsNew"]) {
      const screen = screens[name] as { readonly options?: object } | undefined;
      if (screen === undefined) continue;
      screens[name] = kinRoutes.kinOnlyPairingScreen(screen, pageRoute(), CONNECT_TO_TEAM);
    }
  return {
    ...(config as StackConfig),
    screens: kinRoutes.kinOnlyScreens(screens, KIN_ONLY_ROUTES),
  } as Config & { readonly screens: Config["screens"] & typeof KIN_SCREENS };
}

/**
 * Android's workspace shell draws the coding rail, sidebar and bottom bar around every page; in a
 * Kin-only build the pages are a plain stack, without the coding command palette beside them.
 */
export const AdaptiveWorkspaceLayout =
  KIN_ONLY && Platform.OS === "android"
    ? (props: ComponentProps<typeof PlatformWorkspaceLayout>) =>
        // RootStackLayout passes `[stack, overlay]`; index 0 is the stack.
        Array.isArray(props.children) ? props.children[0] : props.children
    : PlatformWorkspaceLayout;
