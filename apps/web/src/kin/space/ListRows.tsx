import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import {
  amountColumn,
  fieldOf,
  GroupLabel,
  openRow,
  restColumns,
  rowTotal,
  RowName,
  type Drawn,
} from "./listParts";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SPACE_WELL, SpaceSurface } from "./surfaces";
import { Amount, FieldValue, NoValue } from "./values";

/**
 * Records as lines in one surface. Where the block is wide, every line keeps the same column tracks, so the
 * values stand in columns; where it is narrow (a phone, an open record) a line is the name and its
 * amount, with the rest beneath.
 */
export function ListRows(props: Drawn) {
  const { block, kit, groups } = props;
  const rest = restColumns(props);
  const opens = block.opens !== undefined;
  const hasTotal = amountColumn(props) !== undefined;
  const tracks = [
    "minmax(0,1.6fr)",
    ...rest.map(() => "minmax(0,1fr)"),
    ...(hasTotal ? ["minmax(6.5rem,auto)"] : []),
    ...(opens ? ["1rem"] : []),
  ].join(" ");
  return (
    <SpaceSurface className="@container/rows overflow-hidden">
      {groups.map((group) =>
        group.rows.length === 0 ? null : (
          <div key={group.value ?? ""} className={cn("border-t first:border-t-0", SPACE_HAIRLINE)}>
            {block.groupBy === undefined ? null : (
              <h3
                className={cn(
                  "flex min-h-9 items-center gap-2 border-b px-4 text-xs",
                  SPACE_WELL,
                  SPACE_HAIRLINE,
                )}
              >
                <GroupLabel drawn={props} value={group.value} />
                <span className="tabular-nums text-foreground/70">
                  {props.groupCount?.(group.value) ?? group.rows.length}
                </span>
                <Amount
                  text={props.groupSum?.(group.value) ?? props.sum(group.rows) ?? ""}
                  className="ms-auto font-semibold text-foreground"
                />
              </h3>
            )}
            <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
              {group.rows.map((row) => {
                const open = openRow(props, row);
                const total = rowTotal(props, row);
                const inner = (
                  <span
                    className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @xl/rows:grid @xl/rows:grid-cols-(--tracks) @xl/rows:gap-x-4"
                    style={{ "--tracks": tracks } as React.CSSProperties}
                  >
                    <span className="order-1 min-w-0 flex-1 @xl/rows:order-none">
                      <RowName drawn={props} row={row} />
                    </span>
                    {rest.length === 0 ? null : (
                      <span className="order-3 flex min-w-0 basis-full items-center gap-x-3 text-xs text-muted-foreground @xl/rows:contents @xl/rows:text-sm">
                        {rest.map((name) => (
                          <span key={name} className="flex min-w-0 items-center">
                            <FieldValue
                              kit={kit}
                              field={fieldOf(props, name)}
                              row={row}
                              name={name}
                            />
                          </span>
                        ))}
                      </span>
                    )}
                    {hasTotal ? (
                      <span className="order-2 shrink-0 text-end @xl/rows:order-none">
                        {total === null ? (
                          <NoValue label={kit.m(KIN_SPACE_COPY.none)} />
                        ) : (
                          <Amount text={total} className="text-sm font-semibold text-foreground" />
                        )}
                      </span>
                    ) : null}
                    {opens ? (
                      <ChevronRightIcon
                        aria-hidden
                        className="order-2 size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover/row:text-foreground @xl/rows:order-none rtl:rotate-180"
                      />
                    ) : null}
                  </span>
                );
                const look = "flex min-h-12 w-full items-center px-4 py-2.5 text-start";
                return (
                  <li key={row.key}>
                    {open === undefined ? (
                      <div className={look}>{inner}</div>
                    ) : (
                      <button
                        type="button"
                        data-kin-row={row.key}
                        aria-current={kit.openKey === row.key ? true : undefined}
                        onClick={open}
                        className={cn(look, "group/row focus-visible:rounded-xl", SPACE_ROW_STATES)}
                      >
                        {inner}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}
    </SpaceSurface>
  );
}
