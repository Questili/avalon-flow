import type { KinSpaceFigure, KinSpaceList } from "@t3tools/contracts";

import { KIN_TASK_FILTER, KIN_TASKS } from "./kinTasksList.ts";

const DAYS_AHEAD = 7;

/** Where a task row sits by whose move it is, as Tasks groups them on compact surfaces. */
export type KinSpaceMove = "needsYou" | "waiting" | "comingUp" | "closed";

export const KIN_SPACE_MOVES: ReadonlyArray<KinSpaceMove> = [
  "needsYou",
  "waiting",
  "comingUp",
  "closed",
];

export const KIN_SPACE_MOVE_TITLE: Record<KinSpaceMove, string> = {
  needsYou: KIN_TASKS.groups.needsYou,
  waiting: KIN_TASKS.groups.waiting,
  comingUp: KIN_TASKS.comingUp,
  closed: KIN_TASK_FILTER.done,
};

export interface KinSpaceMoveRank {
  readonly move: KinSpaceMove;
  readonly late: boolean;
  readonly dueMs: number | null;
}

export interface KinSpaceMoveFacts {
  readonly state: string | null;
  readonly mine: boolean;
  readonly days: number | null;
  readonly dueMs: number | null;
}

/** Priority move classification for a Space task row: overdue/active/soon first, undated later. */
export function kinSpaceMoveRank(facts: KinSpaceMoveFacts): KinSpaceMoveRank {
  const closed = facts.state === "done" || facts.state === "dropped";
  const late = !closed && facts.days !== null && facts.days < 0;
  const working = !closed && facts.state === "doing";
  const move: KinSpaceMove = closed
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
export function kinSpaceMoveOrder(
  a: Pick<KinSpaceMoveRank, "late" | "dueMs">,
  b: Pick<KinSpaceMoveRank, "late" | "dueMs">,
): number {
  if (a.late !== b.late) return a.late ? -1 : 1;
  if (a.dueMs === b.dueMs) return 0;
  if (a.dueMs === null) return 1;
  if (b.dueMs === null) return -1;
  return a.dueMs - b.dueMs;
}

/** Rows by whose move they are, in Tasks' order; inside each, late first, then soonest due. */
export function kinSpaceMoveGroups<R>(
  rows: ReadonlyArray<R>,
  rank: (row: R) => KinSpaceMoveRank,
  /** The block sorts its rows itself: keep the host's order. */
  keepOrder: boolean,
): ReadonlyArray<{ readonly move: KinSpaceMove; readonly rows: ReadonlyArray<R> }> {
  return KIN_SPACE_MOVES.map((move) => {
    const placed = rows.filter((row) => rank(row).move === move);
    return {
      move,
      rows: keepOrder ? placed : [...placed].sort((a, b) => kinSpaceMoveOrder(rank(a), rank(b))),
    };
  });
}

/**
 * Whether summary figures on the same page already lead an ungrouped move-ordered list, so
 * repeating inferred move headings with competing counts would contradict the figures.
 */
export function kinSpaceSummaryLeads(input: {
  readonly byMove: boolean;
  readonly list: KinSpaceList;
  readonly figures: ReadonlyArray<Pick<KinSpaceFigure, "source">> | undefined;
}): boolean {
  return input.byMove && (input.figures?.some((part) => part.source.list === input.list) ?? false);
}
