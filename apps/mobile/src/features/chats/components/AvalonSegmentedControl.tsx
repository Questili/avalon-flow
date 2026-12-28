import { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import {
  SegmentedControl,
  type SegmentedControlProps,
} from "../../../components/ui/SegmentedControl";
import { segmentRows } from "../../../components/ui/segmentFit";
import { useScaledTextRole } from "../../settings/appearance/useScaledTextRole";

export function AvalonSegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const fontSize = useScaledTextRole("footnote").fontSize * fontScale;
  const availableWidth = measuredWidth > 0 ? measuredWidth : Math.max(0, windowWidth - 32);
  const fitsSingleRow = segmentRows(props.options, availableWidth, fontSize).length === 1;

  return (
    <View
      className={props.className}
      onLayout={(event) => {
        const next = Math.floor(event.nativeEvent.layout.width);
        if (next > 0 && next !== measuredWidth) setMeasuredWidth(next);
      }}
    >
      {fitsSingleRow ? (
        <SegmentedControl {...props} className={undefined} />
      ) : (
        <View className="flex-row flex-wrap gap-x-2 gap-y-1">
          {props.options.map((option) => {
            const selected = option.value === props.selected;
            return (
              <Pressable
                key={option.value}
                accessibilityRole={props.role ?? "button"}
                accessibilityState={{ selected }}
                accessibilityLabel={option.accessibilityLabel ?? option.label}
                onPress={() => props.onSelect(option.value)}
                className="min-h-[48px] min-w-[48px] max-w-full justify-center active:opacity-70"
              >
                <Chip label={option.label} selected={selected} wrap />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}
