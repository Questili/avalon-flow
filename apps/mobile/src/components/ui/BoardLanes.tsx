import { useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";

import { LANE_GAP, LANE_MARGIN, laneWidth, type BoardLanesProps } from "./BoardLanes.types";
import { ListSection } from "./ListSection";
import { GroupHeading } from "./RecordRow";
export type { BoardLane, BoardLanesProps } from "./BoardLanes.types";

/** Lanes side by side that settle on one at a time, as iOS pages its own columns. */
export function BoardLanes(props: BoardLanesProps) {
  const { width, fontScale } = useWindowDimensions();
  const lane = laneWidth(width, fontScale);
  const [contentOffset] = useState({ x: (props.startAt ?? 0) * (lane + LANE_GAP), y: 0 });
  return (
    <ScrollView
      horizontal
      contentOffset={contentOffset}
      accessibilityLabel={props.accessibilityLabel}
      showsHorizontalScrollIndicator={false}
      decelerationRate="fast"
      snapToInterval={lane + LANE_GAP}
      snapToAlignment="start"
      contentContainerStyle={{ paddingHorizontal: LANE_MARGIN, gap: LANE_GAP }}
    >
      {props.lanes.map((one) => (
        <View key={one.id} style={{ width: lane }} className="gap-2">
          <GroupHeading
            title={one.title}
            detail={one.detail}
            accessibilityLabel={one.accessibilityLabel}
          />
          <ListSection>{one.children}</ListSection>
        </View>
      ))}
    </ScrollView>
  );
}
