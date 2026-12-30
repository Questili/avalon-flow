import { avalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMessageEmbed } from "@t3tools/contracts/avalonUiBlock";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { AppText as Text } from "../../../components/ui/AppText";
import { AvalonVisual } from "./AvalonVisual";
import { AvalonChartCard } from "./AvalonWidgetView";

/** A figure the host drew for a block of a doc or a message, at its column's width. */
export function AvalonEmbedView(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly embed: AvalonMessageEmbed;
}) {
  const { embed } = props;
  switch (embed._tag) {
    case "ui":
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {embed.fallback}
        </Text>
      );
    case "chart":
      return <AvalonChartCard view={avalonChartView(embed.chart)} />;
    case "visual":
      return (
        <AvalonVisual environmentId={props.environmentId} orgId={props.orgId} visual={embed} />
      );
    case "broken":
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {embed.message}
        </Text>
      );
  }
}
