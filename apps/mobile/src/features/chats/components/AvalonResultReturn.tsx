import { useNavigation } from "@react-navigation/native";
import { useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  useAnimatedValue,
  View,
  type ViewInstance,
} from "react-native";

import { useReduceMotionEnabled } from "../../../lib/appState";
import type { AvalonScrollView } from "./AvalonScrollView";

const isNativeView = (element: ViewInstance["firstElementChild"]): element is ViewInstance =>
  element !== null && "focus" in element && "measure" in element;

/** Keep only geometry and a stable row id on this page. A fresh answer may reorder or omit it. */
export function useAvalonResultReturn(ready: boolean) {
  const scrollRef = useRef<ComponentRef<typeof AvalonScrollView>>(null);
  const rows = useRef(new Map<string, ViewInstance>());
  const saved = useRef<{ id: string; top: number; offset: number } | null>(null);
  const [marked, setMarked] = useState<string | null>(null);
  const navigation = useNavigation();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only Back to this page should reveal the mark, never the outgoing press
  useLayoutEffect(
    () => navigation.addListener("focus", () => setMarked(saved.current?.id ?? null)),
    [navigation],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore the native scroll offset only after the new authorized rows have mounted
  useLayoutEffect(() => {
    if (!marked || !ready) return;
    const last = saved.current;
    const scroll = scrollRef.current;
    if (!last || !scroll) return;
    saved.current = null;
    const row = rows.current.get(last.id);
    const y = row
      ? scroll.scrollTop +
        row.getBoundingClientRect().top -
        scroll.getBoundingClientRect().top -
        last.top
      : last.offset;
    scroll.scrollTo({ y, animated: false });
    const button = row?.firstElementChild ?? null;
    if (isNativeView(button)) AccessibilityInfo.sendAccessibilityEvent(button, "focus");
  }, [marked, ready]);

  return {
    scrollRef,
    remember(id: string) {
      const scroll = scrollRef.current;
      const row = rows.current.get(id);
      if (!scroll || !row) return;
      setMarked(null);
      saved.current = {
        id,
        top: row.getBoundingClientRect().top - scroll.getBoundingClientRect().top,
        offset: scroll.scrollTop,
      };
    },
    attach(id: string, node: ViewInstance | null) {
      if (node) rows.current.set(id, node);
      else rows.current.delete(id);
    },
    marked: ready ? marked : null,
    clear() {
      saved.current = null;
      setMarked(null);
    },
  };
}

export type AvalonResultReturn = ReturnType<typeof useAvalonResultReturn>;

export function AvalonResultRow(props: {
  readonly id: string;
  readonly place?: AvalonResultReturn | undefined;
  readonly children: ReactNode;
}) {
  const { place, id } = props;
  return (
    <View ref={place && ((node) => place.attach(id, node))}>
      {props.children}
      {place?.marked === id ? <AvalonReturnTint onEnd={place.clear} /> : null}
    </View>
  );
}

function AvalonReturnTint({ onEnd }: { readonly onEnd: () => void }) {
  const opacity = useAnimatedValue(1);
  const still = useReduceMotionEnabled();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a single hint after the native Back transition, cancelled when leaving again
  useLayoutEffect(() => {
    const fade = Animated.timing(opacity, {
      delay: still ? 640 : 300,
      duration: still ? 0 : 340,
      toValue: 0,
      useNativeDriver: true,
    });
    fade.start(({ finished }) => {
      if (finished) onEnd();
    });
    return () => fade.stop();
  }, [opacity, still, onEnd]);
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute inset-0 bg-primary/10"
      style={{ opacity }}
    />
  );
}
