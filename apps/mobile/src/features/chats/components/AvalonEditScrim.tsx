import { Pressable } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { MOBILE_MOTION } from "../../../lib/designTokens";

const ENTER = FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System);
const EXIT = FadeOut.duration(MOBILE_MOTION.adjust).reduceMotion(ReduceMotion.System);

/**
 * Dims the feed while the composer edits a message; a tap on it cancels. Screen readers skip it:
 * the composer's Cancel does the same.
 */
export function AvalonEditScrim(props: { readonly onCancel: () => void }) {
  return (
    <Animated.View
      entering={ENTER}
      exiting={EXIT}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute inset-0"
    >
      <Pressable className="flex-1 bg-black/35" onPress={props.onCancel} />
    </Animated.View>
  );
}
