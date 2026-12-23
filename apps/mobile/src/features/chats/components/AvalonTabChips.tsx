import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { ScrollView, type ScrollViewInstance, useWindowDimensions, View } from "react-native";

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
  const { width } = useWindowDimensions();
  return (
    <View accessibilityLabel={props.label}>
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: EDGE, gap: 8 }}
      >
        {props.tabs.map((tab) => {
          const count = avalonAttentionBadge(tab.count ?? 0);
          return (
            <View
              key={tab.id}
              // The row is drawn anew on each page, so the page's own chip may start out of sight.
              onLayout={({ nativeEvent: { layout } }) => {
                const past = layout.x + layout.width + EDGE - width;
                if (tab.selected && past > 0) row.current?.scrollTo({ x: past, animated: false });
              }}
            >
              <Chip
                label={count === null ? tab.label : `${tab.label} ${count}`}
                {...(count === null
                  ? {}
                  : { accessibilityLabel: gt`${{ tab: tab.label }}, ${{ count }} waiting on you` })}
                selected={tab.selected}
                whole
                {...(tab.onPress === undefined ? {} : { onPress: tab.onPress })}
              />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
