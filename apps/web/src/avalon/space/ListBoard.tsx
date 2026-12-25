import { avalonSpaceClearable } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import { groupName } from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";
import { avalonSpaceCanChoose, avalonSpaceValueKey, type AvalonSpaceRow } from "@t3tools/contracts";
import { useId, useState } from "react";

import { cn } from "../../lib/utils";
import { avalonRow } from "../avalonRowMotion";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
import { fieldOf, GroupLabel, restColumns, rowTotal, RowName, type Drawn } from "./listParts";
import { SPACE_HAIRLINE, SPACE_RAISED, SPACE_WELL } from "./surfaces";
import { Amount, FieldValue } from "./values";

const DRAG_TYPE = "application/x-avalon-space-row";
/** Opens on the first lane that holds something, when it would start past the edge. */
const startAtFirstCard = (board: HTMLElement | null) => {
  const lane = board?.querySelector("[data-filled]");
  if (!board || !lane) return;
  const shown = board.getBoundingClientRect();
  const at = lane.getBoundingClientRect();
  if (at.right > shown.right)
    board.scrollLeft +=
      at.left - shown.left - Number.parseFloat(getComputedStyle(board).paddingLeft);
};

/**
 * Lanes are the group's values and share the width; on a phone one lane fills the screen and the
 * next peeks in. A card moves by drag, or Shift and an arrow, where the reader may move it.
 */
export function ListBoard(props: Drawn) {
  const { block, kit, groups, list } = props;
  const hint = useId();
  const group = block.groupBy!;
  const groupField = fieldOf(props, group);
  const movable = kit.mayChange !== false && groupField?.writes === true;
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<AvalonSpaceRow | null>(null);
  const [moving, setMoving] = useState<string | null>(null);

  const rest = restColumns(props);
  const person = rest.find((name) => fieldOf(props, name)?.kind === "person");
  const lines = rest.filter((name) => name !== person);
  const takes = (row: AvalonSpaceRow, to: string | null) =>
    movable &&
    row.can.edit &&
    (to !== null || avalonSpaceClearable(list, group)) &&
    avalonSpaceCanChoose(list, group, to, row) &&
    avalonSpaceValueKey(row.values[group]) !== to;
  const move = (row: AvalonSpaceRow, to: string | null) => {
    if (!takes(row, to)) return;
    setMoving(row.key);
    void kit.edit(list, row, { [group]: to ?? "" }).then(() => setMoving(null));
  };
  const zone = (value: string | null) => {
    // While a card is held, only the lanes its own moves allow take it.
    if (dragging === null ? !avalonSpaceCanChoose(list, group, value) : !takes(dragging, value))
      return dragging?.can.states === undefined ||
        avalonSpaceValueKey(dragging.values[group]) === value
        ? {}
        : { "data-shut": true };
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
      "data-over": over === id ? true : undefined,
    };
  };
  return (
    <div
      ref={startAtFirstCard}
      className="-mx-3 flex snap-x snap-mandatory scroll-px-3 items-start gap-2.5 overflow-x-auto px-3 max-sm:[scrollbar-width:none] sm:mx-0 sm:grid sm:snap-none sm:auto-cols-[minmax(15rem,1fr)] sm:grid-flow-col sm:px-0 sm:pb-1 sm:[scrollbar-width:thin] max-sm:[&::-webkit-scrollbar]:hidden"
      role="list"
      aria-label={avalonSpaceBlockTitle(block)}
    >
      {movable ? (
        <span id={hint} className="sr-only">
          {kit.m(AVALON_SPACE_COPY.dragHint)}
        </span>
      ) : null}
      {groups.map((column, at) => {
        const count = props.groupCount?.(column.value) ?? column.rows.length;
        const columnSum = props.groupSum?.(column.value) ?? "";
        return (
          <section
            key={column.value ?? ""}
            role="listitem"
            aria-label={`${groupName(kit, groupField, column.value)}, ${count}`}
            data-filled={count > 0 || undefined}
            className={cn(
              "flex min-h-32 w-[84%] max-w-80 shrink-0 snap-start flex-col rounded-xl border border-border/60 p-1.5 transition-[background-color,border-color] duration-150 motion-reduce:transition-none sm:w-auto sm:max-w-none dark:border-foreground/[0.06]",
              SPACE_WELL,
              "data-over:border-primary/50 data-over:bg-primary/[0.07] dark:data-over:border-primary/60 dark:data-over:bg-primary/[0.14]",
              "data-shut:opacity-50",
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
              {props.slots?.lane?.(column.value)}
            </h3>
            <ul className="flex flex-1 flex-col gap-1.5">
              {/* An empty lane is a quiet slot: its header already says 0. */}
              {count === 0 ? (
                <li
                  aria-hidden
                  className="min-h-20 flex-1 rounded-lg border border-dashed border-foreground/12"
                />
              ) : null}
              {column.rows.map((row) => {
                const canMove =
                  movable &&
                  row.can.edit &&
                  moving === null &&
                  !(group === "state" && row.can.states?.length === 0);
                const open = props.opener(row);
                const total = rowTotal(props, row);
                const said = props.slots?.said?.(row) ?? null;
                const end = props.slots?.end?.(row) ?? null;
                const control = props.slots?.control?.(row) ?? null;
                const personValue =
                  person === undefined ||
                  row.values[person] == null ||
                  row.values[person] === "" ? null : (
                    <FieldValue
                      kit={kit}
                      field={fieldOf(props, person)}
                      row={row}
                      name={person}
                      className="text-xs text-muted-foreground"
                    />
                  );
                return (
                  <li key={row.key} ref={avalonRow}>
                    <div
                      className={cn(
                        "relative rounded-lg transition-[border-color,box-shadow,opacity] duration-150 motion-reduce:transition-none",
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
                        data-avalon-row={row.key}
                        aria-describedby={canMove ? hint : undefined}
                        aria-keyshortcuts={canMove ? "Shift+ArrowLeft Shift+ArrowRight" : undefined}
                        onClick={open}
                        onKeyDown={(event) => {
                          if (!event.shiftKey || !canMove) return;
                          const step =
                            event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
                          if (step === 0) return;
                          // Under a move rule, the nearest lane it may go to that way.
                          const ahead =
                            step < 0 ? groups.slice(0, at).reverse() : groups.slice(at + 1);
                          const to =
                            row.can.states === undefined
                              ? ahead[0]
                              : ahead.find((lane) => takes(row, lane.value));
                          if (to === undefined) return;
                          event.preventDefault();
                          move(row, to.value);
                        }}
                        className={cn(
                          "flex w-full flex-col gap-0.5 rounded-lg p-3.5 text-start outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset",
                          control !== null && "ps-10",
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
                          className={cn(
                            "line-clamp-2 text-sm leading-snug font-medium wrap-anywhere",
                            end !== null && "pe-7",
                            props.slots?.quiet?.(row) === true
                              ? "text-muted-foreground"
                              : "text-foreground",
                          )}
                        />
                        {said === null ? null : (
                          <span
                            className={cn("text-xs font-medium", AVALON_TASK_LEAD_TONE[said.tone])}
                          >
                            {said.text}
                          </span>
                        )}
                        {props.slots?.under?.(row)}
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
                      {control === null ? null : (
                        <span className="absolute start-2 top-3">{control}</span>
                      )}
                      {end === null ? null : <span className="absolute end-2 top-2.5">{end}</span>}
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
