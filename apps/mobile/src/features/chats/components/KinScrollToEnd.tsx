import { KIN_SCROLL_TO_END_LABEL } from "@t3tools/client-runtime/kin/kinChatScreen";
import { GlassView } from "expo-glass-effect";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { ControlPill } from "../../../components/ui/ControlPill";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";

const ENTERING = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
const EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

/**
 * The round way down, at the right of its own solid row on the composer: the feed ends above the
 * row, so the button never sits over a message.
 */
export function KinScrollToEnd(props: {
  readonly colorScheme: "light" | "dark";
  readonly onPress: () => void;
}) {
  return (
    <Animated.View
      entering={ENTERING}
      exiting={EXITING}
      pointerEvents="box-none"
      className="flex-row justify-end bg-screen px-3 pt-1"
    >
      {NATIVE_LIQUID_GLASS_SUPPORTED ? (
        <GlassView
          colorScheme={props.colorScheme}
          glassEffectStyle="regular"
          isInteractive
          style={{ width: 44, height: 44, borderRadius: 22, overflow: "hidden" }}
        >
          <ControlPill
            accessibilityLabel={KIN_SCROLL_TO_END_LABEL}
            className="h-11 w-11 bg-transparent"
            icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
            onPress={props.onPress}
          />
        </GlassView>
      ) : (
        <ControlPill
          accessibilityLabel={KIN_SCROLL_TO_END_LABEL}
          className="h-11 w-11 border border-border bg-glass-fallback shadow-md shadow-black/10"
          icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
          onPress={props.onPress}
        />
      )}
    </Animated.View>
  );
}
