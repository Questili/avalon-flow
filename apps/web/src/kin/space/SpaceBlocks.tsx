import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceCompactFigures } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import {
  kinSpaceIsCommand,
  kinSpaceIsRecordSlot,
  kinSpaceIsNativeSlot,
  KIN_SPACE_NATIVE_SLOTS,
  KIN_SPACE_SLOT_PART,
  type KinSpaceNativeSlot,
  KinRecordKey,
  type KinSpaceSlot,
  type KinSpaceBlock,
  type KinSpacePage,
} from "@t3tools/contracts";

import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinLazy, KinLazy } from "../KinLazy";
import { useKinHostAt } from "../useKinHost";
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

export const WorkHome = kinLazy(() =>
  import("./WorkHome").then(({ WorkHome }) => ({ default: WorkHome })),
);
export const ClientsHome = kinLazy(() =>
  import("./ClientsHome").then(({ ClientsHome }) => ({ default: ClientsHome })),
);
const SpaceRecordActions = kinLazy(() =>
  import("./SpaceRecordActions").then(({ SpaceRecordActions }) => ({
    default: SpaceRecordActions,
  })),
);
const SpaceCommand = kinLazy(() =>
  import("./SpaceCommand").then(({ SpaceCommand }) => ({ default: SpaceCommand })),
);
export const SpaceMoneyHome = kinLazy(() =>
  import("./SpaceMoneyHome").then(({ SpaceMoneyHome }) => ({ default: SpaceMoneyHome })),
);

function NativeSlot({
  block,
  kit,
  slot,
}: {
  readonly block: KinSpaceSlot;
  readonly kit: Kit;
  readonly slot: KinSpaceNativeSlot;
}) {
  const connected = kinHostLink(useKinHostAt(kit.target.environmentId)) === "connected";
  // The Space, not each individual list, opens the record in its own pane.
  const listKit = { ...kit, openKey: null };
  const part =
    slot === "bankAlerts" || slot === "bankStatement" ? "bank" : KIN_SPACE_SLOT_PART[slot];
  return (
    <section
      className="@container flex min-w-0 flex-col gap-2 empty:hidden"
      data-kin-block={block.id}
    >
      <KinLazy fallback={<SpaceRowSkeletons />}>
        {part === "tasks" || part === "projects" || part === "clients" ? (
          <>
            <BlockHeader
              kit={kit}
              block={{ ...block, title: block.title ?? KIN_SPACE_NATIVE_SLOTS[slot] }}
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
      </KinLazy>
    </section>
  );
}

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
      return (
        <SpaceAddPlace block={block.id}>
          <ActionsBlock block={block} kit={kit} />
        </SpaceAddPlace>
      );
    case "record":
      return <RecordBlock block={block} kit={kit} />;
    case "slot":
      if (kinSpaceIsRecordSlot(block.slot))
        return !kit.param ? null : (
          <KinLazy fallback={<SpaceRowSkeletons />}>
            <SpaceRecordActions kit={kit} slot={block.slot} />
          </KinLazy>
        );
      if (kinSpaceIsCommand(block.slot))
        return (
          <SpaceAddPlace block={block.id}>
            <KinLazy fallback={null}>
              <SpaceCommand block={block} kit={kit} command={block.slot} />
            </KinLazy>
          </SpaceAddPlace>
        );
      if (kinSpaceIsNativeSlot(block.slot))
        return <NativeSlot block={block} kit={kit} slot={block.slot} />;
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
      return <ChartBlock block={block} kit={kit} />;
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

/** A page's blocks: one column, or a main and a side column on a wide screen. */
export function SpaceBlocks(props: { readonly page: KinSpacePage; readonly kit: Kit }) {
  const blocks = props.kit.listTools
    ? kinSpaceCompactFigures(props.page.blocks)
    : props.page.blocks;
  const lifting = useSpaceAddsOn();
  const main = blocks.filter((block) => block.column !== "side");
  const side = blocks.filter((block) => block.column === "side");
  const draw = (block: KinSpaceBlock) => (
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
