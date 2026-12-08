import { useState } from "react";
import { I18nManager, Platform, Pressable, useWindowDimensions, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";

import { segmentedControlColors } from "./segmentedControlColors";
import { segmentLabelScale, segmentRows, segmentSlop } from "./segmentFit";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { AppText } from "./AppText";
import { useControlTheme } from "./useControlTheme";
import type { SegmentedControlProps } from "./SegmentedControl.types";

export type { SegmentedControlProps } from "./SegmentedControl.types";

export function SegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  const { colorScheme, colors, themeId } = useControlTheme();
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const { width } = layout;
  const reduceMotion = useReducedMotion();
  const selectedIndex = props.options.findIndex((option) => option.value === props.selected);
  const segmentWidth = props.options.length ? Math.max(0, width - 6) / props.options.length : 0;
  const direction = I18nManager.isRTL ? -1 : 1;
  // The index animates, not the offset, so a resize moves the selection without sliding it.
  const selectedPosition = useDerivedValue(() =>
    withTiming(selectedIndex, { duration: reduceMotion ? 0 : 160 }),
  );
  const selectionStyle = useAnimatedStyle(() => ({
    width: segmentWidth,
    transform: [{ translateX: selectedPosition.value * segmentWidth * direction }],
  }));
  const { trackColor, selectedColor, selectedTextColor, mutedColor } = segmentedControlColors(
    colors,
    colorScheme,
    props.variant,
    Platform.OS,
    themeId,
  );
  const minHeight = props.size === "compact" ? 32 : Platform.OS === "android" ? 40 : 36;
  const slop = segmentSlop(Platform.OS, minHeight);
  const footnote = useScaledTextRole("footnote").fontSize;
  const fontSize = footnote * useWindowDimensions().fontScale;
  // Labels that don't fit even at the floor size go on two rows rather than shrink further.
  const rows = segmentRows(props.options, width, fontSize);
  const stacked = rows.length > 1;

  return (
    <View collapsable={false} className={props.className}>
      <View
        onLayout={(event) => setLayout(event.nativeEvent.layout)}
        className={stacked ? "gap-[3px] rounded-[20px] p-[3px]" : "rounded-full p-[3px]"}
        style={{
          minHeight,
          backgroundColor: trackColor,
        }}
      >
        {!stacked && selectedIndex >= 0 && width > 0 ? (
          <Animated.View
            pointerEvents="none"
            className="absolute bottom-[3px] start-[3px] top-[3px] rounded-full"
            style={[
              {
                backgroundColor: selectedColor,
              },
              selectionStyle,
            ]}
          />
        ) : null}
        {rows.map((row, rowIndex) => (
          <View key={row.map((option) => String(option.value)).join(":")} className="flex-row">
            {row.map((option, _index, all) => {
              const scale = segmentLabelScale(all, width, fontSize);
              const selected = option.value === props.selected;
              return (
                <Pressable
                  key={`${typeof option.value}:${option.value}`}
                  accessibilityRole={props.role ?? "button"}
                  accessibilityLabel={option.accessibilityLabel ?? option.label}
                  accessibilityState={{ selected }}
                  onPress={() => props.onSelect(option.value)}
                  className="flex-1 items-center justify-center rounded-full px-2 py-1 active:opacity-70"
                  style={{
                    minHeight: minHeight - 6,
                    ...(stacked && selected ? { backgroundColor: selectedColor } : {}),
                  }}
                  // The track draws shorter than a touch target; the slop makes up the rest.
                  hitSlop={{
                    top: rowIndex === 0 ? slop : 0,
                    bottom: rowIndex === rows.length - 1 ? slop : 0,
                  }}
                >
                  <AppText
                    textRole="footnote"
                    // One line, sized here: Android's own shrink-to-fit measures before layout
                    // and shrinks labels that fit, so only a label too wide for its segment shrinks.
                    numberOfLines={1}
                    className={selected ? "font-t3-bold" : "font-t3-medium"}
                    style={{
                      color: selected ? selectedTextColor : mutedColor,
                      ...(scale < 1 ? { fontSize: footnote * scale } : {}),
                    }}
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}
