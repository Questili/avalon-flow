import type { AvalonSpaceFigure, AvalonSpaceList } from "@t3tools/contracts";

import { AVALON_TASK_FILTER, AVALON_TASKS } from "./avalonTasksList.ts";

const DAYS_AHEAD = 7;

/** Where a task row sits by whose move it is, as Tasks groups them on compact surfaces. */
export type AvalonSpaceMove = "needsYou" | "waiting" | "comingUp" | "closed";

const AVALON_SPACE_MOVES: ReadonlyArray<AvalonSpaceMove> = [
  "needsYou",
  "waiting",
  "comingUp",
  "closed",
];

export const AVALON_SPACE_MOVE_TITLE: Record<AvalonSpaceMove, string> = {
  needsYou: AVALON_TASKS.groups.needsYou,
  waiting: AVALON_TASKS.groups.waiting,
  comingUp: AVALON_TASKS.comingUp,
  closed: AVALON_TASK_FILTER.done,
};

export interface AvalonSpaceMoveRank {
  readonly move: AvalonSpaceMove;
  readonly late: boolean;
  readonly dueMs: number | null;
}

export interface AvalonSpaceMoveFacts {
  readonly state: string | null;
  readonly mine: boolean;
  readonly days: number | null;
  readonly dueMs: number | null;
}

/** Priority move classification for a Space task row: overdue/active/soon first, undated later. */
export function avalonSpaceMoveRank(facts: AvalonSpaceMoveFacts): AvalonSpaceMoveRank {
  const closed = facts.state === "done" || facts.state === "dropped";
  const late = !closed && facts.days !== null && facts.days < 0;
  const working = !closed && facts.state === "doing";
  const move: AvalonSpaceMove = closed
    ? "closed"
    : facts.mine
      ? facts.state === "waiting" && !late
        ? "waiting"
        : late || working || (facts.days !== null && facts.days <= DAYS_AHEAD)
          ? "needsYou"
          : "comingUp"
      : working || facts.state === "waiting" || late
        ? "waiting"
        : "comingUp";
  return { move, late, dueMs: facts.dueMs };
}

/** Late first, then soonest due, then no date; the host's order otherwise. */
export function avalonSpaceMoveOrder(
  a: Pick<AvalonSpaceMoveRank, "late" | "dueMs">,
  b: Pick<AvalonSpaceMoveRank, "late" | "dueMs">,
): number {
  if (a.late !== b.late) return a.late ? -1 : 1;
  if (a.dueMs === b.dueMs) return 0;
  if (a.dueMs === null) return 1;
  if (b.dueMs === null) return -1;
  return a.dueMs - b.dueMs;
}

/** Rows by whose move they are, in Tasks' order; inside each, late first, then soonest due. */
export function avalonSpaceMoveGroups<R>(
  rows: ReadonlyArray<R>,
  rank: (row: R) => AvalonSpaceMoveRank,
  /** The block sorts its rows itself: keep the host's order. */
  keepOrder: boolean,
): ReadonlyArray<{ readonly move: AvalonSpaceMove; readonly rows: ReadonlyArray<R> }> {
  return AVALON_SPACE_MOVES.map((move) => {
    const placed = rows.filter((row) => rank(row).move === move);
    return {
      move,
      rows: keepOrder ? placed : [...placed].sort((a, b) => avalonSpaceMoveOrder(rank(a), rank(b))),
    };
  });
}

/**
 * Whether summary figures on the same page already lead an ungrouped move-ordered list, so
 * repeating inferred move headings with competing counts would contradict the figures.
 */
export function avalonSpaceSummaryLeads(input: {
  readonly byMove: boolean;
  readonly list: AvalonSpaceList;
  readonly figures: ReadonlyArray<Pick<AvalonSpaceFigure, "source">> | undefined;
}): boolean {
  return input.byMove && (input.figures?.some((part) => part.source.list === input.list) ?? false);
}
