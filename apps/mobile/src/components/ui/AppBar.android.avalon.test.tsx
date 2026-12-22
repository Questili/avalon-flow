import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import type { AppBarMenu } from "./AppBar.types";
import type { AndroidHeaderAction } from "./AndroidScreenHeader.android";

const header: {
  search?: AndroidHeaderAction;
  actions: ReadonlyArray<AndroidHeaderAction>;
  menus: ReadonlyArray<AppBarMenu>;
} = { actions: [], menus: [] };
const buttons: Array<{ readonly label: string; readonly icon: unknown }> = [];

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Keyboard: { dismiss: () => {} },
  Platform: { OS: "android", select: (by: Record<string, unknown>) => by.android ?? by.default },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("./AndroidScreenHeader.android", () => ({
  AndroidHeaderIconButton: () => null,
  AndroidScreenHeader: (props: {
    readonly search?: AndroidHeaderAction;
    readonly actions?: ReadonlyArray<AndroidHeaderAction>;
    readonly menus?: ReadonlyArray<AppBarMenu>;
    readonly trailing?: ReactNode;
  }) => {
    if (props.search === undefined) delete header.search;
    else header.search = props.search;
    header.actions = props.actions ?? [];
    header.menus = props.menus ?? [];
    return <div>{props.trailing}</div>;
  },
}));
vi.mock("./WorkspaceAppBar.android", () => ({
  useHasWorkspaceAppBar: () => false,
  WorkspaceAppBar: () => null,
}));
vi.mock("./AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: (props: { readonly children: (open: () => void) => ReactNode }) =>
    props.children(() => {}),
}));
vi.mock("./ScreenHeaderButton.android", () => ({
  ScreenHeaderButton: (props: { readonly accessibilityLabel: string; readonly icon: unknown }) => {
    buttons.push({ label: props.accessibilityLabel, icon: props.icon });
    return null;
  },
}));
vi.mock("@expo/ui/jetpack-compose", () => ({ Shape: { Pill: () => ({}) } }));
vi.mock("@expo/ui/jetpack-compose/modifiers", () => ({}));
vi.mock("./NativeThemeHost.android", () => ({}));
vi.mock("../../features/settings/appearance/useScaledTextRole", () => ({}));
vi.mock("./SearchField", () => ({ SearchField: () => null }));
vi.mock("./AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./Button", () => ({ Button: () => null }));
vi.mock("../../features/layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("./useToolbarLayout", () => ({
  useToolbarLayout: () => ({ height: 48, paddingTop: 0, paddingBottom: 0 }),
}));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../features/layout/useSidebarToggle", () => ({ useSidebarToggle: () => null }));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));

import { AppBar } from "./AppBar.android";

const noop = () => {};

it.each([undefined, "top"] as const)(
  "passes %s search priority, menus and Refresh to one header",
  (placement) => {
    const more: AppBarMenu = {
      title: "More",
      icon: "ellipsis",
      items: [{ id: "copy", title: "Copy text", onPress: noop }],
    };
    buttons.length = 0;
    renderToStaticMarkup(
      <AppBar
        title="Clients"
        search={{
          value: "",
          onChangeText: noop,
          placeholder: "Search",
          ...(placement ? { placement } : {}),
        }}
        refresh={{ accessibilityLabel: "Refresh", onPress: noop }}
        actions={[{ accessibilityLabel: "New client", icon: "plus", onPress: noop, primary: true }]}
        menus={[more]}
      />,
    );
    expect(header.search?.icon).toBe("magnifyingglass");
    expect(header.search?.primary === true).toBe(placement === "top");
    expect(header.menus).toEqual([more]);
    expect(header.actions.map((a) => [a.accessibilityLabel, a.overflowOnly === true])).toEqual([
      ["New client", false],
      ["Refresh", true],
    ]);
    // Menus are no longer drawn beside the header's own buttons, where a second ⋮ came from.
    expect(buttons.filter((b) => b.icon === "ellipsis")).toEqual([]);
  },
);
