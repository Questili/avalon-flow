import { avalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import type {
  EnvironmentId,
  AvalonMessageEmbed,
  AvalonOrgId,
  AvalonUiSubscribeInput,
} from "@t3tools/contracts";

import { AppText as Text } from "../../../components/ui/AppText";
import { AvalonUiBlock } from "./AvalonUiBlock";
import { AvalonVisual } from "./AvalonVisual";
import { AvalonChartCard } from "./AvalonWidgetView";

/** A figure the host drew for a block of a doc or a message, at its column's width. */
export function AvalonEmbedView(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly embed: AvalonMessageEmbed;
  readonly uiTarget?: Pick<AvalonUiSubscribeInput, "chatId" | "messageId"> | undefined;
  readonly onUiReply?: ((text: string) => void) | undefined;
}) {
  const { embed } = props;
  switch (embed._tag) {
    case "ui":
      return props.uiTarget ? (
        <AvalonUiBlock
          environmentId={props.environmentId}
          input={{ orgId: props.orgId, ...props.uiTarget, figureId: embed.figureId }}
          figure={embed}
          onReply={props.onUiReply}
        />
      ) : (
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
