import { type ReactNode, useEffect } from "react";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../../lib/appState";

export type KinMilestoneBeatKind = "pop" | "settle" | "pulse" | "clear";

const PEAK: Record<
  KinMilestoneBeatKind,
  { readonly start: number; readonly peak: number; readonly upMs: number; readonly downMs: number }
> = {
  pop: { start: 1, peak: 1.14, upMs: 160, downMs: 240 },
  settle: { start: 0.94, peak: 1.04, upMs: 170, downMs: 190 },
  pulse: { start: 1, peak: 1.2, upMs: 120, downMs: 190 },
  clear: { start: 0.9, peak: 1.1, upMs: 180, downMs: 220 },
};

/**
 * Plays a single bounded scale beat when `active` becomes true and Reduce Motion is off.
 * Under Reduce Motion, renders static with zero animation.
 */
export function KinMilestoneBeat(props: {
  readonly active: boolean;
  readonly kind: KinMilestoneBeatKind;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const scale = useSharedValue(1);
  const { active, kind } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a single bounded Reanimated beat on milestone transition
  useEffect(() => {
    if (!active || reduceMotion) {
      scale.value = 1;
      return;
    }
    const spec = PEAK[kind];
    scale.value = spec.start;
    scale.value = withSequence(
      withTiming(spec.peak, { duration: spec.upMs, easing: Easing.out(Easing.cubic) }),
      withTiming(1, { duration: spec.downMs, easing: Easing.out(Easing.cubic) }),
    );
  }, [active, kind, reduceMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return <Animated.View style={animatedStyle}>{props.children}</Animated.View>;
}
