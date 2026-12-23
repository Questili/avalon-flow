import { useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "./AppText";
import { LANE_GAP, LANE_MARGIN, laneWidth, type BoardLanesProps } from "./BoardLanes.types";
import { ListSection } from "./ListSection";
export type { BoardLane, BoardLanesProps } from "./BoardLanes.types";

/** Lanes side by side with Material headers. Android scrolls freely and settles on the nearest. */
export function BoardLanes(props: BoardLanesProps) {
  const { width, fontScale } = useWindowDimensions();
  const lane = laneWidth(width, fontScale);
  const [contentOffset] = useState({ x: (props.startAt ?? 0) * (lane + LANE_GAP), y: 0 });
  return (
    <ScrollView
      horizontal
      contentOffset={contentOffset}
      nestedScrollEnabled
      overScrollMode="auto"
      accessibilityLabel={props.accessibilityLabel}
      showsHorizontalScrollIndicator={false}
      snapToOffsets={props.lanes.map((_, index) => index * (lane + LANE_GAP))}
      contentContainerStyle={{ paddingHorizontal: LANE_MARGIN, gap: LANE_GAP }}
    >
      {props.lanes.map((one) => (
        <View key={one.id} style={{ width: lane }} className="gap-2">
          <View
            accessible
            accessibilityRole="header"
            accessibilityLabel={one.accessibilityLabel}
            className="min-h-12 flex-row items-center justify-between gap-3 px-4"
          >
            <Text textRole="body" className="shrink font-t3-medium text-foreground">
              {one.title}
            </Text>
            <Text textRole="footnote" className="tabular-nums text-foreground-muted">
              {one.detail}
            </Text>
          </View>
          <ListSection>{one.children}</ListSection>
        </View>
      ))}
    </ScrollView>
  );
}
