import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import type { AppBarMenu } from "./AppBar.types";
import type { AndroidHeaderAction } from "./AndroidScreenHeader.android";

const header: { actions: ReadonlyArray<AndroidHeaderAction> } = { actions: [] };
const buttons: Array<{ readonly label: string; readonly icon: unknown }> = [];

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Keyboard: { dismiss: () => {} },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("./AndroidScreenHeader.android", () => ({
  AndroidHeaderIconButton: () => null,
  AndroidScreenHeader: (props: {
    readonly actions?: ReadonlyArray<AndroidHeaderAction>;
    readonly trailing?: ReactNode;
  }) => {
    header.actions = props.actions ?? [];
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
vi.mock("./SearchField", () => ({ SearchField: () => null }));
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
import { splitAndroidHeaderActions } from "./headerMenu.android";

const noop = () => {};

/** The ⋮ buttons a phone's header draws: its own overflow, plus each screen menu drawn as one. */
function overflowButtons(menus: ReadonlyArray<AppBarMenu>) {
  buttons.length = 0;
  renderToStaticMarkup(
    <AppBar
      title="Brief"
      onBack={noop}
      refresh={{ accessibilityLabel: "Refresh", onPress: noop }}
      menus={menus}
    />,
  );
  const { overflowActions } = splitAndroidHeaderActions(header.actions, false);
  return (overflowActions.length > 0 ? 1 : 0) + buttons.filter((b) => b.icon === "ellipsis").length;
}

it("draws one ⋮ on a page with its own More menu, such as a doc or a client", () => {
  const more: AppBarMenu = {
    title: "More",
    icon: "ellipsis",
    items: [{ id: "copy", title: "Copy text", onPress: noop }],
  };
  const contents: AppBarMenu = { title: "Contents", icon: "text.alignleft", items: [] };
  expect(overflowButtons([contents, more])).toBe(1);
  expect(buttons.every((button) => button.label.trim() !== "")).toBe(true);
});

it("keeps Refresh under the header's own ⋮ where the page has no More menu", () => {
  expect(overflowButtons([{ title: "Add", icon: "plus", items: [] }])).toBe(1);
  expect(header.actions.map((action) => action.accessibilityLabel)).toEqual(["Refresh"]);
});
