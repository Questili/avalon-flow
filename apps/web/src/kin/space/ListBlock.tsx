import { KIN_SPACE_COPY, kinSpaceListView } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceCurrencyOf,
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceSourceRows,
  type KinSpaceBlock,
  type KinSpaceFigure,
  type KinSpaceListBlock,
} from "@t3tools/contracts";

import { BlockHeader } from "./BlockHeader";
import { reads, sumText, type Kit } from "./kit";
import { ListBoard } from "./ListBoard";
import type { Drawn } from "./listParts";
import { ListRows } from "./ListRows";
import { ListTable } from "./ListTable";
import { SpaceNote } from "./surfaces";

const figuresIn = (blocks: ReadonlyArray<KinSpaceBlock>): ReadonlyArray<KinSpaceFigure> =>
  blocks.flatMap((one) =>
    one.hidden === true
      ? []
      : one.type === "figure"
        ? [one]
        : one.type === "container"
          ? figuresIn(one.blocks)
          : [],
  );

/** Whether a figure on this block's page already sums what its total would say. */
function totalShownAbove(kit: Kit, block: KinSpaceListBlock) {
  const holds = (blocks: ReadonlyArray<KinSpaceBlock>): boolean =>
    blocks.some((one) => one.id === block.id || (one.type === "container" && holds(one.blocks)));
  const page = kit.view.body.pages.find((one) => holds(one.blocks));
  const filter = JSON.stringify(block.source.where ?? []);
  return figuresIn(page?.blocks ?? []).some(
    (figure) =>
      figure.agg.op === "sum" &&
      figure.agg.field === block.total &&
      figure.source.list === block.source.list &&
      JSON.stringify(figure.source.where ?? []) === filter,
  );
}

/** Records from one list, as rows, a table or a board, under one header. */
export function ListBlock(props: { readonly block: KinSpaceListBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  if (!reads(kit, block.source.list))
    return (
      <section
        className="group/block flex flex-col gap-3"
        data-kin-block={block.id}
        data-kin-unread
      >
        <BlockHeader block={block} kit={kit} />
        <SpaceNote>{kit.m(KIN_SPACE_COPY.notYours)}</SpaceNote>
      </section>
    );
  const { list, fields, rows, more } = kinSpaceListView(kit.view, block.source.list);
  const context = { me: kit.view.me, now: kit.now, param: kit.param };
  const kept = kinSpaceSourceRows(block.source, fields, rows, context);
  const layout = block.layout;
  const groupBy =
    layout === "board" ? (block.groupBy ?? fields.find(kinSpaceFits.group)?.name) : block.groupBy;
  const groups = kinSpaceGroups(block.source, fields, kept, groupBy, context);
  const currency =
    block.total === undefined ? null : kinSpaceCurrencyOf({ op: "sum", field: block.total }, kept);
  const drawn: Drawn = {
    block: groupBy === block.groupBy ? block : ({ ...block, groupBy } as KinSpaceListBlock),
    kit,
    list,
    fields,
    groups,
    sum: (some) => sumText(kit, block.total, some, currency),
  };
  return (
    <section
      className="group/block flex min-w-0 flex-col gap-3"
      data-kin-block={block.id}
      data-kin-layout={layout}
    >
      <BlockHeader
        block={block}
        kit={kit}
        count={kept.length}
        total={totalShownAbove(kit, block) ? null : sumText(kit, block.total, kept)}
      />
      {kept.length === 0 ? (
        <SpaceNote>{kit.m(KIN_SPACE_COPY.nothing)}</SpaceNote>
      ) : layout === "board" ? (
        <ListBoard {...drawn} />
      ) : layout === "table" ? (
        <ListTable {...drawn} />
      ) : layout === "calendar" ? (
        <SpaceNote>{kit.m(KIN_SPACE_COPY.notHere)}</SpaceNote>
      ) : (
        <ListRows {...drawn} />
      )}
      {more === 0 ? null : (
        <p className="text-xs text-muted-foreground">{kit.m(KIN_SPACE_COPY.more)}</p>
      )}
    </section>
  );
}
