import { avalonSpaceCharts } from "@t3tools/client-runtime/avalon/avalonSpaceChart";
import type { AvalonSpaceChart } from "@t3tools/contracts";

import { AvalonChart } from "../AvalonChart";
import { BlockHeader } from "./BlockHeader";
import type { Kit } from "./kit";
import { SpaceNote, SpaceSurface } from "./surfaces";
import { useUnreadWords } from "./UnreadNote";

export function ChartBlock({
  block,
  kit,
}: {
  readonly block: AvalonSpaceChart;
  readonly kit: Kit;
}) {
  const unread = useUnreadWords(kit, block.source.list);
  const charts = avalonSpaceCharts(kit, block, unread);
  return (
    <section className="flex min-w-0 flex-col gap-3" data-avalon-block={block.id}>
      {typeof charts === "string" ? (
        <>
          <BlockHeader block={block} kit={kit} />
          <SpaceNote>{charts}</SpaceNote>
        </>
      ) : (
        charts.map((view) => (
          <SpaceSurface key={view.title} className="min-w-0 px-4 py-3.5 sm:px-5">
            <AvalonChart view={view} />
          </SpaceSurface>
        ))
      )}
    </section>
  );
}
