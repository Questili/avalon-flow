import { avalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMessageEmbed } from "@t3tools/contracts/avalonUiBlock";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { CardFrame } from "./AvalonCards";
import { AvalonChart } from "./AvalonChart";
import { AvalonVisual } from "./AvalonVisual";

/** A figure the host drew for a block of a doc or a message, at its column's width. */
export function AvalonEmbedView(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly embed: AvalonMessageEmbed;
}) {
  const { embed } = props;
  switch (embed._tag) {
    case "ui":
      // A live view from before Spaces: its words stay, since nothing answers for its data now.
      return <p>{embed.fallback}</p>;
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
