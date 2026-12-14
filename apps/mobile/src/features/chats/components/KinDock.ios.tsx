import { requireNativeView } from "expo";
import { View, type NativeSyntheticEvent, type ViewProps } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassSurface } from "../../../components/ui/GlassSurface";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { useFloatingWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { workspaceDockBottomClearance } from "../../layout/workspace/workspace-tabs-state";
import { kinDockNativeDraws, kinDockShownBadges } from "../kinBar";
import type { KinDockProps } from "./KinDock";
import { KinDockBar } from "./KinDockBar";
import { kinDockNativeTab, kinDockNativeTitles, kinDockTabFromNative } from "./kinDockTitles";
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
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
  }
>("T3NativeControls", "SidebarTabBar");

/**
 * The workspace's floating dock, over the foot of the tab. T3's native bar draws any place it
 * doesn't know with a list icon, so a dock holding a Space or Deals is drawn by Kin instead.
 */
export function KinDock(props: KinDockProps) {
  const m = useMessages();
  const compact = useFloatingWorkspaceTabs();
  const titles = kinDockNativeTitles(props.titles, m);
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 128 }}
    >
      {kinDockNativeDraws(props.tabs) ? (
        <SidebarTabBar
          compact={compact}
          reserveComposeSpace={false}
          showsLabels
          {...(props.badges === undefined ? {} : { badges: props.badges })}
          titles={titles}
          tabs={props.tabs}
          selectedTab={props.selectedTab}
          onSelect={props.onSelect}
        />
      ) : (
        <KinGlassDock {...props} titles={titles} compact={compact} />
      )}
    </View>
  );
}

/** A floating glass capsule in the native bar's place, with each Space's own icon. */
function KinGlassDock(props: KinDockProps & { readonly compact: boolean }) {
  const insets = useSafeAreaInsets();
  const { colors } = useControlTheme();
  const edge = props.compact ? 16 : 24;
  const bottom = Math.max(insets.bottom - 12, 12);
  const surface = colors["--color-screen"];
  return (
    <>
      <View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0"
        style={{ height: bottom + 92 }}
      >
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="dockFade" x1="0%" x2="0%" y1="0%" y2="100%">
              <Stop offset="0%" stopColor={surface} stopOpacity={0} />
              <Stop offset="55%" stopColor={surface} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#dockFade)" />
        </Svg>
      </View>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          left: edge,
          right: edge,
          // Stays inside kinDockClearance, so a tab's last row still clears it.
          bottom,
          alignItems: "center",
        }}
      >
        <GlassSurface style={{ width: "100%", maxWidth: props.tabs.length * 96, borderRadius: 31 }}>
          <KinDockBar
            tabs={props.tabs}
            selectedTab={props.selectedTab}
            onSelect={props.onSelect}
            titles={props.titles ?? {}}
            badges={props.badges}
            icons={props.icons}
            indicator="item"
            height={62}
            labelSize={10}
            colors={{
              selected: colors["--color-primary"],
              unselected: colors["--color-foreground"],
              indicator: themeColorWithAlpha(colors["--color-foreground"], 0.08),
              badge: colors["--color-danger"],
              badgeText: colors["--color-danger-foreground"],
            }}
            style={{ paddingHorizontal: 4 }}
          />
        </GlassSurface>
      </View>
    </>
  );
}

export function kinDockClearance(bottomInset: number) {
  return workspaceDockBottomClearance({ bottomInset, keyboardHeight: 0 });
}

/** T3's native tab dock, drawing any set of the tabs it knows, with labels, badges and titles. */
function SidebarTabBar<Tab extends string>(props: {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: string;
  readonly onSelect: (tab: Tab) => void;
  readonly onNewTask?: () => void;
  readonly compact?: boolean;
  readonly reserveComposeSpace?: boolean;
  readonly maxWidth?: number | undefined;
  /** Titles under the icons; the workspace's own dock is icon-only. */
  readonly showsLabels?: boolean;
  /** A short count on a tab, keyed by tab. */
  readonly badges?: Partial<Readonly<Record<Tab, string>>>;
  /** Titles for tabs the bar doesn't name itself, keyed by native name; drawn with a list icon. */
  readonly titles?: Readonly<Record<string, string>>;
}) {
  const tabs = props.tabs.map(kinDockNativeTab);
  const { colors, colorScheme } = useControlTheme();
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = JSON.stringify([
    tabs,
    props.showsLabels,
    tabs.map((tab) => props.titles?.[tab]),
  ]);
  return (
    <NativeSidebarTabBar
      key={tabBarKey}
      tabs={tabs}
      selectedTab={kinDockNativeTab(props.selectedTab)}
      selectedColor={colors["--color-primary"]}
      appearance={colorScheme}
      showsCompose={Boolean(props.onNewTask)}
      compact={props.compact}
      showsLabels={props.showsLabels}
      titles={props.titles ?? {}}
      badges={Object.fromEntries(
        [...kinDockShownBadges(props.tabs, props.badges)].map(([tab, badge]) => [
          kinDockNativeTab(tab),
          badge,
        ]),
      )}
      onCompose={() => props.onNewTask?.()}
      onSelectionChange={({ nativeEvent }) => {
        const tab = kinDockTabFromNative(props.tabs, nativeEvent.tab);
        if (tab) props.onSelect(tab);
      }}
      // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
      style={{
        position: "absolute",
        bottom: 0,
        left: props.compact ? 8 : 0,
        maxWidth: props.maxWidth,
        // Keep the tab icons in place when Compose disappears on other destinations.
        right:
          (props.compact ? 12 : 0) +
          ((props.reserveComposeSpace ?? props.compact) && !props.onNewTask
            ? props.compact
              ? 64
              : 76
            : 0),
        height: 128,
      }}
    />
  );
}
