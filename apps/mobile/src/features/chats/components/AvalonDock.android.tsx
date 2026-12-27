import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { requireNativeView } from "expo";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  processColor,
  TextInput,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { KeyboardEvents, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useToolbarLayout } from "../../../components/ui/useToolbarLayout";
import { androidTabBarSizing } from "../../../lib/androidControlSizing";
import { subscribeAppActive } from "../../../lib/appState";
import { androidWorkspaceNavigationColors } from "../../layout/workspace/android-workspace-navigation-colors";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { avalonDockShownBadges } from "../avalonBar";
import type { AvalonPhoneDockTab } from "../avalonPhoneDock";
import type { AvalonDockProps } from "./AvalonDock";
import { followAvalonDockKeyboard } from "./avalonDockKeyboard";
import {
  avalonDockNativeSymbols,
  avalonDockNativeTab,
  avalonDockNativeTitles,
  avalonDockTabFromNative,
} from "./avalonDockTitles";

interface NativeNavigationProps extends ViewProps {
  readonly rail: boolean;
  readonly floating: boolean;
  readonly tabs: readonly string[];
  readonly tabTitles: Readonly<Record<string, string>>;
  readonly expandedTabTitles: Readonly<Record<string, string>>;
  readonly newThreadTitle: string;
  readonly selectedTab: string;
  readonly titles: Readonly<Record<string, string>>;
  readonly badges: Readonly<Record<string, string>>;
  readonly symbols: Readonly<Record<string, string>>;
  readonly badgeColor: number;
  readonly badgeContentColor: number;
  readonly badgeNewLabel: string;
  readonly dark: boolean;
  readonly textScale: number;
  readonly newEnabled: boolean;
  readonly safeAreaTop: number;
  readonly safeAreaBottom: number;
  readonly headerHeight: number;
  readonly containerColor: number;
  readonly selectedColor: number;
  readonly indicatorColor: number;
  readonly unselectedColor: number;
  readonly actionColor: number;
  readonly actionContentColor: number;
  readonly onTabSelected: (event: NativeSyntheticEvent<{ readonly tab: string }>) => void;
  readonly onNewThread: () => void;
  readonly onOverlayChange: (event: NativeSyntheticEvent<{ readonly overlay: boolean }>) => void;
}

const NativeNavigation = requireNativeView<NativeNavigationProps>("T3WorkspaceNavigation");

const HOLD_MS = 450;
const HOLD_SLOP = 10;

function nativeColor(value: string) {
  const color = processColor(value);
  return typeof color === "number" ? color : 0;
}

/**
 * The workspace's native Compose Material 3 NavigationBar (or tablet NavigationRail), supporting
 * Avalon's badges and Space symbols directly on Android.
 */
export function AvalonDock<Tab extends string = AvalonPhoneDockTab>(props: AvalonDockProps<Tab>) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const toolbar = useToolbarLayout();
  const rail = props.rail === true;
  // Android can restore the IME inset after a pushed form with only keyboardDidHide.
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const [keyboardSuspect, setKeyboardSuspect] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to app resumes and native keyboard reports
  useEffect(
    () =>
      followAvalonDockKeyboard(
        KeyboardEvents,
        subscribeAppActive,
        () => Boolean(TextInput.State.currentlyFocusedInput()),
        setKeyboardSuspect,
      ),
    [],
  );

  const hold = useRef<{ readonly x: number; readonly y: number; readonly drop: () => void }>(null);
  const holdFired = useRef(false);
  const drop = () => hold.current?.drop();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a hold ends with the bar it is on
  useEffect(() => () => hold.current?.drop(), []);

  const press = ({ nativeEvent: { pageX: x, pageY: y } }: GestureResponderEvent) => {
    drop();
    holdFired.current = false;
    const { onHold } = props;
    if (onHold === undefined) return;
    const cancel = scheduleAvalonBounded({ delayMs: HOLD_MS, maxRuns: 1 }, () => {
      holdFired.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onHold();
    });
    hold.current = { x, y, drop: cancel };
  };
  const move = ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
    const at = hold.current;
    if (at !== null && Math.hypot(pageX - at.x, pageY - at.y) > HOLD_SLOP) at.drop();
  };

  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const bar = androidTabBarSizing(scale, useWindowDimensions().fontScale);
  const nav = androidWorkspaceNavigationColors(colors, rail, false);
  if (!rail && keyboardVisible && !keyboardSuspect) return null;

  const nativeTabs = props.tabs.map(avalonDockNativeTab);
  const nativeBadges = Object.fromEntries(
    [...avalonDockShownBadges(props.tabs, props.badges)].map(([tab, badge]) => [
      avalonDockNativeTab(tab),
      badge,
    ]),
  );

  return (
    <View
      onTouchStart={press}
      onTouchMove={move}
      onTouchEnd={drop}
      onTouchCancel={drop}
      style={
        rail ? { flex: 1 } : { backgroundColor: nav.containerColor, paddingBottom: insets.bottom }
      }
    >
      <NativeNavigation
        rail={rail}
        floating={false}
        tabs={nativeTabs}
        selectedTab={avalonDockNativeTab(props.selectedTab)}
        tabTitles={{}}
        expandedTabTitles={{}}
        newThreadTitle=""
        titles={avalonDockNativeTitles(props.titles, m)}
        badges={nativeBadges}
        symbols={avalonDockNativeSymbols(props.tabs, props.icons)}
        badgeColor={nativeColor(colors["--color-danger"])}
        badgeContentColor={nativeColor(colors["--color-danger-foreground"])}
        badgeNewLabel={gt`New`}
        dark={themeAppearance === "dark"}
        textScale={rail ? scale : bar.textScale}
        newEnabled={false}
        safeAreaTop={toolbar.paddingTop}
        safeAreaBottom={insets.bottom}
        headerHeight={toolbar.height}
        containerColor={nativeColor(nav.containerColor)}
        selectedColor={nativeColor(nav.selectedColor)}
        indicatorColor={nativeColor(nav.indicatorColor)}
        unselectedColor={nativeColor(nav.unselectedColor)}
        actionColor={nativeColor(colors["--color-primary"])}
        actionContentColor={nativeColor(colors["--color-primary-foreground"])}
        onTabSelected={(event) => {
          drop();
          if (holdFired.current) {
            holdFired.current = false;
            return;
          }
          Keyboard.dismiss();
          const tab = avalonDockTabFromNative(props.tabs, event.nativeEvent.tab);
          if (tab !== undefined) props.onSelect(tab);
        }}
        onNewThread={() => undefined}
        onOverlayChange={(event) => props.onOverlayChange?.(event.nativeEvent.overlay)}
        style={rail ? { flex: 1 } : { height: bar.height }}
      />
    </View>
  );
}

/** The bar takes its own room, so a tab needs none under its last row. */
export function avalonDockClearance(_bottomInset: number) {
  return 0;
}
