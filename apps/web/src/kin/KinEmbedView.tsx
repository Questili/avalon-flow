import { kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import type {
  EnvironmentId,
  KinMessageEmbed,
  KinOrgId,
  KinUiSubscribeInput,
} from "@t3tools/contracts";

import { CardFrame } from "./KinCards";
import { KinChart } from "./KinChart";
import { KinUiBlock } from "./KinUiBlock";
import { KinVisual } from "./KinVisual";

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
        <p>{embed.fallback}</p>
      );
    case "chart":
      return (
        <CardFrame>
          <KinChart view={kinChartView(embed.chart)} />
        </CardFrame>
      );
    case "visual":
      return (
        <CardFrame label={embed.title}>
          <KinVisual environmentId={props.environmentId} orgId={props.orgId} visual={embed} />
        </CardFrame>
      );
    case "broken":
      return <p className="text-sm text-muted-foreground">{embed.message}</p>;
  }
}
