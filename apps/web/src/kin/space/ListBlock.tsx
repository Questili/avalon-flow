import { KIN_SPACE_COPY, kinSpaceListView } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceSourceRows,
  type KinSpaceListBlock,
} from "@t3tools/contracts";

import { BlockHeader } from "./BlockHeader";
import { oneCurrency, reads, sumText, type Kit } from "./kit";
import { ListBoard } from "./ListBoard";
import type { Drawn } from "./listParts";
import { ListRows } from "./ListRows";
import { ListTable } from "./ListTable";
import { SpaceNote } from "./surfaces";

/** Records from one list, as rows, a table or a board, under one header. */
export function ListBlock(props: { readonly block: KinSpaceListBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  if (!reads(kit, block.source.list))
    return (
      <section className="flex flex-col gap-3" data-kin-block={block.id} data-kin-unread>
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
  const currency = oneCurrency(block.total, kept);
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
      className="flex min-w-0 flex-col gap-3"
      data-kin-block={block.id}
      data-kin-layout={layout}
    >
      <BlockHeader
        block={block}
        kit={kit}
        count={kept.length}
        total={sumText(kit, block.total, kept)}
      />
      {kept.length === 0 && layout !== "board" ? (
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
