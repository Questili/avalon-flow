import { useRef, useState } from "react";
import {
  type LayoutRectangle,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
} from "react-native";

import { Chip } from "../../../components/ui/Chip";

/** The room at each end of the row. */
const EDGE = 16;

export interface AvalonTabChip {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress?: () => void;
}

/** A page's own pages as chips, on one line that scrolls sideways so a long language never wraps. */
export function AvalonTabChips(props: {
  readonly label: string;
  readonly tabs: ReadonlyArray<AvalonTabChip>;
}) {
  const row = useRef<ScrollViewInstance>(null);
  const sizes = useRef({ shown: 0, all: 0, x: 0, chips: new Map<string, LayoutRectangle>() });
  const [more, setMore] = useState(false);
  const moved = useRef(false);
  /** Brings a chip to the middle, as far as the row goes: it may stand beside something else. */
  const reveal = (id: string | undefined, animated: boolean) => {
    const { shown, all, chips } = sizes.current;
    const chip = id === undefined ? undefined : chips.get(id);
    if (chip === undefined || shown === 0 || all <= shown) return;
    const x = chip.x + (chip.width - shown) / 2;
    row.current?.scrollTo({ x: Math.max(0, Math.min(x, all - shown)), animated });
  };
  /** Whether chips run on past the right edge, which a fade there says. */
  const look = () => {
    const { shown, all, x } = sizes.current;
    setMore(shown > 0 && all - shown - x > EDGE);
  };
  const chosen = props.tabs.find((tab) => tab.selected)?.id;
  // Sizes arrive one at a time, so each asks again until a finger has moved the row.
  const start = () => {
    if (!moved.current) reveal(chosen, false);
  };
  return (
    // Each chip is touched on 48 but drawn on 32; the row gives the difference back to the page.
    <View accessibilityLabel={props.label} className="-my-2">
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: EDGE, gap: 8 }}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          sizes.current.x = nativeEvent.contentOffset.x;
          look();
        }}
        onScrollBeginDrag={() => {
          moved.current = true;
        }}
        // The row is drawn anew on each page, so the page's own chip may start out of sight.
        onLayout={({ nativeEvent: { layout } }) => {
          sizes.current.shown = layout.width;
          look();
          start();
        }}
        onContentSizeChange={(all) => {
          sizes.current.all = all;
          look();
          start();
        }}
      >
        {props.tabs.map((tab) => (
          <View
            key={tab.id}
            onLayout={({ nativeEvent: { layout } }) => {
              sizes.current.chips.set(tab.id, layout);
              if (tab.id === chosen) start();
            }}
          >
            {tab.onPress === undefined ? (
              <View className="min-h-12 justify-center">
                <Chip label={tab.label} selected={tab.selected} whole />
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tab.label}
                accessibilityState={{ selected: tab.selected }}
                className="min-h-12 min-w-12 justify-center active:opacity-70"
                onPress={() => {
                  reveal(tab.id, true);
                  tab.onPress?.();
                }}
              >
                <Chip label={tab.label} selected={tab.selected} whole />
              </Pressable>
            )}
          </View>
        ))}
      </ScrollView>
      {more ? (
        <View
          pointerEvents="none"
          className="absolute inset-y-0 -right-4 w-10 bg-linear-to-r from-screen/0 to-screen"
        />
      ) : null}
    </View>
  );
}
