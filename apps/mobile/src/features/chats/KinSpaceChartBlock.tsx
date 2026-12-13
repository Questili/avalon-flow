import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceCharts } from "@t3tools/client-runtime/kin/kinSpaceChart";
import type { KinSpaceChart } from "@t3tools/contracts";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinSectionOn } from "./state/useKinShell";
import { KinChart } from "./widgets/KinChart";

export function KinSpaceChartBlock({
  block,
  kit,
}: {
  readonly block: KinSpaceChart;
  readonly kit: KinSpaceKit;
}) {
  const dealsOn = useKinSectionOn(kit.target.environmentId, "deals");
  if (block.hidden) return null;
  const unread = kit.m(
    block.source.list === "deals" && !dealsOn ? KIN_SPACE_COPY.dealsOff : KIN_SPACE_COPY.notYours,
  );
  const charts = kinSpaceCharts(kit, block, unread);
  if (typeof charts === "string")
    return (
      <ListSection title={kinSpaceBlockTitle(block)}>
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {charts}
        </Text>
      </ListSection>
    );
  return charts.map((view) => (
    <ListSection key={view.title}>
      <View className="px-4 py-3">
        <KinChart view={view} />
      </View>
    </ListSection>
  ));
}
