import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import type { KinSpaceIcon } from "@t3tools/contracts";
import { Platform, Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { TAB_LABEL_MAX_FONT_SCALE } from "../../../lib/androidControlSizing";
import { kinDockShownBadges, kinDockSymbol } from "../kinBar";
import { kinDockNativeTab } from "./kinDockTitles";

export interface KinDockBarColors {
  readonly selected: string;
  readonly unselected: string;
  readonly indicator: string;
  readonly badge: string;
  readonly badgeText: string;
  readonly ripple?: string;
}

/**
 * The dock's tabs drawn with the app's own symbols, for what the native bars can't draw: each
 * Space's chosen icon, and badges on Android.
 */
export function KinDockBar(props: {
  readonly tabs: ReadonlyArray<KinDockTab>;
  readonly selectedTab: KinDockTab;
  readonly onSelect: (tab: KinDockTab) => void;
  /** Keyed by native tab, as `kinDockNativeTitles` gives them. */
  readonly titles: Readonly<Record<string, string>>;
  readonly badges?: Partial<Readonly<Record<KinDockTab, string>>> | undefined;
  readonly icons?: Readonly<Record<string, KinSpaceIcon>> | undefined;
  readonly colors: KinDockBarColors;
  /** Material's indicator hugs the icon; iOS's selection fills the item. */
  readonly indicator: "icon" | "item";
  readonly labelSize: number;
  readonly height: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const { colors } = props;
  const badges = kinDockShownBadges(props.tabs, props.badges);
  const ios = Platform.OS === "ios";
  return (
    <View
      accessibilityRole="tablist"
      style={[{ flexDirection: "row", height: props.height }, props.style]}
    >
      {props.tabs.map((tab) => {
        const native = kinDockNativeTab(tab);
        const title = props.titles[native] ?? tab;
        const selected = tab === props.selectedTab;
        const badge = badges.get(tab);
        const tint = selected ? colors.selected : colors.unselected;
        return (
          <Pressable
            key={tab}
            testID={`workspace-tab-${native}`}
            accessibilityRole="tab"
            accessibilityLabel={title}
            accessibilityState={{ selected }}
            {...(badge === undefined ? {} : { accessibilityValue: { text: badge } })}
            {...(ios
              ? {
                  accessibilityShowsLargeContentViewer: true,
                  accessibilityLargeContentTitle: title,
                }
              : {})}
            {...(colors.ripple === undefined
              ? {}
              : { android_ripple: { color: colors.ripple, borderless: true, radius: 32 } })}
            onPress={() => props.onSelect(tab)}
            style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center" }}
          >
            {props.indicator === "item" && selected ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 4,
                  bottom: 4,
                  left: 2,
                  right: 2,
                  borderRadius: 999,
                  backgroundColor: colors.indicator,
                }}
              />
            ) : null}
            <View
              style={{
                width: 64,
                height: ios ? 28 : 32,
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor:
                  props.indicator === "icon" && selected ? colors.indicator : "transparent",
              }}
            >
              <SymbolView
                name={kinDockSymbol(tab, props.icons)}
                size={ios ? 22 : 24}
                tintColor={tint}
                type="monochrome"
                weight={selected && ios ? "semibold" : "regular"}
              />
              {badge === undefined ? null : (
                <View
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    position: "absolute",
                    top: ios ? -3 : 0,
                    left: 38,
                    minWidth: 16,
                    minHeight: 16,
                    paddingHorizontal: 4,
                    borderRadius: 999,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: colors.badge,
                  }}
                >
                  <AppText
                    {...(ios
                      ? { maxFontSizeMultiplier: TAB_LABEL_MAX_FONT_SCALE }
                      : { allowFontScaling: false })}
                    numberOfLines={1}
                    style={{
                      color: colors.badgeText,
                      fontSize: 11,
                      lineHeight: 14,
                      fontWeight: "600",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {badge}
                  </AppText>
                </View>
              )}
            </View>
            {/* At the 1.3× cap, icon, gap and label take about 48 pt of the iOS bar's 62; a name too
                wide truncates, and the tab's label still reads it whole. */}
            <AppText
              numberOfLines={1}
              {...(ios
                ? { maxFontSizeMultiplier: TAB_LABEL_MAX_FONT_SCALE }
                : { adjustsFontSizeToFit: true, minimumFontScale: 0.8 })}
              style={{
                marginTop: 4,
                paddingHorizontal: 2,
                color: tint,
                fontSize: props.labelSize,
                fontWeight: "500",
              }}
            >
              {title}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
