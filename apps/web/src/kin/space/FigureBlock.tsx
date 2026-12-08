import {
  KIN_SPACE_COPY,
  kinSpaceBlockTitle,
  kinSpaceListView,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceAggregate,
  kinSpaceGroups,
  kinSpaceSourceRows,
  kinSpaceValueKey,
  type KinSpaceFigure,
  type KinSpaceRow,
} from "@t3tools/contracts";

import { cn } from "../../lib/utils";
import { ShapeMenu } from "./BlockHeader";
import { groupName, oneCurrency, reads, type Kit } from "./kit";
import { SpaceSurface } from "./surfaces";
import { Amount, choiceTone, NoValue, ToneDot } from "./values";

/**
 * One number over a list: its title and the "Show as" inside the tile, the number, and a scope note
 * when the host gives one. Grouped, each group's share as a bar and a line. In a strip of figures it
 * draws no frame of its own.
 */
export function FigureBlock(props: {
  readonly block: KinSpaceFigure;
  readonly kit: Kit;
  readonly framed?: boolean;
}) {
  const { block, kit } = props;
  const framed = props.framed !== false;
  const title = kinSpaceBlockTitle(block);
  const Frame = framed ? SpaceSurface : "div";
  const head = (
    <div className="flex min-h-7 items-center gap-2">
      <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">{title}</h2>
      <ShapeMenu
        block={block}
        kit={kit}
        className="-me-1.5 shrink-0 pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:group-hover/figure:opacity-100 pointer-fine:group-focus-within/figure:opacity-100 pointer-fine:has-data-popup-open:opacity-100"
      />
    </div>
  );
  const frame = cn("group/figure flex min-w-0 flex-col p-4 sm:px-5", framed && "h-full");
  if (!reads(kit, block.source.list))
    return (
      <Frame className={frame} data-kin-block={block.id} data-kin-unread>
        {head}
        <p className="mt-1 text-sm text-muted-foreground">{kit.m(KIN_SPACE_COPY.notYours)}</p>
      </Frame>
    );
  const { fields, rows } = kinSpaceListView(kit.view, block.source.list);
  const context = { me: kit.view.me, now: kit.now, param: kit.param };
  const kept = kinSpaceSourceRows(block.source, fields, rows, context);
  const summed =
    block.agg.op === "count"
      ? undefined
      : fields.find((field) => field.name === (block.agg as { field: string }).field);
  // An empty group is the block's own currency's zero, never a bare 0.
  const currency = summed === undefined ? null : oneCurrency(summed.name, kept);
  const values = (some: ReadonlyArray<KinSpaceRow>) =>
    kinSpaceAggregate(block.agg, some).map((one) =>
      one.amount === 0 && one.currency === null && currency !== null
        ? { amount: 0, currency }
        : one,
    );
  /** Rows whose summed values this reader can't see: their sum is unknown, not zero. */
  const unseen = (some: ReadonlyArray<KinSpaceRow>) =>
    summed !== undefined &&
    some.length > 0 &&
    some.every((row) => kinSpaceValueKey(row.values[summed.name]) === null);
  const big = values(kept);
  const whole = big.length === 1 ? big[0]!.amount : 0;
  const groupField =
    block.groupBy === undefined ? undefined : fields.find((field) => field.name === block.groupBy);
  const groups =
    block.groupBy === undefined
      ? []
      : kinSpaceGroups(block.source, fields, kept, block.groupBy, context);
  return (
    <Frame className={frame} data-kin-block={block.id} data-kin-layout="figure">
      {head}
      <div className="flex min-h-9 flex-col justify-center sm:min-h-10">
        {/* A money sum with nothing to add and no currency to name: a rule, never a bare 0. */}
        {summed?.kind === "money" && big.every((one) => one.currency === null) ? (
          <NoValue label={kit.m(KIN_SPACE_COPY.none)} large />
        ) : null}
        {big.map((one) =>
          summed?.kind === "money" && one.currency === null ? null : (
            <Amount
              key={`${one.currency}`}
              text={kit.amount(one.amount, one.currency)}
              className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl xl:text-4xl"
            />
          ),
        )}
      </div>
      {summed?.note === undefined ? null : (
        <p className="mt-0.5 text-xs text-muted-foreground">{summed.note}</p>
      )}
      {groups.length === 0 ? null : (
        <div className="mt-4 flex flex-col gap-3">
          {whole > 0 ? (
            <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
              {groups.map((group) => {
                const share = values(group.rows)[0]?.amount ?? 0;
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
          <dl className="flex flex-col gap-1.5 text-sm">
            {groups.map((group) => {
              const line = values(group.rows);
              const hidden = unseen(group.rows);
              const zero = hidden || line.every((one) => one.amount === 0);
              return (
                <div key={group.value ?? ""} className="flex min-w-0 items-center gap-2">
                  <ToneDot tone={choiceTone(groupField, group.value)} />
                  <dt className="min-w-0 flex-1 truncate text-muted-foreground">
                    {groupName(kit, groupField, group.value)}
                  </dt>
                  <dd
                    className={cn(
                      "shrink-0",
                      zero ? "text-muted-foreground" : "font-medium text-foreground",
                    )}
                  >
                    {hidden ? (
                      <NoValue label={kit.m(KIN_SPACE_COPY.none)} />
                    ) : (
                      <Amount
                        text={line.map((one) => kit.amount(one.amount, one.currency)).join(" + ")}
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
