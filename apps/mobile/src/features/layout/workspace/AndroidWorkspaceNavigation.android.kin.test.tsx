import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

const screen = { width: 411, height: 914, fontScale: 1 };
let bar: { readonly textScale: number; readonly style: { readonly height: number } } | null = null;

vi.mock("expo", () => ({
  requireNativeView: () => (props: { textScale: number; style: { height: number } }) => {
    bar = props;
    return null;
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
vi.mock("../../keyboard/useSoftKeyboardShowing", () => ({ useSoftKeyboardShowing: () => false }));
vi.mock("../adaptive-workspace-context", () => ({ useAdaptiveWorkspaceLayout: () => ({}) }));
vi.mock("./AndroidWorkspaceTabsProvider", () => ({ useAndroidWorkspaceRoot: () => null }));
vi.mock("./navigation-tabs", () => ({
  useNavigationTabOrder: () => [],
  useHiddenNavigationTabs: () => [],
}));
vi.mock("./WorkspaceTabsContext", () => ({ useWorkspaceTabs: () => ({}) }));
vi.mock("./floating-workspace-tabs", () => ({
  FLOATING_TABS: {},
  floatingTabsMetrics: () => ({}),
}));
vi.mock("./navigation-tab-order", () => ({
  NAVIGATION_TAB_LABELS: {},
  selectedNavigationTab: () => "threads",
  visibleNavigationTabs: () => [],
}));

import { AndroidTabBar } from "./AndroidWorkspaceNavigation.android";

/** Compose draws the label at 12sp × textScale, and the system scales sp by its text size. */
const LABEL_SP = 12;

describe.each([1, 1.3, 2])("the bottom bar at %s× system text", (fontScale) => {
  it("keeps its labels to 1.3× and grows tall enough for them", () => {
    screen.fontScale = fontScale;
    renderToStaticMarkup(
      <AndroidTabBar tabs={["threads", "tasks"]} selectedTab="threads" onSelect={() => {}} />,
    );
    const drawn = LABEL_SP * bar!.textScale * fontScale;
    expect(drawn).toBeLessThanOrEqual(LABEL_SP * 1.3 + 0.01);
    // Material's 80dp bar holds a 16dp label line; a larger label needs its extra line.
    expect(bar!.style.height).toBeGreaterThanOrEqual(80 + (drawn / LABEL_SP - 1) * 16);
  });
});
