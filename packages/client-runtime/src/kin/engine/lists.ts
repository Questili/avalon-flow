import type {
  KinEngineColumn,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineListBlock,
  KinEngineListInput,
  KinEngineRow,
  KinEngineViewFilter,
  KinEngineViewMode,
  KinEngineViewSort,
} from "@t3tools/contracts";

import type { KinLaneDrop } from "./forms.ts";
import type { KinRowLook } from "./lookTypes.ts";
import { KIN_ENGINE_SEARCH_MAX } from "./search.ts";

/** What a reader has narrowed a list to. The empty one shows the list as its page has it. */
export type KinListQuery = Pick<KinEngineListInput, "search" | "filters" | "sort" | "group">;
export const KIN_LIST_QUERY: KinListQuery = {};

/** Full list query supporting all filter types, explicit ungrouping (null), sort, and search. */
export interface KinViewQuery {
  readonly search?: string | undefined;
  readonly filters?: ReadonlyArray<KinEngineViewFilter> | undefined;
  readonly sort?: KinEngineViewSort | undefined;
  /** Absent uses the list default; null explicitly ungroups; string groups by that column. */
  readonly group?: string | null | undefined;
}
export const KIN_VIEW_QUERY: KinViewQuery = {};

/** The query without what says nothing, so the same view always asks the same thing. */
export function kinListQuery(query: KinListQuery): KinListQuery {
  const search = query.search?.trim().slice(0, KIN_ENGINE_SEARCH_MAX);
  const filters = query.filters?.filter(
    (one) => (one.is?.length ?? 0) > 0 || one.from !== undefined || one.before !== undefined,
  );
  return {
    ...(search ? { search } : {}),
    ...(filters?.length ? { filters } : {}),
    ...(query.sort === undefined ? {} : { sort: query.sort }),
    ...(query.group === undefined ? {} : { group: query.group }),
  };
}

export const kinListNarrowed = (query: KinListQuery) =>
  query.search !== undefined || query.filters !== undefined;

export const kinViewFilterActive = (filter: KinEngineViewFilter): boolean =>
  (filter.is?.length ?? 0) > 0 ||
  (filter.contains !== undefined && filter.contains.trim() !== "") ||
  filter.from !== undefined ||
  filter.before !== undefined ||
  filter.min !== undefined ||
  filter.max !== undefined ||
  filter.currency !== undefined ||
  filter.blank !== undefined;

/** Normalizes a full view query by stripping empty search text and empty filter entries. */
export function kinViewQuery(query: KinViewQuery): KinViewQuery {
  const search = query.search?.trim().slice(0, KIN_ENGINE_SEARCH_MAX);
  const filters = query.filters
    ?.map((one) => {
      const trimmed = one.contains?.trim();
      const { contains: _c, ...rest } = one;
      return trimmed ? { ...rest, contains: trimmed.slice(0, 120) } : rest;
    })
    .filter(kinViewFilterActive);
  return {
    ...(search ? { search } : {}),
    ...(filters && filters.length > 0 ? { filters } : {}),
    ...(query.sort === undefined ? {} : { sort: query.sort }),
    ...(query.group === undefined ? {} : { group: query.group }),
  };
}

export const kinViewNarrowed = (query: KinViewQuery): boolean => {
  const clean = kinViewQuery(query);
  return clean.search !== undefined || (clean.filters?.length ?? 0) > 0;
};

/**
 * Full view controls: filter by any shown column (choices, people, links, days, amounts, numbers,
 * text, yes/no, blank), sort by any non-link scalar column, group by single choice/person/link/yesno/date.
 */
export function kinViewControls(block: Pick<KinEngineListBlock, "columns">) {
  return {
    filter: block.columns,
    sort: block.columns.filter((one) => {
      const { type } = one;
      if (type._tag === "file" || type._tag === "link") return false;
      if (type._tag === "money" && type.mixed === true) return false;
      if (type._tag === "text" && (type.long === true || type.many === true)) return false;
      if (type._tag === "person" && type.many) return false;
      return true;
    }),
    group: block.columns.filter((one) => {
      const { type } = one;
      if (type._tag === "choice" || type._tag === "yesno" || type._tag === "date") return true;
      if ((type._tag === "person" || type._tag === "link") && !type.many) return true;
      return false;
    }),
  };
}

/** Whether a card can change this field by moving to another lane. */
const kinLaneSettable = (
  block: Pick<KinEngineListBlock, "can">,
  column: KinEngineColumn | undefined,
): boolean => {
  if (column === undefined) return false;
  if (column.name === "stage") return block.can.some((one) => one.to !== undefined);
  if (!column.editable) return false;
  const { type } = column;
  return type._tag === "choice" || ((type._tag === "person" || type._tag === "link") && !type.many);
};

/** The field a board's lanes are: the one its reader grouped by when cards can move along it. */
export const kinBoardLane = (
  block: Pick<KinEngineListBlock, "columns" | "can">,
  group: string | null | undefined,
  usual: string | undefined,
): string | undefined =>
  typeof group === "string" &&
  kinLaneSettable(
    block,
    block.columns.find((one) => one.name === group),
  )
    ? group
    : usual;

/**
 * Computes which view modes (rows, board, calendar, table) a list supports from its block shape
 * when server metadata hasn't arrived yet (or in static previews).
 */
export function kinListCapabilities(
  block: Pick<KinEngineListBlock, "views" | "columns" | "by" | "on" | "can" | "facts">,
): {
  readonly views: ReadonlyArray<KinEngineViewMode>;
  readonly boardBy: string | undefined;
  readonly calendarOn: string | undefined;
} {
  const settable = (column: KinEngineColumn | undefined) => kinLaneSettable(block, column);
  const byCol = block.columns.find((one) => one.name === block.by);
  const stageCol = block.columns.find((one) => one.name === "stage");
  const boardBy = settable(byCol)
    ? byCol!.name
    : settable(stageCol)
      ? stageCol!.name
      : block.columns.find(settable)?.name;
  const isDate = (name: string | undefined) =>
    name !== undefined &&
    block.columns.some((one) => one.name === name && one.type._tag === "date");
  const calendarOn = isDate(block.on)
    ? block.on
    : isDate(block.facts?.due)
      ? block.facts!.due
      : block.columns.find((one) => one.type._tag === "date")?.name;
  const allowed = (mode: KinEngineViewMode) =>
    mode === "rows" ||
    mode === "table" ||
    (mode === "board" && boardBy !== undefined) ||
    (mode === "calendar" && calendarOn !== undefined);
  const all: ReadonlyArray<KinEngineViewMode> = ["rows", "board", "calendar", "table"];
  const declared: ReadonlyArray<KinEngineViewMode> = block.views.filter((mode) => allowed(mode));
  const views = [...new Set([...declared, ...all.filter(allowed)])];
  return { views: views.length === 0 ? ["rows"] : views, boardBy, calendarOn };
}

/** Whether this list is the one its place opens with, for lists that share a place as tabs. */
export const kinTabOpens = (
  lists: ReadonlyArray<KinEngineListBlock>,
  list: KinEngineListBlock,
): boolean => {
  const place = list.insteadOf ?? list.id;
  const beside = lists.filter((one) => (one.insteadOf ?? one.id) === place);
  return (beside.find((one) => one.id === place) ?? beside[0]) === list;
};

const cellKey = (cell: KinEngineRow["cells"][string] | undefined): string | null => {
  if (cell === null || cell === undefined) return null;
  if (typeof cell !== "object") return String(cell);
  if (cell._tag === "people") return cell.who[0]?.id ?? null;
  if (cell._tag === "links") return cell.to[0]?.id ?? null;
  return null;
};

const KIN_PRIVATE_LANE = "private";

/**
 * What dropping a board card on a lane does, for any settable lane column (stage, choice, person,
 * or single link). Handles moves that ask fields/confirm and edits on settable fields.
 */
export function kinBoardDrop(
  block: Pick<KinEngineListBlock, "columns">,
  by: string | undefined,
  row: Pick<KinRowLook, "id" | "row" | "can">,
  laneValue: string | null,
): KinLaneDrop {
  if (by === undefined) return { _tag: "no" };
  if (cellKey(row.row.cells[by]) === laneValue) return { _tag: "no" };
  if (by === "stage") {
    if (laneValue === null) return { _tag: "no" };
    const move: KinEngineDoable | undefined = row.can.find(
      (one) => one.to !== undefined && one.to === laneValue,
    );
    if (move === undefined) return { _tag: "no" };
    if (move.confirm || move.asks.length > 0) return { _tag: "ask", doable: move };
    return {
      _tag: "send",
      command: { do: "move", id: row.id, rev: row.row.rev, by: move.id } satisfies KinEngineCommand,
    };
  }
  const column = block.columns.find((one) => one.name === by);
  if (column === undefined || !column.editable || !row.can.some((one) => one.id === "edit"))
    return { _tag: "no" };
  const { type } = column;
  if ("many" in type && type.many) return { _tag: "no" };
  // The lane of all records linked to what they can't open: no one record to link to.
  if (type._tag === "link" && laneValue === KIN_PRIVATE_LANE) return { _tag: "no" };
  return {
    _tag: "send",
    command: {
      do: "edit",
      id: row.id,
      rev: row.row.rev,
      with: { [by]: laneValue },
    } satisfies KinEngineCommand,
  };
}

/** A next page under the ones already read. The newest page's counts win; no record shows twice. */
export function kinListMore(
  held: KinEngineListBlock,
  page: KinEngineListBlock,
): KinEngineListBlock {
  const { next: _next, ...rest } = held;
  const fresh = new Map(page.rows.map((row) => [row.id, row]));
  const known = new Set(held.rows.map((row) => row.id));
  return {
    ...rest,
    count: page.count,
    ...(page.total === undefined ? {} : { total: page.total }),
    ...(page.groups === undefined ? {} : { groups: page.groups }),
    rows: [
      ...held.rows.map((row) => fresh.get(row.id) ?? row),
      ...page.rows.filter((row) => !known.has(row.id)),
    ],
    ...(page.next === undefined ? {} : { next: page.next }),
  };
}

/**
 * What is already read of the pages a list now wants. While nothing moved, one more page is read
 * under them; once a record, the list or what is asked changed, they are all read again.
 */
export function kinPagesHeld(
  held: {
    readonly block: KinEngineListBlock;
    readonly pages: number;
    readonly read: string;
  } | null,
  wanted: { readonly read: string; readonly pages: number },
): { readonly block: KinEngineListBlock | null; readonly pages: number } {
  return held !== null && held.read === wanted.read && held.pages < wanted.pages
    ? { block: held.block, pages: held.pages }
    : { block: null, pages: 0 };
}

export interface KinHeldList {
  readonly block: KinEngineListBlock;
  /** New records waiting behind "3 new". */
  readonly fresh: number;
  /** Shown in their old place though they left the list; nothing can be done to them there. */
  readonly gone: ReadonlySet<string>;
  /** Showing the newest would move rows. */
  readonly moved: boolean;
}

/**
 * The newest answer in the order already on screen: values change where they stand, and nothing
 * moves under a finger until the reader asks for it.
 */
export function kinHoldList(
  shown: ReadonlyArray<KinEngineRow>,
  newest: KinEngineListBlock,
): KinHeldList {
  const fresh = new Map(newest.rows.map((row) => [row.id, row]));
  const known = new Set(shown.map((row) => row.id));
  const gone = new Set(shown.filter((row) => !fresh.has(row.id)).map((row) => row.id));
  const added = newest.rows.filter((row) => !known.has(row.id)).length;
  const moved =
    shown.length !== newest.rows.length || shown.some((row, at) => newest.rows[at]?.id !== row.id);
  return {
    block: {
      ...newest,
      rows: shown.map((row) => fresh.get(row.id) ?? { ...row, can: [] }),
    },
    fresh: added,
    gone,
    moved,
  };
}
