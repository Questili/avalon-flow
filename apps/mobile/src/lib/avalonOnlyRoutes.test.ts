import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { shouldHandleAppLink } from "./appLinking";

import {
  isHomeLinkState,
  avalonOnlyLinkState,
  avalonOnlyPairingScreen,
  avalonOnlyRouteNames,
  avalonOnlyScreens,
  avalonOnlySettingsLinkAction,
  avalonOnlySettingsLinkState,
} from "./avalonOnlyRoutes";

const allowed = avalonOnlyRouteNames([
  "AvalonChats",
  "AvalonChat",
  "AvalonWork",
  "SettingsAvalon",
  "AvalonAppearance",
]);
const home = { routes: [{ name: "Home" }] };

describe("avalonOnlyScreens", () => {
  const screens = {
    Home: 1,
    Thread: 2,
    PullRequest: 3,
    AvalonChat: 4,
    AvalonChats: 5,
    SettingsUsage: 6,
  };

  it("registers every screen in a build that also has the coding app", () => {
    expect(avalonOnlyScreens(screens, null)).toBe(screens);
  });

  it("registers no coding screen, and no second chat list, in an Avalon-only build", () => {
    expect(Object.keys(avalonOnlyScreens(screens, allowed))).toEqual(["Home", "AvalonChat"]);
  });

  it("keeps the AI account sign-in a first agent needs, in an Avalon-only build", () => {
    expect(allowed.has("SettingsProviderAccounts")).toBe(true);
  });

  it("deduplicates Settings/SettingsAvalon and SettingsAppearance/AvalonAppearance in an Avalon-only build", () => {
    expect(allowed.has("Settings")).toBe(false);
    expect(allowed.has("SettingsAppearance")).toBe(false);
    expect(allowed.has("SettingsAvalon")).toBe(true);
    expect(allowed.has("AvalonAppearance")).toBe(true);
  });
});

describe("avalonOnlyPairingScreen", () => {
  it("opens the pairing form as a full page with its own way back, not a half-height sheet", () => {
    const sheet = {
      screen: "form",
      linking: "connections/new",
      options: { presentation: "formSheet", sheetAllowedDetents: [0.55, 0.7], title: "Add" },
    };
    const page = { headerTransparent: true };
    expect(avalonOnlyPairingScreen(sheet, page, "Connect to your team")).toEqual({
      screen: "form",
      linking: "connections/new",
      options: { headerTransparent: true, title: "Connect to your team" },
    });
  });
});

describe("avalonOnlyLinkState", () => {
  it("opens Home when the OS delivers a hosted coding thread to Avalon Flow", () => {
    const { getStateFromPath } = NodeModule.createRequire(
      NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
    )("@react-navigation/core") as {
      readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
    };
    const url = "https://app.avalonflow.app/threads/unpaired-env/thread-1";
    const path = new URL(url).pathname;
    const screens = { Home: "", Thread: "threads/:environmentId?/:threadId?" };
    const initialRouteName = "Home";

    expect(shouldHandleAppLink(url, false)).toBe(true);
    expect(getStateFromPath(path, { initialRouteName, screens })?.routes.at(-1)).toMatchObject({
      name: "Thread",
      params: { environmentId: "unpaired-env", threadId: "thread-1" },
    });
    const registered = avalonOnlyScreens(screens, allowed);
    const state = avalonOnlyLinkState(
      getStateFromPath(path, { initialRouteName, screens: registered }),
      allowed,
    );
    expect(state).toEqual(home);
  });

  it.each([
    { label: "a thread", routes: [{ name: "Home" }, { name: "Thread" }] },
    { label: "a pull request", routes: [{ name: "PullRequest" }] },
    { label: "usage", routes: [{ name: "Settings" }, { name: "SettingsUsage" }] },
    { label: "the pushed chat list", routes: [{ name: "AvalonChats" }] },
    { label: "a path no screen has", routes: [{ name: "NotFound" }] },
    { label: "an empty state", routes: [] },
  ])("opens the chat list for a link to $label", ({ routes }) => {
    expect(avalonOnlyLinkState({ routes }, allowed)).toEqual(home);
  });

  it("opens the chat list for a link nothing could parse", () => {
    expect(avalonOnlyLinkState(undefined, allowed)).toEqual(home);
  });

  it("marks a redirected link as Home alone, which resets the stack instead of pushing", () => {
    expect(isHomeLinkState(avalonOnlyLinkState({ routes: [{ name: "Thread" }] }, allowed))).toBe(
      true,
    );
    expect(isHomeLinkState({ routes: [{ name: "Home" }, { name: "AvalonChat" }] })).toBe(false);
    expect(isHomeLinkState(undefined)).toBe(false);
  });

  it.each([
    {
      label: "an Avalon chat",
      routes: [{ name: "Home" }, { name: "AvalonChat", params: { chatId: "c" } }],
    },
    {
      label: "a setting this app has",
      routes: [{ name: "SettingsAvalon" }, { name: "SettingsAbout" }],
    },
    { label: "pairing", routes: [{ name: "ConnectionsNew", params: { pairingUrl: "x" } }] },
  ])("keeps a link to $label", ({ routes }) => {
    const state = { routes };
    expect(avalonOnlyLinkState(state, allowed)).toBe(state);
  });

  it("routes settings/* links through real StackRouter in an Avalon-only build without unregistered Settings", () => {
    const core = NodeModule.createRequire(
      NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
    )("@react-navigation/core") as {
      readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
      readonly StackRouter: typeof import("@react-navigation/native").StackRouter;
    };
    const avalonScreens = {
      Home: "",
      SettingsAvalon: { path: "settings/kin", alias: ["settings"] },
      AvalonAppearance: "settings/appearance",
      SettingsAbout: "settings/about",
      SettingsLanguage: "settings/language",
      SettingsProviderAccounts: "settings/provider-accounts",
      SettingsEnvironmentNew: "settings/environment-new",
    };
    const registered = avalonOnlyScreens(avalonScreens, allowed);
    const routeNames = Object.keys(registered);
    expect(routeNames).not.toContain("Settings");
    expect(routeNames).not.toContain("SettingsAppearance");

    const router = core.StackRouter({ initialRouteName: "Home" });
    const routerOptions = {
      routeNames,
      routeParamList: {},
      routeGetIdList: {},
    };
    const current = router.getInitialState(routerOptions);

    for (const [path, expectedRoutes] of [
      ["/settings", ["Home", "SettingsAvalon"]],
      ["/settings/kin", ["Home", "SettingsAvalon"]],
      ["/settings/appearance", ["Home", "SettingsAvalon", "AvalonAppearance"]],
      ["/settings/about", ["Home", "SettingsAvalon", "SettingsAbout"]],
      ["/settings/language", ["Home", "SettingsAvalon", "SettingsLanguage"]],
      ["/settings/provider-accounts", ["Home", "SettingsAvalon", "SettingsProviderAccounts"]],
      ["/settings/environment-new", ["Home", "SettingsAvalon", "SettingsEnvironmentNew"]],
    ] as const) {
      const parsed = avalonOnlyLinkState(
        core.getStateFromPath(path, { initialRouteName: "Home", screens: registered }),
        allowed,
      );
      const normalized = avalonOnlySettingsLinkState(parsed);
      expect(normalized?.routes.map((route) => route.name)).not.toContain("Settings");

      const action = avalonOnlySettingsLinkAction(normalized, current);
      expect(action, path).toBeDefined();
      const next = router.getStateForAction(current, action as never, routerOptions);
      expect(next, path).not.toBeNull();
      expect(
        next?.routes.map((route) => route.name),
        path,
      ).toEqual([...expectedRoutes]);
    }
  });
});

describe("the Avalon-only phone and Avalon's web app", () => {
  // Web hides T3's coding settings by page path (`AVALON_CODING_SETTINGS`); the phone keeps the
  // routes it names. A screen both name is one whose `linking` path is a hidden web page or under it.
  const read = (file: string) =>
    NodeFS.readFileSync(NodePath.join(__dirname, "../../..", file), "utf8");
  const hiddenOnWeb = [
    ...read("web/src/avalon/avalonNoCode.ts")
      .split("export const AVALON_CODING_SETTINGS")[1]!
      .split("]);")[0]!
      .matchAll(/"(\/settings\/[^"]+)"/g),
  ].map((match) => match[1]!);
  const phonePaths = new Map(
    [
      ...read("mobile/src/Stack.tsx").matchAll(
        /^ {2}(\w+): createNativeStackScreen\(\{\n\s+screen: \w+,\n\s+linking: "([^"]+)"/gm,
      ),
    ].map((match) => [match[1]!, `/${match[2]!}`]),
  );

  it("reads both lists", () => {
    expect(hiddenOnWeb).toContain("/settings/scheduled-tasks");
    expect(phonePaths.get("SettingsAbout")).toBe("/settings/about");
  });

  it("keeps no settings screen on the phone that Avalon's web app hides", () => {
    const keptButHidden = [...avalonOnlyRouteNames([])].filter((route) => {
      const path = phonePaths.get(route);
      return (
        path !== undefined &&
        hiddenOnWeb.some((hidden) => path === hidden || path.startsWith(`${hidden}/`))
      );
    });
    expect(keptButHidden).toEqual([]);
  });
});
