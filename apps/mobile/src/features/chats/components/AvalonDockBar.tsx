import { useGT } from "gt-react-native";
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { avalonDockShownBadges, avalonPhoneDockSymbol } from "../avalonBar";
import type { AvalonPhoneDockIcons } from "../avalonPhoneDock";
import type { AvalonPhoneDockTab } from "../avalonPhoneDock";
import { avalonDockNativeTab } from "./avalonDockTitles";

export interface AvalonDockBarColors {
  readonly selected: string;
  readonly unselected: string;
  readonly indicator: string;
  readonly badge: string;
  readonly badgeText: string;
  readonly ripple?: string;
}

/**
 * Android's dock drawn with the app's own symbols, for what its native bar can't draw: each
 * Space's icon, and badges. iOS's native bar draws both itself.
 */
export function AvalonDockBar<Tab extends string = AvalonPhoneDockTab>(props: {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: Tab;
  readonly onSelect: (tab: Tab) => void;
  readonly onHold?: (() => void) | undefined;
  /** Keyed by native tab, as `avalonDockNativeTitles` gives them. */
  readonly titles: Readonly<Record<string, string>>;
  readonly badges?: Partial<Readonly<Record<Tab, string>>> | undefined;
  readonly icons?: AvalonPhoneDockIcons | undefined;
  readonly colors: AvalonDockBarColors;
  readonly labelSize: number;
  readonly height: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const { colors } = props;
  const badges = avalonDockShownBadges(props.tabs, props.badges);
  // Grows with larger text to the cap the iOS dock used; the pill grows with it. Scaled here, as
  // Android's own cap leaves the line height out.
  const badgeScale = Math.min(useWindowDimensions().fontScale, 1.3);
  return (
    <View
      accessibilityRole="tablist"
      style={[{ flexDirection: "row", height: props.height }, props.style]}
    >
      {props.tabs.map((tab) => {
        const native = avalonDockNativeTab(tab);
        const title = props.titles[native] ?? tab;
        const selected = tab === props.selectedTab;
        const badge = badges.get(tab);
        const tint = selected ? colors.selected : colors.unselected;
        return (
          <Pressable
            key={tab}
            testID={`workspace-tab-${native}`}
            accessibilityRole="tab"
            // In the label, not accessibilityValue: Android keeps reading out a value once it is dropped.
            accessibilityLabel={
              badge === undefined ? title : `${title}, ${badge === "" ? gt`New` : badge}`
            }
            accessibilityState={{ selected }}
            {...(colors.ripple === undefined
              ? {}
              : { android_ripple: { color: colors.ripple, borderless: true, radius: 32 } })}
            onPress={() => props.onSelect(tab)}
            onLongPress={props.onHold}
            style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center" }}
          >
            <View
              style={{
                width: 64,
                height: 32,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {selected ? (
                // Android squares a view's corners when its colour comes later, so it is drawn anew.
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    { borderRadius: 16, backgroundColor: colors.indicator },
                  ]}
                />
              ) : null}
              <SymbolView
                name={avalonPhoneDockSymbol(tab, props.icons)}
                size={24}
                tintColor={tint}
                type="monochrome"
                weight="regular"
              />
              {badge === undefined ? null : badge === "" ? (
                <View
                  style={{
                    position: "absolute",
                    top: 2,
                    left: 38,
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: colors.badge,
                  }}
                />
              ) : (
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
                    allowFontScaling={false}
                    numberOfLines={1}
                    style={{
                      color: colors.badgeText,
                      fontSize: 11 * badgeScale,
                      lineHeight: 14 * badgeScale,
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
