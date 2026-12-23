import { kinSpaceClearable } from "@t3tools/client-runtime/kin/kinSpaceFields";
import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceCanChoose, kinSpaceValueKey, type KinSpaceRow } from "@t3tools/contracts";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/utils";
import { KIN_TASK_LEAD_TONE } from "../KinTaskRowParts";
import { groupName } from "./kit";
import {
  fetchSpaceRowsWindow,
  fieldOf,
  GroupLabel,
  restColumns,
  rowTotal,
  RowName,
  type Drawn,
} from "./listParts";
import { SPACE_HAIRLINE, SPACE_RAISED, SPACE_WELL } from "./surfaces";
import { Amount, FieldValue } from "./values";

const DRAG_TYPE = "application/x-kin-space-row";
const BOARD_COLUMN_PAGE = 50;
const NULL_LANE_KEY = "__null__";
const laneKey = (value: string | null) => value ?? NULL_LANE_KEY;

interface ColumnPage {
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly nextCursor: string | null;
  readonly loading: boolean;
}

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
  const [dragging, setDragging] = useState<KinSpaceRow | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [lanes, setLanes] = useState<Record<string, ColumnPage>>({});
  // The cards each lane holds, beside `lanes`, so a refresh can check a delta before drawing it.
  const laneRowsRef = useRef<Record<string, ReadonlyArray<KinSpaceRow>>>({});
  const laneCountsRef = useRef<Record<string, number>>({});
  // What each lane's cards were read at; a page answer older than this, or read under another
  // stamp, is never shown.
  const laneSeqRef = useRef<
    Record<string, { seq: number | undefined; stamp: string | undefined } | undefined>
  >({});
  // Bumped when a lane's page answer can't be shown, so the lanes are read again.
  const [resync, setResync] = useState(0);
  // The latest refresh started: the latest one wins, and a page that crossed it isn't shown.
  const runRef = useRef<{ key: string; run: number; busy: boolean } | null>(null);
  const laterRef = useRef<{ lanes: Set<string>; resync: boolean }>({
    lanes: new Set(),
    resync: false,
  });
  const paging = props.paging === true && typeof kit.send.rows === "function";
  const refreshKey = props.refreshKey ?? "";
  const nonEmptyLaneKeys = groups
    .filter((column) => (props.groupCount?.(column.value) ?? column.rows.length) > 0)
    .map((column) => laneKey(column.value))
    .join("\0");
  const syncKey = `${refreshKey}#${nonEmptyLaneKeys}#${resync}`;

  const showLane = (
    key: string,
    rows: ReadonlyArray<KinSpaceRow>,
    nextCursor: string | null,
    read?: { seq: number | undefined; stamp: string | undefined },
  ) => {
    if (read !== undefined) laneSeqRef.current[key] = read;
    laneCountsRef.current[key] = Math.max(BOARD_COLUMN_PAGE, rows.length);
    laneRowsRef.current[key] = rows;
    setLanes((prev) => ({ ...prev, [key]: { rows, nextCursor, loading: false } }));
  };
  const settleLane = (key: string) =>
    setLanes((prev) => {
      const existing = prev[key];
      return existing === undefined ? prev : { ...prev, [key]: { ...existing, loading: false } };
    });

  const loadMoreLane = async (value: string | null, cursor: string) => {
    if (!paging) return;
    const key = laneKey(value);
    const started = runRef.current;
    if (started?.busy === true) {
      laterRef.current.lanes.add(key);
      return;
    }
    setLanes((prev) => {
      const existing = prev[key];
      return existing === undefined ? prev : { ...prev, [key]: { ...existing, loading: true } };
    });
    const out = await kit.send.rows({
      part: block.id,
      ...(kit.param === undefined ? {} : { param: kit.param }),
      groupValue: value,
      limit: BOARD_COLUMN_PAGE,
      cursor,
    });
    if (!out.ok) {
      settleLane(key);
      return;
    }
    const held = laneSeqRef.current[key];
    const now = runRef.current;
    if (
      now?.run !== started?.run ||
      held === undefined ||
      (held.seq !== undefined && out.value.seq < held.seq) ||
      out.value.stamp !== held.stamp
    ) {
      // Older than the cards held, read under other rules, or crossed by a refresh: read the
      // lane again, this page included, rather than show it.
      laneCountsRef.current[key] = Math.max(
        laneCountsRef.current[key] ?? BOARD_COLUMN_PAGE,
        (Number(cursor.slice(2)) || 0) + BOARD_COLUMN_PAGE,
      );
      settleLane(key);
      if (now?.busy === true) laterRef.current.resync = true;
      else setResync((n) => n + 1);
      return;
    }
    const base = laneRowsRef.current[key] ?? [];
    const seen = new Set(base.map((row) => row.key));
    showLane(
      key,
      [...base, ...out.value.rows.filter((row) => !seen.has(row.key))],
      out.value.nextCursor,
    );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads each non-empty board column's own first page and refreshes loaded cards incrementally via sinceSeq when rows change
  useEffect(() => {
    if (!paging || nonEmptyLaneKeys === "") return;
    const prevRun = runRef.current;
    if (prevRun?.key === syncKey) return;
    const run = (prevRun?.run ?? 0) + 1;
    runRef.current = { key: syncKey, run, busy: true };
    const current = () => runRef.current?.run === run;
    const keys = nonEmptyLaneKeys.split("\0");
    const nextCursors = new Map<string, string | null>();
    const refreshLane = async (key: string) => {
      const next = await fetchSpaceRowsWindow({
        send: kit.send,
        part: block.id,
        param: kit.param,
        groupValue: key === NULL_LANE_KEY ? null : key,
        targetCount: laneCountsRef.current[key] ?? BOARD_COLUMN_PAGE,
        since: laneSeqRef.current[key],
        getBaseRows: () => laneRowsRef.current[key] ?? [],
        isCurrent: current,
      });
      // The helper's own check ran one await ago; a newer run may have started since.
      if (next === null || !current()) return;
      showLane(key, next.rows, next.cursor, { seq: next.seq, stamp: next.stamp });
      nextCursors.set(key, next.cursor);
    };
    const refreshLanes = async () => {
      for (const key of keys) {
        await refreshLane(key);
        if (!current()) return;
      }
      runRef.current = { key: syncKey, run, busy: false };
      const later = laterRef.current;
      laterRef.current = { lanes: new Set(), resync: false };
      if (later.resync) {
        setResync((n) => n + 1);
        return;
      }
      for (const key of later.lanes) {
        const cursor = nextCursors.get(key);
        if (cursor !== undefined && cursor !== null)
          void loadMoreLane(key === NULL_LANE_KEY ? null : key, cursor);
      }
    };
    void refreshLanes();
  }, [paging, block.id, kit.param, kit.send, syncKey, nonEmptyLaneKeys, loadMoreLane, showLane]);

  const rest = restColumns(props);
  const person = rest.find((name) => fieldOf(props, name)?.kind === "person");
  const lines = rest.filter((name) => name !== person);
  const takes = (row: KinSpaceRow, to: string | null) =>
    movable &&
    row.can.edit &&
    (to !== null || kinSpaceClearable(list, group)) &&
    kinSpaceCanChoose(list, group, to, row) &&
    kinSpaceValueKey(row.values[group]) !== to;
  const move = (row: KinSpaceRow, to: string | null) => {
    if (!takes(row, to)) return;
    setMoving(row.key);
    void kit.edit(list, row, { [group]: to ?? "" }).then(() => setMoving(null));
  };
  const zone = (value: string | null) => {
    // While a card is held, only the lanes its own moves allow take it.
    if (dragging === null ? !kinSpaceCanChoose(list, group, value) : !takes(dragging, value))
      return dragging?.can.states === undefined ||
        kinSpaceValueKey(dragging.values[group]) === value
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
        const lane = paging && count > 0 ? lanes[laneKey(column.value)] : undefined;
        const laneRows = count === 0 ? [] : lane !== undefined ? lane.rows : column.rows;
        const laneWaiting = paging && count > 0 && lane === undefined && laneRows.length === 0;
        const laneNext = lane?.nextCursor ?? null;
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
              {/* An empty lane is a quiet slot: its header already says 0; a non-empty lane waiting on its first page draws a loading slot instead of looking empty. */}
              {count === 0 ? (
                <li
                  aria-hidden
                  className="min-h-20 flex-1 rounded-lg border border-dashed border-foreground/12"
                />
              ) : laneWaiting ? (
                <li aria-busy className="flex flex-col gap-1.5 p-1">
                  <Skeleton className="h-14 w-full" />
                </li>
              ) : null}
              {laneRows.map((row) => {
                const canMove =
                  movable &&
                  row.can.edit &&
                  moving === null &&
                  !(group === "state" && row.can.states?.length === 0);
                const open = props.opener(row);
                const total = rowTotal(props, row);
                const said = props.slots?.said?.(row) ?? null;
                const end = props.slots?.end?.(row) ?? null;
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
                        data-kin-row={row.key}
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
                            className={cn("text-xs font-medium", KIN_TASK_LEAD_TONE[said.tone])}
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
                      {end === null ? null : <span className="absolute end-2 top-2.5">{end}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {laneNext === null ? null : (
              <div className="flex justify-center pt-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={lane?.loading === true}
                  aria-busy={lane?.loading === true}
                  onClick={() => void loadMoreLane(column.value, laneNext)}
                >
                  {kit.m(KIN_SPACE_COPY.showMore)}
                </Button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
