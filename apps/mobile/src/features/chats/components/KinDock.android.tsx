import { useMessages } from "gt-react-native";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { androidTabBarSizing } from "../../../lib/androidControlSizing";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { androidWorkspaceNavigationColors } from "../../layout/workspace/android-workspace-navigation-colors";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import type { KinPhoneDockTab } from "../kinPhoneDock";
import type { KinDockProps } from "./KinDock";
import { KinDockBar } from "./KinDockBar";
import { kinDockNativeTitles } from "./kinDockTitles";

/**
 * The workspace's bottom navigation bar, under the tab rather than over it. T3's native bar draws
 * neither badges nor a Space's icon, so Kin draws the same bar with its colours and sizes.
 */
export function KinDock<Tab extends string = KinPhoneDockTab>(props: KinDockProps<Tab>) {
  const m = useMessages();
  const insets = useSafeAreaInsets();
  // Android can restore the IME inset after a pushed form with only keyboardDidHide.
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const { themeVariables: colors } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const bar = androidTabBarSizing(scale, useWindowDimensions().fontScale);
  const nav = androidWorkspaceNavigationColors(colors, false, false);
  if (keyboardVisible) return null;
  return (
    <View style={{ backgroundColor: nav.containerColor, paddingBottom: insets.bottom }}>
      <KinDockBar
        tabs={props.tabs}
        selectedTab={props.selectedTab}
        onSelect={(tab) => {
          Keyboard.dismiss();
          props.onSelect(tab);
        }}
        titles={kinDockNativeTitles(props.titles, m)}
        badges={props.badges}
        icons={props.icons}
        height={bar.height}
        labelSize={12 * bar.textScale}
        colors={{
          selected: nav.selectedColor,
          unselected: nav.unselectedColor,
          indicator: nav.indicatorColor,
          badge: colors["--color-danger"],
          badgeText: colors["--color-danger-foreground"],
          ripple: themeColorWithAlpha(nav.selectedColor, 0.12),
        }}
        style={{ paddingHorizontal: 8 }}
      />
    </View>
  );
}

/** The bar takes its own room, so a tab needs none under its last row. */
export function kinDockClearance(_bottomInset: number) {
  return 0;
}
