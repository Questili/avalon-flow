import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
  avalonSpaceListView,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonSpaceFigureCanFocus } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import {
  avalonSpaceAggregate,
  avalonSpaceCurrencyOf,
  avalonSpaceGroups,
  avalonSpaceSourceRows,
  avalonSpaceValueKey,
  type AvalonSpaceFigure,
  type AvalonSpaceRow,
} from "@t3tools/contracts";

import { useSpaceFocus } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import { cn } from "../../lib/utils";
import { ShapeMenu } from "./BlockHeader";
import { groupName, reads, summaryOf, type Kit } from "./kit";
import { useUnreadWords } from "./UnreadNote";
import { FigureTile } from "./FigureTile";
import { choiceTone } from "./values";

/**
 * One number over a list: its title and the "Show as" inside the tile, the number, and a scope note
 * when the host gives one. Grouped, each group's share as a bar and a line. In a strip of figures it
 * draws no frame of its own.
 */
export function FigureBlock(props: {
  readonly block: AvalonSpaceFigure;
  readonly kit: Kit;
  readonly framed?: boolean;
  readonly compact?: boolean;
}) {
  const { block, kit } = props;
  const unread = useUnreadWords(kit, block.source.list);
  const title = avalonSpaceBlockTitle(block);
  const controls = useSpaceFocus();
  if (kit.listTools && controls?.focus) return null;
  const canFocus = controls !== null && avalonSpaceFigureCanFocus(kit.view.body, block, kit.param);
  const selected = canFocus && controls.active(block.source);
  const late = block.source.where?.some((w) => w.op === "before" && w.value === "today");
  const shared = {
    id: block.id,
    title,
    none: kit.m(AVALON_SPACE_COPY.none),
    framed: props.framed,
    compact: props.compact,
    selected: !!selected,
    menu: (
      <ShapeMenu
        block={block}
        kit={kit}
        reveal="figure"
        className={cn("relative z-10 -me-1.5 shrink-0", props.compact && "max-sm:hidden")}
      />
    ),
  };
  if (!reads(kit, block.source.list))
    return <FigureTile {...shared} numbers={null} unread={unread} />;
  const { fields, rows } = avalonSpaceListView(kit.view, block.source.list);
  const context = { me: kit.view.me, now: kit.now, param: kit.param, zone: kit.view.zone };
  const serverSummary = summaryOf(kit, block.id);
  const kept =
    serverSummary !== undefined ? [] : avalonSpaceSourceRows(block.source, fields, rows, context);
  const summed =
    block.agg.op === "count"
      ? undefined
      : fields.find((field) => field.name === (block.agg as { field: string }).field);
  // An empty group is the block's own currency's zero, never a bare 0.
  const currency =
    serverSummary !== undefined
      ? (serverSummary.currency ?? null)
      : avalonSpaceCurrencyOf(block.agg, kept);
  const values = (some: ReadonlyArray<AvalonSpaceRow>) =>
    avalonSpaceAggregate(block.agg, some, currency);
  /** Rows whose summed values this reader can't see: their sum is unknown, not zero. */
  const unseen = (some: ReadonlyArray<AvalonSpaceRow>) =>
    summed !== undefined &&
    some.length > 0 &&
    some.every((row) => avalonSpaceValueKey(row.values[summed.name]) === null);
  const totalCount = serverSummary !== undefined ? serverSummary.count : kept.length;
  const big = serverSummary?.sums ?? values(kept);
  const whole = big.length === 1 ? big[0]!.amount : 0;
  const groupField =
    block.groupBy === undefined ? undefined : fields.find((field) => field.name === block.groupBy);
  const groupLines =
    block.groupBy === undefined
      ? []
      : serverSummary?.groups !== undefined
        ? serverSummary.groups.map((group) => ({
            value: group.value,
            line: group.sums ?? [{ amount: group.count, currency: null }],
            hidden: group.unseen === true,
          }))
        : avalonSpaceGroups(block.source, fields, kept, block.groupBy, context).map((group) => ({
            value: group.value,
            line: values(group.rows),
            hidden: unseen(group.rows),
          }));
  const money = summed?.kind === "money";
  return (
    <FigureTile
      {...shared}
      // A money sum with nothing to add and no currency to name: a rule, never a bare 0.
      numbers={
        money && big.every((one) => one.currency === null)
          ? null
          : big
              .filter((one) => !money || one.currency !== null)
              .map((one) => kit.amount(one.amount, one.currency))
      }
      late={late === true && big.some((one) => one.amount > 0)}
      note={summed?.note}
      onSelect={canFocus ? () => controls.select(block.source) : undefined}
      // With nothing to break down, a breakdown is only noise.
      parts={
        totalCount === 0
          ? []
          : groupLines.map((group) => ({
              key: group.value ?? "",
              label: groupName(kit, groupField, group.value),
              tone: choiceTone(groupField, group.value),
              share: whole > 0 ? Math.max(0, group.line[0]?.amount ?? 0) : 0,
              text: group.line.map((one) => kit.amount(one.amount, one.currency)).join(" + "),
              quiet: group.hidden || group.line.every((one) => one.amount === 0),
              hidden: group.hidden,
            }))
      }
    />
  );
}
