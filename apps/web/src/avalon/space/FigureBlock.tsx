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
import { SpaceSurface } from "./surfaces";
import { Amount, choiceTone, NoValue, ToneDot } from "./values";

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
  const framed = props.framed !== false;
  const title = avalonSpaceBlockTitle(block);
  const controls = useSpaceFocus();
  if (kit.listTools && controls?.focus) return null;
  const canFocus = controls !== null && avalonSpaceFigureCanFocus(kit.view.body, block, kit.param);
  const selected = canFocus && controls.active(block.source);
  const late = block.source.where?.some((w) => w.op === "before" && w.value === "today");
  const Frame = framed ? SpaceSurface : "div";
  const head = (
    <div className="flex min-h-7 items-center gap-2">
      <h2
        className={cn(
          "min-w-0 flex-1 text-xs font-medium wrap-anywhere",
          selected ? "text-primary dark:text-info-foreground" : "text-muted-foreground",
        )}
      >
        {title}
      </h2>
      <ShapeMenu
        block={block}
        kit={kit}
        reveal="figure"
        className={cn("relative z-10 -me-1.5 shrink-0", props.compact && "max-sm:hidden")}
      />
    </div>
  );
  const frame = cn(
    "group/figure relative flex min-w-0 flex-col px-4 py-2",
    framed && "h-full",
    props.compact &&
      "max-sm:min-h-11 max-sm:flex-col-reverse max-sm:justify-end max-sm:p-0 max-sm:[&>div]:min-h-0",
    selected && "bg-primary/5",
  );
  if (!reads(kit, block.source.list))
    return (
      <Frame className={frame} data-avalon-block={block.id} data-avalon-unread>
        {head}
        <p className="mt-1 text-sm text-muted-foreground">{unread}</p>
      </Frame>
    );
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
  return (
    <Frame className={frame} data-avalon-block={block.id} data-avalon-layout="figure">
      {head}
      {canFocus ? (
        <button
          type="button"
          aria-label={title}
          aria-pressed={!!selected}
          className="absolute inset-0 cursor-pointer rounded-sm hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => controls.select(block.source)}
        />
      ) : null}
      <div className="flex min-h-7 flex-col justify-center">
        {/* A money sum with nothing to add and no currency to name: a rule, never a bare 0. */}
        {summed?.kind === "money" && big.every((one) => one.currency === null) ? (
          <NoValue label={kit.m(AVALON_SPACE_COPY.none)} large />
        ) : null}
        {big.map((one) =>
          summed?.kind === "money" && one.currency === null ? null : (
            <Amount
              key={`${one.currency}`}
              text={kit.amount(one.amount, one.currency)}
              large
              className={cn(
                "text-xl leading-tight font-semibold tracking-tight tabular-nums sm:text-2xl",
                props.compact && "max-sm:text-base",
                late && one.amount > 0
                  ? "text-destructive"
                  : selected
                    ? "text-primary dark:text-info-foreground"
                    : "text-foreground",
              )}
            />
          ),
        )}
      </div>
      {summed?.note === undefined ? null : (
        <p className="mt-0.5 text-xs text-muted-foreground">{summed.note}</p>
      )}
      {/* With nothing to break down, a breakdown is only noise. */}
      {groupLines.length === 0 || totalCount === 0 ? null : (
        <div className="mt-3 flex flex-col gap-2.5">
          {whole > 0 ? (
            <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
              {groupLines.map((group) => {
                const share = group.line[0]?.amount ?? 0;
                if (share <= 0) return null;
                const tone = choiceTone(groupField, group.value);
                return (
                  <span
                    key={group.value ?? ""}
                    className={cn(
                      "h-full",
                      tone === null
                        ? "bg-muted-foreground/45"
                        : "bg-(--tone) dark:bg-(--tone-dark)",
                    )}
                    style={
                      {
                        flexGrow: share,
                        ...(tone === null
                          ? {}
                          : { "--tone": tone.light, "--tone-dark": tone.dark }),
                      } as React.CSSProperties
                    }
                  />
                );
              })}
            </div>
          ) : null}
          <dl className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {groupLines.map((group) => {
              const zero = group.hidden || group.line.every((one) => one.amount === 0);
              return (
                <div key={group.value ?? ""} className="flex min-w-0 items-center gap-1.5">
                  <ToneDot tone={choiceTone(groupField, group.value)} />
                  <dt className="min-w-0 truncate text-muted-foreground">
                    {groupName(kit, groupField, group.value)}
                  </dt>
                  <dd className={cn("shrink-0", !zero && "font-semibold text-foreground")}>
                    {group.hidden ? (
                      <NoValue label={kit.m(AVALON_SPACE_COPY.none)} />
                    ) : (
                      <Amount
                        quiet={zero}
                        text={group.line
                          .map((one) => kit.amount(one.amount, one.currency))
                          .join(" + ")}
                      />
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      )}
    </Frame>
  );
}
