import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import type { KinSpaceIcon } from "@t3tools/contracts";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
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
 * Android's dock drawn with the app's own symbols, for what its native bar can't draw: each
 * Space's chosen icon, and badges. iOS's native bar draws both itself.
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
  readonly labelSize: number;
  readonly height: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const { colors } = props;
  const badges = kinDockShownBadges(props.tabs, props.badges);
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
            {...(colors.ripple === undefined
              ? {}
              : { android_ripple: { color: colors.ripple, borderless: true, radius: 32 } })}
            onPress={() => props.onSelect(tab)}
            style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center" }}
          >
            <View
              style={{
                width: 64,
                height: 32,
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: selected ? colors.indicator : "transparent",
              }}
            >
              <SymbolView
                name={kinDockSymbol(tab, props.icons)}
                size={24}
                tintColor={tint}
                type="monochrome"
                weight="regular"
              />
              {badge === undefined ? null : (
                <View
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    position: "absolute",
                    top: 0,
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
                    // Grows with larger text to the cap the iOS dock used; the pill grows with it.
                    maxFontSizeMultiplier={1.3}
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
            <AppText
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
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
