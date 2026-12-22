import { avalonSpaceCell } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonSpaceRow } from "@t3tools/contracts";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { AvalonInitials } from "../AvalonAvatar";
import {
  amountColumn,
  bandsShown,
  fieldOf,
  GroupBand,
  GroupLabel,
  restColumns,
  rowTotal,
  RowName,
  type Drawn,
} from "./listParts";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "./surfaces";
import { Amount, ChoiceValue, NoValue } from "./values";

/**
 * Records as Tasks draws its rows: the name, taking the width it needs, with a quiet line under it
 * (who, then the other values); its own choice and its amount stand on the right. A lone group's
 * heading is left out.
 */
export function ListRows(props: Drawn) {
  const { block, kit, groups } = props;
  const rest = restColumns(props);
  const chip = rest.find((name) => fieldOf(props, name)?.kind === "choice");
  const people = rest.filter((name) => fieldOf(props, name)?.kind === "person");
  const said = rest.filter((name) => name !== chip && !people.includes(name));
  const hasTotal = amountColumn(props) !== undefined;
  const banded = block.groupBy !== undefined && (props.everyBand === true || bandsShown(groups));
  const metaOf = (row: AvalonSpaceRow) => {
    const who = people.flatMap((name) => {
      const value = row.values[name];
      const text = kit.text(fieldOf(props, name), value);
      return typeof value === "string" && text !== null ? [{ id: value, name: text }] : [];
    });
    const words = said
      .map((name) => avalonSpaceCell(name, fieldOf(props, name), row, kit.text))
      .filter((text) => text !== null && text !== "");
    return { who, words };
  };
  return (
    <SpaceSurface className="overflow-hidden">
      {groups.map((group) =>
        group.rows.length === 0 ? null : (
          <div key={group.value ?? ""} className={cn("border-t first:border-t-0", SPACE_HAIRLINE)}>
            {banded ? (
              <GroupBand
                label={<GroupLabel drawn={props} value={group.value} />}
                count={props.groupCount?.(group.value) ?? group.rows.length}
                sum={props.groupSum?.(group.value) ?? props.sum(group.rows) ?? null}
              />
            ) : null}
            <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
              {group.rows.map((row) => {
                const open = props.opener(row);
                const total = rowTotal(props, row);
                const { who, words } = metaOf(row);
                const chipValue = chip === undefined ? undefined : row.values[chip];
                const chipField = fieldOf(props, chip);
                const chipText = chipField === undefined ? null : kit.text(chipField, chipValue);
                const inner = (
                  <span className="flex w-full min-w-0 items-center gap-3">
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <RowName
                        drawn={props}
                        row={row}
                        className="line-clamp-2 min-w-0 text-sm font-medium text-foreground"
                      />
                      {who.length === 0 && words.length === 0 ? null : (
                        // Who never gives way: the rest of the line cuts off before it does.
                        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                          {who.map((one, at) => (
                            <span key={one.id} className="flex min-w-0 shrink-0 items-center gap-1">
                              {at === 0 ? null : <span aria-hidden>· </span>}
                              <span aria-hidden className="shrink-0">
                                <AvalonInitials seed={one.id} name={one.name} size={16} />
                              </span>
                              <span className="max-w-40 truncate text-foreground/80">
                                {one.name}
                              </span>
                            </span>
                          ))}
                          {words.length === 0 ? null : (
                            <span className="min-w-0 truncate">
                              {who.length === 0 ? null : <span aria-hidden>· </span>}
                              {words.join(" · ")}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    {chipField === undefined ||
                    typeof chipValue !== "string" ||
                    chipText === null ? null : (
                      <span className="shrink-0">
                        <ChoiceValue field={chipField} id={chipValue} name={chipText} />
                      </span>
                    )}
                    {hasTotal ? (
                      <span className="shrink-0 text-end">
                        {total === null ? (
                          <NoValue label={kit.m(AVALON_SPACE_COPY.none)} />
                        ) : (
                          <Amount text={total} className="text-sm font-semibold text-foreground" />
                        )}
                      </span>
                    ) : null}
                    {open !== undefined ? (
                      <ChevronRightIcon
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover/row:text-foreground rtl:rotate-180"
                      />
                    ) : null}
                  </span>
                );
                const look = "flex min-h-12 w-full items-center px-4 py-2 text-start";
                return (
                  <li key={row.key}>
                    {open === undefined ? (
                      <div className={look}>{inner}</div>
                    ) : (
                      <button
                        type="button"
                        data-avalon-row={row.key}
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
