import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  KinRecordKey,
  type KinSpaceActions,
  type KinSpaceBlock,
  type KinSpacePage,
} from "@t3tools/contracts";

import { ActionsBlock, actionItems } from "./ActionsBlock";
import { BlockHeader } from "./BlockHeader";
import { ContainerBlock } from "./ContainerBlock";
import { FigureBlock } from "./FigureBlock";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";
import { SpaceClosedDeals, SpaceDeal } from "./SpaceDeal";
import { SpaceDealConcerns, SpaceDealFigures, SpaceDealFilters } from "./SpaceDealFigures";
import { SpaceNote } from "./surfaces";

/** One block, by its kind; a kind this client doesn't draw says to update. */
function SpaceBlock(props: { readonly block: KinSpaceBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  if (block.hidden === true) return null;
  switch (block.type) {
    case "container":
      return <ContainerBlock block={block} kit={kit} Child={SpaceBlock} />;
    case "list":
      return <ListBlock block={block} kit={kit} />;
    case "figure":
      return <FigureBlock block={block} kit={kit} />;
    case "actions":
      return <ActionsBlock block={block} kit={kit} />;
    case "record":
      return <RecordBlock block={block} kit={kit} />;
    case "slot":
      // A page's whole deal; on a page without a record it has nothing to draw.
      if (block.slot === "deal")
        return kit.param === undefined ? null : (
          <SpaceDeal kit={kit} dealKey={KinRecordKey.make(kit.param)} />
        );
      if (block.slot === "closedDeals") return <SpaceClosedDeals block={block} kit={kit} />;
      if (block.slot === "dealFilters") return <SpaceDealFilters block={block} kit={kit} />;
      if (block.slot === "dealFigures") return <SpaceDealFigures block={block} kit={kit} />;
      if (block.slot === "dealConcerns") return <SpaceDealConcerns block={block} kit={kit} />;
      return <NotDrawn block={block} kit={kit} />;
    case "chart":
      return <NotDrawn block={block} kit={kit} />;
  }
}

/** A kind this client doesn't draw yet: it says to update. */
function NotDrawn(props: { readonly block: KinSpaceBlock; readonly kit: Kit }) {
  return (
    <section className="flex flex-col gap-3" data-kin-block={props.block.id}>
      <BlockHeader block={props.block} kit={props.kit} />
      <SpaceNote>{props.kit.m(KIN_SPACE_COPY.notHere)}</SpaceNote>
    </section>
  );
}

/** The page's leading actions, which the page's header carries instead of its body. */
export function leadingActions(page: KinSpacePage | undefined, kit: Omit<Kit, "param">) {
  const first = page?.blocks.find((block) => block.hidden !== true);
  return first?.type === "actions" && actionItems(first, { ...kit, param: undefined }).length > 0
    ? (first as KinSpaceActions)
    : null;
}

/** A page's blocks: one column, or a main and a side column on a wide screen. */
export function SpaceBlocks(props: {
  readonly page: KinSpacePage;
  readonly kit: Kit;
  /** A block drawn elsewhere, such as actions lifted into the header. */
  readonly skip?: string | null;
}) {
  const blocks = props.page.blocks.filter((block) => block.id !== props.skip);
  const main = blocks.filter((block) => block.column !== "side");
  const side = blocks.filter((block) => block.column === "side");
  const draw = (block: KinSpaceBlock) => (
    <SpaceBlock key={block.id} block={block} kit={props.kit} />
  );
  return side.length === 0 ? (
    <>{main.map(draw)}</>
  ) : (
    <div className="flex flex-col gap-6 sm:gap-8 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-col gap-6 sm:gap-8 lg:flex-[3]">{main.map(draw)}</div>
      <div className="flex min-w-0 flex-col gap-6 sm:gap-8 lg:flex-[2]">{side.map(draw)}</div>
    </div>
  );
}
