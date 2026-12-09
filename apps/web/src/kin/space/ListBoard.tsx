import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceValueKey, type KinSpaceRow } from "@t3tools/contracts";
import { useId, useState } from "react";

import { cn } from "../../lib/utils";
import { groupName } from "./kit";
import {
  fieldOf,
  GroupLabel,
  openRow,
  restColumns,
  rowTotal,
  RowName,
  type Drawn,
} from "./listParts";
import { SPACE_HAIRLINE, SPACE_RAISED, SPACE_WELL } from "./surfaces";
import { Amount, FieldValue } from "./values";

const DRAG_TYPE = "application/x-kin-space-row";

/**
 * Lanes are the group's values and share the width; on a phone one lane fills the screen and the
 * next peeks in. A card moves by drag, or Shift and an arrow, where the reader may move it.
 */
export function ListBoard(props: Drawn) {
  const { block, kit, groups, list } = props;
  const hint = useId();
  const group = block.groupBy!;
  const groupField = fieldOf(props, group);
  const movable = groupField?.writes === true;
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<KinSpaceRow | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const rest = restColumns(props);
  const person = rest.find((name) => fieldOf(props, name)?.kind === "person");
  const lines = rest.filter((name) => name !== person);
  const move = (row: KinSpaceRow, to: string | null) => {
    if (kinSpaceValueKey(row.values[group]) === to) return;
    setMoving(row.key);
    void kit.edit(list, row, { [group]: to ?? "" }).then(() => setMoving(null));
  };
  const zone = (value: string | null) => {
    const id = value ?? "";
    return {
      onDragOver: (event: React.DragEvent) => {
        if (dragging === null) return;
        event.preventDefault();
        if (over !== id) setOver(id);
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        setOver(null);
        if (dragging !== null) move(dragging, value);
        setDragging(null);
      },
      "data-over":
        over === id && kinSpaceValueKey(dragging?.values[group]) !== value ? true : undefined,
    };
  };
  return (
    <div
      className="-mx-3 flex snap-x snap-mandatory scroll-px-3 items-start gap-2.5 overflow-x-auto px-3 max-sm:[scrollbar-width:none] sm:mx-0 sm:grid sm:snap-none sm:auto-cols-[minmax(15rem,1fr)] sm:grid-flow-col sm:px-0 sm:pb-1 sm:[scrollbar-width:thin] max-sm:[&::-webkit-scrollbar]:hidden"
      role="list"
      aria-label={kinSpaceBlockTitle(block)}
    >
      {movable ? (
        <span id={hint} className="sr-only">
          {kit.m(KIN_SPACE_COPY.dragHint)}
        </span>
      ) : null}
      {groups.map((column, at) => {
        const count = props.groupCount?.(column.value) ?? column.rows.length;
        const columnSum = props.groupSum?.(column.value) ?? props.sum(column.rows) ?? "";
        return (
          <section
            key={column.value ?? ""}
            role="listitem"
            aria-label={`${groupName(kit, groupField, column.value)}, ${count}`}
            className={cn(
              "flex min-h-32 w-[84%] max-w-80 shrink-0 snap-start flex-col rounded-xl border border-border/60 p-1.5 transition-[background-color,border-color] duration-150 motion-reduce:transition-none sm:w-auto sm:max-w-none dark:border-foreground/[0.06]",
              SPACE_WELL,
              "data-over:border-primary/50 data-over:bg-primary/[0.07] dark:data-over:border-primary/60 dark:data-over:bg-primary/[0.14]",
            )}
            {...zone(column.value)}
          >
            <h3 className="flex min-h-8 items-center gap-2 px-2 pb-1 text-sm">
              <GroupLabel drawn={props} value={column.value} />
              <span className="text-xs tabular-nums text-foreground/70">{count}</span>
              <Amount
                text={columnSum}
                quiet={count === 0}
                className={cn("ms-auto text-xs", count > 0 && "font-semibold text-foreground")}
              />
            </h3>
            <ul className="flex flex-1 flex-col gap-1.5">
              {/* An empty lane is a quiet slot: its header already says 0, and a word in every
                empty lane reads like a template. */}
              {column.rows.length === 0 ? (
                <li
                  aria-hidden
                  className="min-h-20 flex-1 rounded-lg border border-dashed border-foreground/12"
                />
              ) : null}
              {column.rows.map((row) => {
                const canMove = movable && row.can.edit && moving === null;
                const open = openRow(props, row);
                const total = rowTotal(props, row);
                const personValue =
                  person === undefined ? null : (
                    <FieldValue
                      kit={kit}
                      field={fieldOf(props, person)}
                      row={row}
                      name={person}
                      className="text-xs text-muted-foreground"
                    />
                  );
                return (
                  <li key={row.key}>
                    <div
                      className={cn(
                        "rounded-lg transition-[border-color,box-shadow,opacity] duration-150 motion-reduce:transition-none",
                        SPACE_RAISED,
                        "pointer-fine:hover:border-foreground/25 pointer-fine:hover:shadow-sm",
                        "aria-busy:opacity-60 data-dragging:opacity-40",
                        "data-selected:border-primary/45 data-selected:ring-1 data-selected:ring-primary/45 data-selected:ring-inset",
                        canMove && "cursor-grab active:cursor-grabbing",
                      )}
                      aria-busy={moving === row.key || undefined}
                      data-selected={kit.openKey === row.key || undefined}
                      data-dragging={dragging?.key === row.key || undefined}
                      draggable={canMove}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(DRAG_TYPE, row.key);
                        event.dataTransfer.effectAllowed = "move";
                        setDragging(row);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    >
                      <button
                        type="button"
                        data-kin-row={row.key}
                        aria-describedby={canMove ? hint : undefined}
                        aria-keyshortcuts={canMove ? "Shift+ArrowLeft Shift+ArrowRight" : undefined}
                        onClick={open}
                        onKeyDown={(event) => {
                          if (!event.shiftKey || !canMove) return;
                          const step =
                            event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
                          const to = groups[at + step];
                          if (step === 0 || to === undefined) return;
                          event.preventDefault();
                          move(row, to.value);
                        }}
                        className={cn(
                          "flex w-full flex-col gap-0.5 rounded-lg p-3.5 text-start outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset",
                          canMove
                            ? "cursor-grab active:cursor-grabbing"
                            : open === undefined
                              ? "cursor-default"
                              : "cursor-pointer",
                        )}
                      >
                        <RowName
                          drawn={props}
                          row={row}
                          className="line-clamp-2 text-sm leading-snug font-medium text-foreground"
                        />
                        {lines.map((name) => (
                          <span key={name} className="flex min-w-0 text-xs text-muted-foreground">
                            <FieldValue
                              kit={kit}
                              field={fieldOf(props, name)}
                              row={row}
                              name={name}
                            />
                          </span>
                        ))}
                        {personValue === null && total === null ? null : (
                          <span
                            className={cn(
                              "mt-2.5 flex min-w-0 items-center gap-2 border-t pt-2",
                              SPACE_HAIRLINE,
                            )}
                          >
                            <span className="min-w-0 flex-1">{personValue}</span>
                            {total === null ? null : (
                              <Amount
                                text={total}
                                className="shrink-0 text-sm font-semibold text-foreground"
                              />
                            )}
                          </span>
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
