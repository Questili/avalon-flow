import { kinSpaceCharts } from "@t3tools/client-runtime/kin/kinSpaceChart";
import type { KinSpaceChart } from "@t3tools/contracts";

import { KinChart } from "../KinChart";
import { BlockHeader } from "./BlockHeader";
import type { Kit } from "./kit";
import { SpaceNote, SpaceSurface } from "./surfaces";
import { useUnreadWords } from "./UnreadNote";

export function ChartBlock({ block, kit }: { readonly block: KinSpaceChart; readonly kit: Kit }) {
  const unread = useUnreadWords(kit, block.source.list);
  const charts = kinSpaceCharts(kit, block, unread);
  return (
    <section className="flex min-w-0 flex-col gap-3" data-kin-block={block.id}>
      {typeof charts === "string" ? (
        <>
          <BlockHeader block={block} kit={kit} />
          <SpaceNote>{charts}</SpaceNote>
        </>
      ) : (
        charts.map((view) => (
          <SpaceSurface key={view.title} className="min-w-0 px-4 py-3.5 sm:px-5">
            <KinChart view={view} />
          </SpaceSurface>
        ))
      )}
    </section>
  );
}
