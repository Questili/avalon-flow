import { useAtomValue } from "@effect/atom-react";
import type { LegendListProps, LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { avalonSchedule } from "@t3tools/client-runtime/avalon/react/avalonPeopleHooks";
import * as Atom from "effect/reactivity/Atom";
import { useState, type ComponentType, type ReactNode, type Ref } from "react";
import { View, type ScrollViewProps } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  makeMutable,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
  type LayoutAnimationsValues,
} from "react-native-reanimated";

import { MOBILE_MOTION } from "../../../lib/designTokens";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../../state/atom-registry";

/*
 * How rows move, everywhere: what a person's own act takes away closes, what it brings back opens,
 * and the rest moves with it. Nothing moves for a first load, a scroll or somebody else's change, so
 * a row is still unless its reader has just done something here.
 */

const TIMING = {
  duration: MOBILE_MOTION.enter,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
/** A save may take this long to reach the list it changes. */
const MOVES_MS = 3_000;

const movesUntil = makeMutable(0);
let until = 0;
const arriving = new Set<string>();
const NONE: ReadonlySet<string> = new Set();
const leavingAtom = Atom.make(NONE).pipe(Atom.keepAlive);
let stay = () => {};

/** The reader's own act is about to change the rows shown: which it brings back, and takes away. */
export function avalonRowsMove(
  rows: { readonly arrive?: ReadonlyArray<string>; readonly leave?: ReadonlyArray<string> } = {},
) {
  const now = Date.now();
  if (until < now) arriving.clear();
  for (const id of rows.arrive ?? []) arriving.add(id);
  until = now + MOVES_MS;
  movesUntil.set(until);
  const { leave } = rows;
  if (leave === undefined) return;
  appAtomRegistry.update(leavingAtom, (all) => new Set([...all, ...leave]));
  stay();
  stay = avalonSchedule(() => appAtomRegistry.set(leavingAtom, NONE), MOVES_MS);
}

const glides = (values: LayoutAnimationsValues) => {
  "worklet";
  const timing = Date.now() < movesUntil.value ? TIMING : { ...TIMING, duration: 0 };
  return {
    initialValues: {
      originX: values.currentOriginX,
      originY: values.currentOriginY,
      width: values.currentWidth,
      height: values.currentHeight,
    },
    animations: {
      originX: withTiming(values.targetOriginX, timing),
      originY: withTiming(values.targetOriginY, timing),
      width: withTiming(values.targetWidth, timing),
      height: withTiming(values.targetHeight, timing),
    },
  };
};
const closes = (values: ExitAnimationsValues) => {
  "worklet";
  return {
    initialValues: { opacity: 1, height: values.currentHeight },
    animations: { opacity: withTiming(0, TIMING), height: withTiming(0, TIMING) },
  };
};
const opens = (values: EntryAnimationsValues) => {
  "worklet";
  return {
    initialValues: { opacity: 0, height: 0 },
    animations: {
      opacity: withTiming(1, TIMING),
      height: withTiming(values.targetHeight, TIMING),
    },
  };
};
const appears = FadeIn.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System);

/** One row of an `AvalonRowList`. `leaving` once it is known to go with the next rows. */
export function AvalonRow(props: {
  readonly id: string;
  readonly leaving?: boolean;
  /** Among rows no `AvalonRowList` lays out, so it moves by itself. */
  readonly glides?: boolean;
  readonly children: ReactNode;
}) {
  const leaves = useAtomValue(leavingAtom).has(props.id) || props.leaving === true;
  const [entering] = useState(() =>
    Date.now() >= until ? undefined : arriving.has(props.id) ? opens : appears,
  );
  return (
    <Animated.View
      collapsable={false}
      entering={entering}
      exiting={leaves ? closes : undefined}
      layout={props.glides === true ? glides : undefined}
      style={leaves || entering === opens ? CLIPPED : undefined}
    >
      {props.children}
    </Animated.View>
  );
}
const CLIPPED = { overflow: "hidden" } as const;

/** The app's list, whose rows move together when its reader's own act changes them. */
export function AvalonRowList<Item>({
  scroll: Scroll = NativeScrollView,
  ...props
}: Omit<LegendListProps<Item>, "renderScrollComponent" | "children" | "onScroll"> & {
  readonly scroll?: ComponentType<ScrollViewProps>;
  readonly ref?: Ref<LegendListRef>;
}) {
  return (
    <AnimatedLegendList<Item>
      {...(props as object as Parameters<typeof AnimatedLegendList<Item>>[0])}
      style={FILLS}
      itemLayoutAnimation={glides}
      renderScrollComponent={(scroll) => <Scroll {...scroll} />}
    />
  );
}
const FILLS = { flex: 1 } as const;

/** What a row unfolds: it opens and closes under its row, and moves what is below with it. */
export function AvalonUnfold(props: { readonly open: boolean; readonly children: ReactNode }) {
  const { open } = props;
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const height = useSharedValue(0);
  const share = useDerivedValue(() =>
    withTiming(open ? 1 : 0, TIMING, (finished) => {
      if (finished === true && !open) runOnJS(setMounted)(false);
    }),
  );
  const clip = useAnimatedStyle(() => ({
    height: share.value === 1 ? "auto" : height.value * share.value,
    opacity: share.value,
  }));
  if (!mounted) return null;
  return (
    <Animated.View style={[CLIPPED, clip]}>
      <View onLayout={(event) => height.set(event.nativeEvent.layout.height)}>
        {props.children}
      </View>
    </Animated.View>
  );
}

/** What was waited for fades in over its placeholder, and what was here at once just stands. */
export function AvalonLoaded(props: { readonly waited: boolean; readonly children: ReactNode }) {
  const [entering] = useState(() => (props.waited ? appears : undefined));
  return (
    <Animated.View collapsable={false} entering={entering} className="flex-1">
      {props.children}
    </Animated.View>
  );
}

/** Whether what is `ready` at `place` came after a wait for it that was seen. */
export function useAvalonWaited(place: string, ready: boolean) {
  const [last, setLast] = useState({ place, ready, waited: false });
  if (last.place === place && last.ready === ready) return last.waited;
  const waited = last.place === place && ready;
  setLast({ place, ready, waited });
  return waited;
}
