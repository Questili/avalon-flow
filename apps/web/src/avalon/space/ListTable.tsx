import { avalonSpaceCell } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";

import type { AvalonSpaceRow } from "@t3tools/contracts/avalonSpace";
import type { ReactNode } from "react";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { avalonRow } from "../avalonRowMotion";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
import {
  amountColumn,
  bandsShown,
  fieldOf,
  GroupLabel,
  nameColumn,
  nameOf,
  restColumns,
  type Drawn,
} from "./listParts";
import { SPACE_FILL, SPACE_HAIRLINE, SPACE_ROW_STATES, SPACE_WELL, SpaceSurface } from "./surfaces";
import { Amount, FieldValue, isNumeric } from "./values";

/** Marks the surface while its table is wider than it, which only the laid-out columns can say. */
const scrollWhenWide = (surface: HTMLDivElement | null) => {
  const table = surface?.querySelector("table");
  if (!surface || !table) return;
  return observeResize([surface, table], () =>
    surface.toggleAttribute("data-wide", table.offsetWidth > surface.clientWidth),
  );
};

/**
 * Records in columns, with group bands and a total line. Where it has little room, as on a phone or
 * beside an open record, each record folds into two lines, its name and amount
 * first, so no money is ever scrolled out of sight.
 */
export function ListTable(
  props: Drawn & {
    /** A row's own controls, in a last column that never opens the row. */
    readonly rowEnd?: ((row: AvalonSpaceRow) => ReactNode) | undefined;
  },
) {
  const { block, kit, groups } = props;
  const amount = amountColumn(props);
  const columns = [
    nameColumn(props),
    ...restColumns(props),
    ...(amount === undefined ? [] : [amount]),
  ];
  const numeric = (name: string) => isNumeric(fieldOf(props, name));
  // Headed by whom they are for, numbered records need a name's room, not a number's.
  const isNamed = groups.some((group) =>
    group.rows.some((row) => (props.slots?.number?.(row) ?? null) !== null),
  );
  const total = props.totalText;
  const firstShown = groups.findIndex((group) => group.rows.length > 0);
  const banded = block.groupBy !== undefined && bandsShown(groups);
  const cellFold = (name: string, index: number) =>
    index === 0
      ? "@max-2xl/table:order-1 @max-2xl/table:flex-1 @max-2xl/table:basis-0"
      : name === amount
        ? "@max-2xl/table:order-1 @max-2xl/table:flex-none"
        : "@max-2xl/table:order-3 @max-2xl/table:max-w-full @max-2xl/table:flex-none @max-2xl/table:text-xs";
  return (
    // Clipped, not hidden, so the column heads can stick to the page as it scrolls. Columns wider
    // than the surface scroll inside it instead, so no amount or menu is cut off.
    <SpaceSurface
      ref={scrollWhenWide}
      className="@container/table overflow-clip data-wide:overflow-x-auto"
    >
      <table className="w-full text-sm @max-2xl/table:block">
        <thead className="text-xs text-muted-foreground @max-2xl/table:sr-only">
          <tr>
            {columns.map((name) => (
              <th
                key={name}
                scope="col"
                className={cn(
                  "sticky top-0 z-10 h-9 px-4 text-start font-medium after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border",
                  // The name takes what the other columns leave; they keep to their values.
                  name === columns[0] ? "w-full" : "whitespace-nowrap",
                  SPACE_FILL,
                  numeric(name) && "text-end",
                )}
              >
                {fieldOf(props, name)?.label ?? name}
              </th>
            ))}
            {props.rowEnd === undefined ? null : (
              <th
                scope="col"
                className={cn(
                  "sticky top-0 z-10 h-9 w-0 px-2 after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border",
                  SPACE_FILL,
                )}
              >
                <span className="sr-only">{kit.m(AVALON_SPACE_COPY.moreActions)}</span>
              </th>
            )}
          </tr>
        </thead>
        {groups.map((group, at) =>
          group.rows.length === 0 ? null : (
            <tbody key={group.value ?? ""} className="@max-2xl/table:block">
              {!banded ? null : (
                <tr
                  className={cn(
                    "@max-2xl/table:flex",
                    at > firstShown && "border-t",
                    SPACE_WELL,
                    SPACE_HAIRLINE,
                  )}
                >
                  <th
                    scope="rowgroup"
                    colSpan={columns.length + (props.rowEnd === undefined ? 0 : 1)}
                    className="h-9 px-4 text-start text-xs font-normal @max-2xl/table:flex @max-2xl/table:flex-1 @max-2xl/table:items-center"
                  >
                    <span className="flex w-full items-center gap-2">
                      <GroupLabel drawn={props} value={group.value} />
                      <span className="tabular-nums text-foreground/70">
                        {props.groupCount?.(group.value) ?? group.rows.length}
                      </span>
                      <Amount
                        text={props.groupSum?.(group.value) ?? ""}
                        className="ms-auto font-semibold text-foreground"
                      />
                    </span>
                  </th>
                </tr>
              )}
              {group.rows.map((row) => {
                const open = props.opener(row);
                const said = props.slots?.said?.(row) ?? null;
                const number = props.slots?.number?.(row) ?? null;
                const control = props.slots?.control?.(row) ?? null;
                const isQuiet = props.slots?.quiet?.(row) === true;
                return (
                  <tr
                    key={row.key}
                    ref={avalonRow}
                    data-avalon-row={row.key}
                    aria-current={kit.openKey === row.key ? true : undefined}
                    className={cn(
                      "group/row border-t",
                      "@max-2xl/table:flex @max-2xl/table:flex-wrap @max-2xl/table:items-center @max-2xl/table:gap-x-3 @max-2xl/table:px-4 @max-2xl/table:py-2.5 @max-2xl/table:before:order-2 @max-2xl/table:before:basis-full @max-2xl/table:before:content-['']",
                      SPACE_HAIRLINE,
                      open !== undefined && cn("cursor-pointer", SPACE_ROW_STATES),
                    )}
                    onClick={open}
                  >
                    {columns.map((name, index) => {
                      const field = fieldOf(props, name);
                      const empty =
                        index > 0 && avalonSpaceCell(name, field, row, kit.text) === null;
                      const value =
                        index === 0 || empty ? null : (
                          <FieldValue
                            kit={kit}
                            field={field}
                            row={row}
                            name={name}
                            className={name === amount ? "font-semibold" : undefined}
                          />
                        );
                      return (
                        <td
                          key={name}
                          className={cn(
                            "h-11 px-4",
                            "@max-2xl/table:h-auto @max-2xl/table:max-w-none @max-2xl/table:min-w-0 @max-2xl/table:p-0",
                            index === 0 ? (isNamed ? "min-w-72" : "min-w-48") : "max-w-72",
                            empty && "@max-2xl/table:hidden",
                            index === 0 ? "text-foreground" : "text-muted-foreground",
                            numeric(name) && "text-end",
                            cellFold(name, index),
                          )}
                        >
                          {index === 0 ? (
                            <span className="flex min-w-0 items-center gap-3">
                              {control === null ? null : (
                                <span
                                  className="-ms-1 shrink-0"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  {control}
                                </span>
                              )}
                              {open === undefined || props.slots?.choosing === true ? (
                                <span className="line-clamp-2 font-medium wrap-anywhere">
                                  {nameOf(props, row)}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className={cn(
                                    "flex min-w-0 items-baseline gap-x-2 text-start font-medium outline-none focus-visible:underline @max-2xl/table:flex-wrap",
                                    isQuiet && "text-muted-foreground",
                                  )}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    open();
                                  }}
                                >
                                  <span className="line-clamp-2 min-w-0 wrap-anywhere">
                                    {nameOf(props, row)}
                                    {number === null ? null : (
                                      <span className="sr-only">, {number}</span>
                                    )}
                                  </span>
                                  {said === null ? null : (
                                    <span
                                      className={cn(
                                        "max-w-2/3 shrink-0 truncate text-xs font-medium @max-2xl/table:max-w-full",
                                        AVALON_TASK_LEAD_TONE[said.tone],
                                      )}
                                    >
                                      {said.text}
                                    </span>
                                  )}
                                </button>
                              )}
                            </span>
                          ) : (
                            <span
                              className={cn(
                                "flex min-w-0 items-center",
                                numeric(name) && "justify-end",
                              )}
                            >
                              {name === amount || !numeric(name) ? null : (
                                <span className="me-1 @2xl/table:hidden">
                                  {field?.label ?? name}
                                </span>
                              )}
                              {value}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    {props.rowEnd === undefined ? null : (
                      <td
                        className={cn(
                          "h-11 w-0 px-2 text-end whitespace-nowrap",
                          "@max-2xl/table:order-1 @max-2xl/table:h-auto @max-2xl/table:w-auto @max-2xl/table:p-0",
                        )}
                        onClick={(event) => event.stopPropagation()}
                      >
                        {props.rowEnd(row)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          ),
        )}
        {total === null ? null : (
          <tfoot className="@max-2xl/table:block">
            <tr
              className={cn(
                "border-t border-border @max-2xl/table:flex @max-2xl/table:items-center @max-2xl/table:px-4",
                SPACE_WELL,
              )}
            >
              <th
                scope="row"
                colSpan={columns.length - 1}
                className="h-11 px-4 text-start font-semibold text-foreground @max-2xl/table:h-auto @max-2xl/table:flex-1 @max-2xl/table:px-0 @max-2xl/table:py-3"
              >
                {kit.m(AVALON_SPACE_COPY.total)}
              </th>
              <td className="h-11 px-4 text-end @max-2xl/table:h-auto @max-2xl/table:p-0">
                <Amount text={total} className="font-semibold text-foreground" />
              </td>
              {props.rowEnd === undefined ? null : <td className="@max-2xl/table:hidden" />}
            </tr>
          </tfoot>
        )}
      </table>
    </SpaceSurface>
  );
}
