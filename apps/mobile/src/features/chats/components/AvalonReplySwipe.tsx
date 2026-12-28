import { useEffectEvent, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { avalonHaptics } from "../avalonHaptics";

/** How far a drag goes before letting go replies. */
const TRIGGER = 48;
// Past this the message drags heavier, and it never passes MAX_TRAVEL.
const SOFT_TRAVEL = 56;
const MAX_TRAVEL = 72;
// The screen's left edge stays the system's own swipe back.
const EDGE = 20;
const BADGE = 32;
// Taller than this, a message's middle can be off screen, so the arrow comes up by the finger.
const TALL = 240;
const SETTLE = { damping: 24, stiffness: 320, mass: 0.7 };

/** How far the message has moved for a finger `drag` along: one to one, then ever less. */
function avalonReplyTravel(drag: number): number {
  "worklet";
  if (drag <= SOFT_TRAVEL) return Math.max(0, drag);
  const room = MAX_TRAVEL - SOFT_TRAVEL;
  const over = drag - SOFT_TRAVEL;
  return SOFT_TRAVEL + (room * over) / (room + over);
}

/**
 * A message a swipe to the right answers: the swipe only fills the reply, nothing is sent. A drag
 * that starts up, down or to the left fails at once, so the feed scrolls as before and the
 * message keeps its own press and long press. With reduced motion only the arrow fades in.
 */
export function AvalonReplySwipe(props: {
  readonly onReply: () => void;
  readonly children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const travel = useSharedValue(0);
  const armed = useSharedValue(false);
  const touchY = useSharedValue(0);
  const height = useSharedValue(0);
  const reply = useEffectEvent(() => props.onReply());
  const tick = useEffectEvent(() => avalonHaptics.confirm());
  const [gesture] = useState(() =>
    Gesture.Pan()
      // One number each: a pair is [left, right], and [12, …] would claim every drag short of 12.
      .activeOffsetX(12)
      .failOffsetX(-12)
      .failOffsetY([-12, 12])
      .hitSlop({ left: -EDGE })
      .onBegin((event) => {
        touchY.set(event.y);
      })
      .onUpdate((event) => {
        travel.set(avalonReplyTravel(event.translationX));
        const past = event.translationX >= TRIGGER;
        if (past === armed.get()) return;
        armed.set(past);
        if (past) runOnJS(tick)();
      })
      .onEnd((_event, success) => {
        if (success && armed.get()) runOnJS(reply)();
      })
      .onFinalize(() => {
        armed.set(false);
        if (travel.get() !== 0) travel.set(withSpring(0, SETTLE));
      }),
  );
  const messageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: reducedMotion ? 0 : travel.get() }],
  }));
  const badgeStyle = useAnimatedStyle(() => {
    const shown = interpolate(travel.get(), [8, TRIGGER], [0, 1], Extrapolation.CLAMP);
    const tall = height.get() > TALL;
    const middle = tall ? touchY.get() : height.get() / 2;
    return {
      opacity: shown,
      transform: [
        { translateY: middle - BADGE / 2 },
        { scale: reducedMotion ? 1 : 0.6 + 0.4 * shown },
      ],
    };
  });
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} onLayout={(event) => height.set(event.nativeEvent.layout.height)}>
        <Animated.View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          className="absolute top-0 left-3 items-center justify-center rounded-full bg-subtle-strong"
          style={[{ width: BADGE, height: BADGE }, badgeStyle]}
        >
          <SymbolView
            name="arrowshape.turn.up.left.fill"
            size={16}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Animated.View>
        <Animated.View style={messageStyle}>{props.children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
