import { ScrollView, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "./AppText";
import { LANE_GAP, LANE_MARGIN, laneWidth, type BoardLanesProps } from "./BoardLanes.types";
import { ListSection } from "./ListSection";
export type { BoardLane, BoardLanesProps } from "./BoardLanes.types";

/** Lanes side by side that settle on one at a time, as iOS pages its own columns. */
export function BoardLanes(props: BoardLanesProps) {
  const { width, fontScale } = useWindowDimensions();
  const lane = laneWidth(width, fontScale);
  return (
    <ScrollView
      horizontal
      accessibilityLabel={props.accessibilityLabel}
      showsHorizontalScrollIndicator={false}
      decelerationRate="fast"
      snapToInterval={lane + LANE_GAP}
      snapToAlignment="start"
      contentContainerStyle={{ paddingHorizontal: LANE_MARGIN, gap: LANE_GAP }}
    >
      {props.lanes.map((one) => (
        <View key={one.id} style={{ width: lane }} className="gap-2">
          <View
            accessible
            accessibilityRole="header"
            accessibilityLabel={one.accessibilityLabel}
            className="flex-row items-baseline justify-between gap-3 px-2"
          >
            <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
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
