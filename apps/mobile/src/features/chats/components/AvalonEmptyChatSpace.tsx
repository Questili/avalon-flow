import type { ReactNode } from "react";
import { View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

/**
 * Keeps an empty chat's words in the middle of what the bar, the composer and the keyboard leave.
 * It lies over the feed: the list lifts its whole content by the keyboard, under the bar.
 */
export function AvalonEmptyChatSpace(props: {
  /** The feed's own height, down to the bottom of the screen. */
  readonly height: number;
  readonly top: number;
  readonly composerHeight: number;
  /** How far the composer stays below the keyboard's top, as its sticky view has it. */
  readonly keyboardOffset: number;
  readonly followsKeyboard: boolean;
  readonly children: ReactNode;
}) {
  const { composerHeight, keyboardOffset, followsKeyboard } = props;
  const { height: keyboard } = useReanimatedKeyboardAnimation();
  const clearOfComposer = useAnimatedStyle(() => ({
    paddingBottom:
      composerHeight + (followsKeyboard ? Math.max(0, -keyboard.value - keyboardOffset) : 0),
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: props.height,
          paddingTop: props.top,
          justifyContent: "center",
        },
        clearOfComposer,
      ]}
    >
      {/* Large text gives up its end, never its title. */}
      <View className="shrink overflow-hidden">{props.children}</View>
    </Animated.View>
  );
}
