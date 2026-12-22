import { View } from "react-native";
import Animated, { Easing, ReduceMotion, withTiming } from "react-native-reanimated";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { useReduceMotionEnabled } from "../../../lib/appState";

export const AVALON_TASK_CHECK_MS = 140;

function drawCheck() {
  "worklet";
  return {
    initialValues: { width: 0 },
    animations: {
      width: withTiming(20, {
        duration: AVALON_TASK_CHECK_MS,
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.System,
      }),
    },
  };
}

/** Reveal the system check along its stroke without scaling the badge or shifting the title. */
export function AvalonTaskCheck() {
  const still = useReduceMotionEnabled();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="size-[20px] rounded-full bg-primary"
    >
      <Animated.View className="overflow-hidden" entering={still ? undefined : drawCheck}>
        <View className="size-[20px] items-center justify-center">
          <SymbolView
            name="checkmark"
            size={13}
            weight="bold"
            tintColorClassName="accent-primary-foreground"
          />
        </View>
      </Animated.View>
    </View>
  );
}
