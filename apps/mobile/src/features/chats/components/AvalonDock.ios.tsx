import { requireNativeView } from "expo";
import * as Haptics from "expo-haptics";
import { useRef } from "react";
import { View, type NativeSyntheticEvent, type ViewProps } from "react-native";

import { useControlTheme } from "../../../components/ui/useControlTheme";
import { useFloatingWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { workspaceDockBottomClearance } from "../../layout/workspace/workspace-tabs-state";
import { avalonDockShownBadges } from "../avalonBar";
import type { AvalonPhoneDockTab } from "../avalonPhoneDock";
import type { AvalonDockProps } from "./AvalonDock";
import {
  avalonDockNativeSymbols,
  avalonDockNativeTab,
  avalonDockNativeTitles,
  avalonDockTabFromNative,
} from "./avalonDockTitles";
import { useMessages } from "gt-react-native";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    selectedTab: string;
    selectedColor: string;
    appearance: string;
    showsCompose: boolean;
    compact?: boolean;
    showsLabels?: boolean;
    badges?: Readonly<Record<string, string>>;
    titles?: Readonly<Record<string, string>>;
    symbols?: Readonly<Record<string, string>>;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
  }
>("T3NativeControls", "SidebarTabBar");

const HOLD_MS = 450;

/**
 * The workspace's floating dock, over the foot of the tab: always T3's native bar, so its glass
 * stays whatever a person pins. Avalon names the symbol of each place the bar has no icon for.
 */
export function AvalonDock<Tab extends string = AvalonPhoneDockTab>(props: AvalonDockProps<Tab>) {
  const m = useMessages();
  const compact = useFloatingWorkspaceTabs();
  const titles = avalonDockNativeTitles(props.titles, m);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drop = () => clearTimeout(hold.current);
  const press = () => {
    drop();
    hold.current = setTimeout(() => {
      if (props.onHold === undefined) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      props.onHold();
    }, HOLD_MS);
  };
  return (
    <View
      // UITabBar's own gestures beat a gesture handler's, so a hold is timed from the touch.
      onTouchStart={press}
      onTouchMove={drop}
      onTouchEnd={drop}
      onTouchCancel={drop}
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 128 }}
    >
      <SidebarTabBar
        compact={compact}
        {...(props.badges === undefined ? {} : { badges: props.badges })}
        titles={titles}
        symbols={avalonDockNativeSymbols(props.tabs, props.icons)}
        tabs={props.tabs}
        selectedTab={props.selectedTab}
        onSelect={props.onSelect}
      />
    </View>
  );
}

export function avalonDockClearance(bottomInset: number) {
  return workspaceDockBottomClearance({ bottomInset, keyboardHeight: 0 });
}

/** T3's native tab dock, drawing any set of the tabs it knows, with labels, badges and titles. */
function SidebarTabBar<Tab extends string>(props: {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: string;
  readonly onSelect: (tab: Tab) => void;
  readonly compact: boolean;
  readonly badges?: Partial<Readonly<Record<Tab, string>>>;
  readonly titles: Readonly<Record<string, string>>;
  readonly symbols: Readonly<Record<string, string>>;
}) {
  const tabs = props.tabs.map(avalonDockNativeTab);
  const { colors, colorScheme } = useControlTheme();
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = JSON.stringify([tabs, tabs.map((tab) => props.titles[tab])]);
  return (
    <NativeSidebarTabBar
      key={tabBarKey}
      tabs={tabs}
      selectedTab={avalonDockNativeTab(props.selectedTab)}
      selectedColor={colors["--color-primary"]}
      appearance={colorScheme}
      showsCompose={false}
      compact={props.compact}
      showsLabels
      titles={props.titles}
      symbols={props.symbols}
      badges={Object.fromEntries(
        [...avalonDockShownBadges(props.tabs, props.badges)].map(([tab, badge]) => [
          avalonDockNativeTab(tab),
          badge,
        ]),
      )}
      onSelectionChange={({ nativeEvent }) => {
        const tab = avalonDockTabFromNative(props.tabs, nativeEvent.tab);
        if (tab) props.onSelect(tab);
      }}
      // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
      style={{
        position: "absolute",
        bottom: 0,
        left: props.compact ? 8 : 0,
        right: props.compact ? 12 : 0,
        height: 128,
      }}
    />
  );
}
