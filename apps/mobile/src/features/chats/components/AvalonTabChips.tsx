import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { type LayoutRectangle, ScrollView, type ScrollViewInstance, View } from "react-native";

import { Chip } from "../../../components/ui/Chip";

/** The room at each end of the row. */
const EDGE = 16;

export interface AvalonTabChip {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  /** What waits on this person there. */
  readonly count?: number;
  readonly onPress?: () => void;
}

/** A page's own pages as chips, on one line that scrolls sideways so a long language never wraps. */
export function AvalonTabChips(props: {
  readonly label: string;
  readonly tabs: ReadonlyArray<AvalonTabChip>;
}) {
  const gt = useGT();
  const row = useRef<ScrollViewInstance>(null);
  const sizes = useRef({ shown: 0, all: 0, chips: new Map<string, LayoutRectangle>() });
  const moved = useRef(false);
  /** Brings a chip to the middle, as far as the row goes: it may stand beside something else. */
  const reveal = (id: string | undefined, animated: boolean) => {
    const { shown, all, chips } = sizes.current;
    const chip = id === undefined ? undefined : chips.get(id);
    if (chip === undefined || shown === 0 || all <= shown) return;
    const x = chip.x + (chip.width - shown) / 2;
    row.current?.scrollTo({ x: Math.max(0, Math.min(x, all - shown)), animated });
  };
  const chosen = props.tabs.find((tab) => tab.selected)?.id;
  // Sizes arrive one at a time, so each asks again until a finger has moved the row.
  const start = () => {
    if (!moved.current) reveal(chosen, false);
  };
  return (
    <View accessibilityLabel={props.label}>
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: EDGE, gap: 8 }}
        onScrollBeginDrag={() => {
          moved.current = true;
        }}
        // The row is drawn anew on each page, so the page's own chip may start out of sight.
        onLayout={({ nativeEvent: { layout } }) => {
          sizes.current.shown = layout.width;
          start();
        }}
        onContentSizeChange={(all) => {
          sizes.current.all = all;
          start();
        }}
      >
        {props.tabs.map((tab) => {
          const count = avalonAttentionBadge(tab.count ?? 0);
          return (
            <View
              key={tab.id}
              onLayout={({ nativeEvent: { layout } }) => {
                sizes.current.chips.set(tab.id, layout);
                if (tab.id === chosen) start();
              }}
            >
              <Chip
                label={count === null ? tab.label : `${tab.label} ${count}`}
                {...(count === null
                  ? {}
                  : { accessibilityLabel: gt`${{ tab: tab.label }}, ${{ count }} waiting on you` })}
                selected={tab.selected}
                whole
                {...(tab.onPress === undefined
                  ? {}
                  : {
                      onPress: () => {
                        reveal(tab.id, true);
                        tab.onPress?.();
                      },
                    })}
              />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
