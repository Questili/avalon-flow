import { Pressable, View } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import {
  SegmentedControl,
  type SegmentedControlProps,
} from "../../../components/ui/SegmentedControl";
import { useAvalonTextGrows } from "./avalonTextGrows";

export function AvalonSegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  // UIKit fixes the height and Android caps each label at one line.
  if (!useAvalonTextGrows()) return <SegmentedControl {...props} />;

  return (
    <View className={props.className}>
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
    </View>
  );
}
