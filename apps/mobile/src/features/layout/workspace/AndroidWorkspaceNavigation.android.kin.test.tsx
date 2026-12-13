import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { KeyboardEventData } from "react-native-keyboard-controller";
import { describe, expect, it, vi } from "vite-plus/test";

const screen = { width: 411, height: 914, fontScale: 1 };
let bar: { readonly textScale: number; readonly style: { readonly height: number } } | null = null;

vi.mock("expo", () => ({
  requireNativeView: () => (props: { textScale: number; style: { height: number } }) => {
    bar = props;
    return <nav />;
  },
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => {} },
  processColor: (color: string) => color,
  useWindowDimensions: () => screen,
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("gt-react-native", () => ({
  msg: (text: unknown) =>
    typeof text === "string" ? text : (parts: TemplateStringsArray) => parts.join(""),
  useGT: () => (text: TemplateStringsArray) => text.join(""),
  useMessages: () => (text: string) => text,
}));
vi.mock("@react-navigation/native", () => ({
  CommonActions: { reset: () => ({}) },
  useNavigation: () => ({ dispatch: () => {} }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
vi.mock("../../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, fabSize: 56 }),
}));
vi.mock("../../../components/ui/useToolbarLayout", () => ({
  useToolbarLayout: () => ({ height: 64, paddingTop: 0, paddingBottom: 0 }),
}));
vi.mock("../../../lib/rootNavigation", () => ({ rootNavigationRef: {} }));
vi.mock("../../../state/workspace", () => ({ useWorkspaceConnectionState: () => ({}) }));
vi.mock("./android-workspace-navigation-colors", () => ({
  androidWorkspaceNavigationColors: () => ({
    containerColor: "#fff",
    indicatorColor: "#eee",
    selectedColor: "#000",
    unselectedColor: "#666",
  }),
}));
vi.mock("./android-workspace-tabs", () => ({ androidWorkspaceTabNavigationState: () => ({}) }));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", themeVariables: {} }),
}));
const listeners = vi.hoisted(() => new Map<string, Set<(event: KeyboardEventData) => void>>());
vi.mock("react-native-keyboard-controller/src/bindings", () => ({
  KeyboardEvents: {
    addListener: (name: string, listener: (event: KeyboardEventData) => void) => {
      const group = listeners.get(name) ?? new Set();
      group.add(listener);
      listeners.set(name, group);
      return { remove: () => group.delete(listener) };
    },
  },
  KeyboardControllerNative: { dismiss: () => {} },
}));
vi.mock("react-native-keyboard-controller", async () => ({
  ...(await import("react-native-keyboard-controller/src/bindings")),
  ...(await import("react-native-keyboard-controller/src/module")),
  ...(await import("react-native-keyboard-controller/src/hooks/useKeyboardState")),
}));
vi.mock("../adaptive-workspace-context", () => ({ useAdaptiveWorkspaceLayout: () => ({}) }));
vi.mock("./AndroidWorkspaceTabsProvider", () => ({ useAndroidWorkspaceRoot: () => null }));
vi.mock("./navigation-tabs", () => ({
  useNavigationTabOrder: () => [],
  useHiddenNavigationTabs: () => [],
}));
vi.mock("./WorkspaceTabsContext", () => ({ useWorkspaceTabs: () => ({}) }));
vi.mock("./navigation-tab-order", () => ({
  NAVIGATION_TAB_LABELS: {},
  selectedNavigationTab: () => "threads",
  visibleNavigationTabs: () => [],
}));

import { AndroidTabBar } from "./AndroidWorkspaceNavigation.android";

function renderDock() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <AndroidTabBar tabs={["threads", "tasks"]} selectedTab="threads" onSelect={() => {}} />,
    ),
  );
  return {
    visible: () => container.querySelector("nav") !== null,
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

/** Compose draws the label at 12sp × textScale, and the system scales sp by its text size. */
const LABEL_SP = 12;

describe.each([1, 1.3, 2])("the bottom bar at %s× system text", (fontScale) => {
  it("keeps its labels to 1.3× and grows tall enough for them", () => {
    screen.fontScale = fontScale;
    using dock = renderDock();
    expect(dock.visible()).toBe(true);
    const drawn = LABEL_SP * bar!.textScale * fontScale;
    expect(drawn).toBeLessThanOrEqual(LABEL_SP * 1.3 + 0.01);
    // Material's 80dp bar holds a 16dp label line; a larger label needs its extra line.
    expect(bar!.style.height).toBeGreaterThanOrEqual(80 + (drawn / LABEL_SP - 1) * 16);
  });
});

// Android can repair the keyboard inset on return from a pushed form without keyboardWillHide.
it("brings the dock back after a nonanimated keyboard dismissal", () => {
  const emit = (name: string, height: number) =>
    act(() => {
      for (const listener of listeners.get(name) ?? [])
        listener({
          height,
          duration: 0,
          timestamp: 1,
          target: 42,
          type: "default",
          appearance: "light",
        });
    });
  using dock = renderDock();
  expect(dock.visible()).toBe(true);
  emit("keyboardWillShow", 320);
  emit("keyboardDidShow", 320);
  expect(dock.visible()).toBe(false);
  emit("keyboardDidHide", 0);
  expect(dock.visible()).toBe(true);
});
