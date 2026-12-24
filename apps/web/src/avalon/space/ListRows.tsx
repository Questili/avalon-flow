import { avalonSpaceCell } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonSpaceRow } from "@t3tools/contracts";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { AvalonInitials } from "../AvalonAvatar";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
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
  const { block, kit, groups, slots } = props;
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
                sum={props.groupSum?.(group.value) ?? null}
              />
            ) : null}
            <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
              {group.rows.map((row) => {
                const open = props.opener(row);
                const total = rowTotal(props, row);
                const under = slots?.under?.(row) ?? null;
                const chipValue = chip === undefined ? undefined : row.values[chip];
                const chipField = fieldOf(props, chip);
                const chipText = chipField === undefined ? null : kit.text(chipField, chipValue);
                const loud = slots?.said?.(row) ?? null;
                // What the pill says isn't said again under the name.
                const said = loud !== null && loud.text === chipText ? null : loud;
                const { who, words: all } = metaOf(row);
                const words = all.filter((word) => word !== chipText);
                const inner = (
                  // With large text the values wrap under the name instead of squeezing it out.
                  <span className="flex grow basis-0 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    {slots?.before?.(row)}
                    <span className="flex min-w-0 shrink grow basis-20 flex-col gap-0.5">
                      <RowName
                        drawn={props}
                        row={row}
                        className={cn(
                          "line-clamp-2 min-w-0 text-sm font-medium wrap-anywhere",
                          slots?.quiet?.(row) === true
                            ? "text-muted-foreground"
                            : "text-foreground",
                        )}
                      />
                      {who.length === 0 && words.length === 0 && said === null ? null : (
                        // Who and Late stay whole; trailing details wrap cleanly without a dangling dot.
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {who.map((one) => (
                            <span key={one.id} className="flex min-w-0 shrink-0 items-center gap-1">
                              <span aria-hidden className="shrink-0">
                                <AvalonInitials
                                  seed={`person:${one.id}`}
                                  name={one.name}
                                  size={16}
                                />
                              </span>
                              <span className="max-w-40 truncate text-foreground/80">
                                {one.name}
                              </span>
                            </span>
                          ))}
                          {said === null ? null : (
                            <span
                              className={cn(
                                "shrink-0 font-medium",
                                AVALON_TASK_LEAD_TONE[said.tone],
                              )}
                            >
                              {said.text}
                            </span>
                          )}
                          {words.length === 0 ? null : (
                            <span className="line-clamp-2 min-w-0">{words.join(" · ")}</span>
                          )}
                        </span>
                      )}
                      {under}
                    </span>
                    {chipField === undefined ||
                    typeof chipValue !== "string" ||
                    chipText === null ? null : (
                      <span className="shrink-0 text-xs font-medium text-muted-foreground">
                        <ChoiceValue
                          field={chipField}
                          id={chipValue}
                          name={chipText}
                          tone={
                            loud !== said && loud?.tone === "late"
                              ? "late"
                              : slots?.quiet?.(row) === true
                                ? "done"
                                : undefined
                          }
                        />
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
                  </span>
                );
                const control = slots?.control?.(row) ?? null;
                const end = slots?.end?.(row) ?? null;
                const look = cn(
                  "flex min-h-12 w-full min-w-0 items-center gap-3 px-4 py-2 text-start",
                  control !== null && "ps-1",
                  end !== null && "pe-12",
                );
                return (
                  <li
                    key={row.key}
                    className={
                      control === null && end === null
                        ? undefined
                        : "relative flex items-center gap-1 has-aria-[current=true]:bg-primary/[0.07] dark:has-aria-[current=true]:bg-primary/[0.16]"
                    }
                  >
                    {control === null ? null : <span className="ps-2">{control}</span>}
                    {open === undefined ? (
                      <div className={look}>{inner}</div>
                    ) : (
                      <button
                        type="button"
                        data-avalon-row={row.key}
                        aria-current={kit.openKey === row.key ? true : undefined}
                        onClick={open}
                        className={cn(
                          look,
                          "group/row focus-visible:rounded-xl",
                          SPACE_ROW_STATES,
                          (control !== null || end !== null) &&
                            "aria-[current=true]:bg-transparent dark:aria-[current=true]:bg-transparent",
                        )}
                      >
                        {inner}
                        {slots?.choosing !== true && !slots?.end?.(row) ? (
                          <ChevronRightIcon
                            aria-hidden
                            className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover/row:text-foreground rtl:rotate-180"
                          />
                        ) : null}
                      </button>
                    )}
                    {end === null ? null : <span className="absolute end-3">{end}</span>}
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
