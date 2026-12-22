import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceCompactFigures,
  avalonSpaceMoneySlotPart,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import {
  avalonSpaceIsCommand,
  avalonSpaceIsRecordSlot,
  avalonSpaceIsNativeSlot,
  AVALON_SPACE_NATIVE_SLOTS,
  AVALON_SPACE_SLOT_PART,
  type AvalonSpaceNativeSlot,
  AvalonRecordKey,
  type AvalonSpaceSlot,
  type AvalonSpaceBlock,
  type AvalonSpacePage,
} from "@t3tools/contracts";

import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonLazy, AvalonLazy } from "../AvalonLazy";
import { useAvalonHostAt } from "../useAvalonHost";
import { ActionsBlock } from "./ActionsBlock";
import { BlockHeader } from "./BlockHeader";
import { ChartBlock } from "./ChartBlock";
import { ContainerBlock } from "./ContainerBlock";
import { FigureBlock } from "./FigureBlock";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";
import { SpaceAddPlace, spaceBlockShows, useSpaceAddsOn } from "./SpaceAdds";
import { SpaceClosedDeals, SpaceDeal } from "./SpaceDeal";
import { SpaceDealConcerns, SpaceDealFigures, SpaceDealFilters } from "./SpaceDealFigures";
import { SpaceNote, SpaceRowSkeletons } from "./surfaces";

export const WorkHome = avalonLazy(() =>
  import("./WorkHome").then(({ WorkHome }) => ({ default: WorkHome })),
);
export const ClientsHome = avalonLazy(() =>
  import("./ClientsHome").then(({ ClientsHome }) => ({ default: ClientsHome })),
);
const SpaceRecordActions = avalonLazy(() =>
  import("./SpaceRecordActions").then(({ SpaceRecordActions }) => ({
    default: SpaceRecordActions,
  })),
);
const SpaceCommand = avalonLazy(() =>
  import("./SpaceCommand").then(({ SpaceCommand }) => ({ default: SpaceCommand })),
);
export const SpaceMoneyHome = avalonLazy(() =>
  import("./SpaceMoneyHome").then(({ SpaceMoneyHome }) => ({ default: SpaceMoneyHome })),
);

function NativeSlot({
  block,
  kit,
  slot,
}: {
  readonly block: AvalonSpaceSlot;
  readonly kit: Kit;
  readonly slot: AvalonSpaceNativeSlot;
}) {
  const connected = avalonHostLink(useAvalonHostAt(kit.target.environmentId)) === "connected";
  // The Space, not each individual list, opens the record in its own pane.
  const listKit = { ...kit, openKey: null };
  const part = avalonSpaceMoneySlotPart(slot) ?? AVALON_SPACE_SLOT_PART[slot];
  return (
    <section
      className="@container flex min-w-0 flex-col gap-2 empty:hidden"
      data-avalon-block={block.id}
    >
      <AvalonLazy fallback={<SpaceRowSkeletons />}>
        {part === "tasks" || part === "projects" || part === "clients" ? (
          <>
            <BlockHeader
              kit={kit}
              block={{ ...block, title: block.title ?? AVALON_SPACE_NATIVE_SLOTS[slot] }}
            />
            {part === "clients" ? (
              <ClientsHome kit={listKit} connected={connected} main inline />
            ) : (
              <WorkHome
                kit={listKit}
                connected={connected}
                main
                inline
                kind={part}
                {...(part === "tasks" && kit.form === "new" && kit.close
                  ? { dialog: "new" as const, onDialog: kit.close }
                  : {})}
              />
            )}
          </>
        ) : (
          <SpaceMoneyHome block={block} kit={kit} parts={part ? [part] : []} />
        )}
      </AvalonLazy>
    </section>
  );
}

/** One block, by its kind; a kind this client doesn't draw says to update. */
function SpaceBlock(props: { readonly block: AvalonSpaceBlock; readonly kit: Kit }) {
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
      return (
        <SpaceAddPlace block={block.id}>
          <ActionsBlock block={block} kit={kit} />
        </SpaceAddPlace>
      );
    case "record":
      return <RecordBlock block={block} kit={kit} />;
    case "slot":
      if (avalonSpaceIsRecordSlot(block.slot))
        return !kit.param ? null : (
          <AvalonLazy fallback={<SpaceRowSkeletons />}>
            <SpaceRecordActions kit={kit} slot={block.slot} />
          </AvalonLazy>
        );
      if (avalonSpaceIsCommand(block.slot))
        return (
          <SpaceAddPlace block={block.id}>
            <AvalonLazy fallback={null}>
              <SpaceCommand block={block} kit={kit} command={block.slot} />
            </AvalonLazy>
          </SpaceAddPlace>
        );
      if (avalonSpaceIsNativeSlot(block.slot))
        return <NativeSlot block={block} kit={kit} slot={block.slot} />;
      // A page's whole deal; on a page without a record it has nothing to draw.
      if (block.slot === "deal")
        return kit.param === undefined ? null : (
          <SpaceDeal kit={kit} dealKey={AvalonRecordKey.make(kit.param)} />
        );
      if (block.slot === "closedDeals") return <SpaceClosedDeals block={block} kit={kit} />;
      if (block.slot === "dealFilters") return <SpaceDealFilters block={block} kit={kit} />;
      if (block.slot === "dealFigures") return <SpaceDealFigures block={block} kit={kit} />;
      if (block.slot === "dealConcerns") return <SpaceDealConcerns block={block} kit={kit} />;
      return <NotDrawn block={block} kit={kit} />;
    case "chart":
      return <ChartBlock block={block} kit={kit} />;
  }
}

/** A kind this client doesn't draw yet: it says to update. */
function NotDrawn(props: { readonly block: AvalonSpaceBlock; readonly kit: Kit }) {
  return (
    <section className="flex flex-col gap-3" data-avalon-block={props.block.id}>
      <BlockHeader block={props.block} kit={props.kit} />
      <SpaceNote>{props.kit.m(AVALON_SPACE_COPY.notHere)}</SpaceNote>
    </section>
  );
}

/** A page's blocks: one column, or a main and a side column on a wide screen. */
export function SpaceBlocks(props: { readonly page: AvalonSpacePage; readonly kit: Kit }) {
  const blocks = props.kit.listTools
    ? avalonSpaceCompactFigures(props.page.blocks)
    : props.page.blocks;
  const lifting = useSpaceAddsOn();
  const main = blocks.filter((block) => block.column !== "side");
  const side = blocks.filter((block) => block.column === "side");
  const draw = (block: AvalonSpaceBlock) => (
    <SpaceBlock key={block.id} block={block} kit={props.kit} />
  );
  // A side column of nothing but adds, carried by the header, leaves the page one column.
  return side.length === 0 || (lifting && !side.some(spaceBlockShows)) ? (
    <>{blocks.map(draw)}</>
  ) : (
    <div className="flex flex-col gap-6 sm:gap-8 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-col gap-6 sm:gap-8 lg:flex-[3]">{main.map(draw)}</div>
      <div className="flex min-w-0 flex-col gap-6 sm:gap-8 lg:flex-[2]">{side.map(draw)}</div>
    </div>
  );
}
