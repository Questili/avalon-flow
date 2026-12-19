import { kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import type {
  EnvironmentId,
  KinMessageEmbed,
  KinOrgId,
  KinUiSubscribeInput,
} from "@t3tools/contracts";

import { AppText as Text } from "../../../components/ui/AppText";
import { KinUiBlock } from "./KinUiBlock";
import { KinVisual } from "./KinVisual";
import { KinChartCard } from "./KinWidgetView";

/** A figure the host drew for a block of a doc or a message, at its column's width. */
export function KinEmbedView(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly embed: KinMessageEmbed;
  readonly uiTarget?: Pick<KinUiSubscribeInput, "chatId" | "messageId"> | undefined;
  readonly onUiReply?: ((text: string) => void) | undefined;
}) {
  const { embed } = props;
  switch (embed._tag) {
    case "ui":
      return props.uiTarget ? (
        <KinUiBlock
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
      return <KinChartCard view={kinChartView(embed.chart)} />;
    case "visual":
      return <KinVisual environmentId={props.environmentId} orgId={props.orgId} visual={embed} />;
    case "broken":
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {embed.message}
        </Text>
      );
  }
}
