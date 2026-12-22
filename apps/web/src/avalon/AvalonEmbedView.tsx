import { avalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import type {
  EnvironmentId,
  AvalonMessageEmbed,
  AvalonOrgId,
  AvalonUiSubscribeInput,
} from "@t3tools/contracts";

import { CardFrame } from "./AvalonCards";
import { AvalonChart } from "./AvalonChart";
import { AvalonUiBlock } from "./AvalonUiBlock";
import { AvalonVisual } from "./AvalonVisual";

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
        <p>{embed.fallback}</p>
      );
    case "chart":
      return (
        <CardFrame>
          <AvalonChart view={avalonChartView(embed.chart)} />
        </CardFrame>
      );
    case "visual":
      return (
        <div className="w-full py-1">
          <AvalonVisual environmentId={props.environmentId} orgId={props.orgId} visual={embed} />
        </div>
      );
    case "broken":
      return <p className="text-sm text-muted-foreground">{embed.message}</p>;
  }
}
