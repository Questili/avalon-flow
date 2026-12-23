import { kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import type { EnvironmentId, KinMessageEmbed, KinOrgId } from "@t3tools/contracts";

import { CardFrame } from "./KinCards";
import { KinChart } from "./KinChart";
import { KinVisual } from "./KinVisual";

/** A figure the host drew for a block of a doc or a message, at its column's width. */
export function KinEmbedView(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly embed: KinMessageEmbed;
}) {
  const { embed } = props;
  switch (embed._tag) {
    case "ui":
      // A live view from before Spaces: its words stay, since nothing answers for its data now.
      return <p>{embed.fallback}</p>;
    case "chart":
      return (
        <CardFrame>
          <KinChart view={kinChartView(embed.chart)} />
        </CardFrame>
      );
    case "visual":
      return (
        <div className="w-full py-1">
          <KinVisual environmentId={props.environmentId} orgId={props.orgId} visual={embed} />
        </div>
      );
    case "broken":
      return <p className="text-sm text-muted-foreground">{embed.message}</p>;
  }
}
