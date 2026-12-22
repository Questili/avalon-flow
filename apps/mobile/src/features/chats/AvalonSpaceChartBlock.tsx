import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonSpaceCharts } from "@t3tools/client-runtime/avalon/avalonSpaceChart";
import type { AvalonSpaceChart } from "@t3tools/contracts";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { useAvalonSectionOn } from "./state/useAvalonShell";
import { AvalonChart } from "./widgets/AvalonChart";

export function AvalonSpaceChartBlock({
  block,
  kit,
}: {
  readonly block: AvalonSpaceChart;
  readonly kit: AvalonSpaceKit;
}) {
  const dealsOn = useAvalonSectionOn(kit.target.environmentId, "deals");
  if (block.hidden) return null;
  const unread = kit.m(
    block.source.list === "deals" && !dealsOn
      ? AVALON_SPACE_COPY.dealsOff
      : AVALON_SPACE_COPY.notYours,
  );
  const charts = avalonSpaceCharts(kit, block, unread);
  if (typeof charts === "string")
    return (
      <ListSection title={avalonSpaceBlockTitle(block)}>
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {charts}
        </Text>
      </ListSection>
    );
  return charts.map((view) => (
    <ListSection key={view.title}>
      <View className="px-4 py-3">
        <AvalonChart view={view} />
      </View>
    </ListSection>
  ));
}
