import {
  avalonCurrency,
  parseAvalonMoney,
  type AvalonEngineListBlock,
  type AvalonEngineRow,
  type AvalonEngineViewMode,
  avalonSpaceDayIn,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { avalonWorkDueLabel } from "../avalonWork.ts";
import { avalonCellText, avalonEvenMoney, avalonZoneBeside } from "./cells.ts";
import { avalonBoardLane, type AvalonViewQuery } from "./lists.ts";
import type {
  AvalonLaneLook,
  AvalonListLook,
  AvalonListView,
  AvalonLookContext,
  AvalonRowLook,
} from "./lookTypes.ts";
import { avalonListLook } from "./spaceLook.ts";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface AvalonViewLook {
  /** The list with the board and calendar fields its reader's view uses. */
  readonly block: AvalonEngineListBlock;
  readonly boardBy: string | undefined;
  /** The field its rows are grouped by now. */
  readonly group: string | undefined;
  readonly look: AvalonListLook;
}

/** A list as its reader looks at it: in the view they picked, grouped as they asked. */
export function avalonViewLook(
  list: {
    readonly block: AvalonEngineListBlock;
    readonly query: AvalonViewQuery;
    readonly views: ReadonlyArray<AvalonEngineViewMode>;
    readonly view: AvalonEngineViewMode;
    readonly boardBy: string | undefined;
    readonly calendarOn: string | undefined;
  },
  context: AvalonLookContext,
  options: { readonly about?: AvalonEngineRow | undefined; readonly undated: string },
): AvalonViewLook {
  const { query, view } = list;
  const board = view === "board";
  const boardBy = board ? avalonBoardLane(list.block, query.group, list.boardBy) : list.block.by;
  const on = view === "calendar" ? (list.calendarOn ?? list.block.on) : list.block.on;
  const group = board
    ? boardBy
    : query.group === null
      ? undefined
      : (query.group ?? (view === "calendar" ? undefined : list.block.by));
  const drawn = list.views.filter((one): one is AvalonListView => one !== "table");
  const block: AvalonEngineListBlock = {
    ...list.block,
    views: drawn.length === 0 ? ["rows"] : drawn,
    ...(boardBy === undefined ? {} : { by: boardBy }),
    ...(on === undefined ? {} : { on }),
  };
  const isDay = block.columns.find((one) => one.name === group)?.type._tag === "date";
  const look = avalonListLook(block, context, {
    about: options.about,
    group,
    view: view === "table" ? "rows" : view,
    day: view === "calendar" ? on : isDay && view !== "table" ? group : undefined,
  });
  const lanes =
    group !== undefined && isDay
      ? dayLanes(look, group, context, options.undated)
      : query.group === null && !board
        ? []
        : look.lanes;
  return { block, boardBy, group, look: lanes === look.lanes ? look : { ...look, lanes } };
}

/**
 * Rows under each day they cover. A stay stands under its first day, under every later day that has
 * a heading, and under today; one that began before today stands under today instead of its first.
 */
export function avalonStayDays<Row>(
  rows: ReadonlyArray<Row>,
  firstOf: (row: Row) => string,
  lastOf: (row: Row) => string,
  today: string,
): Map<string, Array<Row>> {
  const days = new Map<string, Array<Row>>();
  for (const row of rows) {
    const first = firstOf(row);
    days.set(first !== "" && first < today && lastOf(row) >= today ? today : first, []);
  }
  for (const [day, held] of days)
    for (const row of rows) {
      const first = firstOf(row);
      if (
        day === ""
          ? first === ""
          : first !== "" && first <= day && (first === day || lastOf(row) >= day)
      )
        held.push(row);
    }
  return days;
}

/** Days in order and named as days, with the records that have none last. */
function dayLanes(
  { block, rows }: AvalonListLook,
  field: string,
  context: AvalonLookContext,
  undated: string,
): ReadonlyArray<AvalonLaneLook> {
  const column = block.columns.find((one) => one.name === field);
  const until = column?.until;
  const isTimed = column?.type._tag === "date" && column.type.time === true;
  const dayIn = (row: AvalonRowLook, name: string) => {
    const cell = row.row.cells[name];
    return typeof cell === "string" ? cell.slice(0, 10) : "";
  };
  const byDay = avalonStayDays(
    rows,
    (row) => dayIn(row, field),
    (row) => (until === undefined ? "" : dayIn(row, until)),
    DateTime.formatIso(
      DateTime.makeUnsafe(avalonSpaceDayIn(context.zone)(context.now) * 86_400_000),
    ).slice(0, 10),
  );
  // The host counts by first day alone, so stays are counted from the rows here.
  const sent = until === undefined ? (block.groups ?? []) : [];
  const lanes =
    sent.length > 0
      ? sent
      : [...byDay.keys()]
          .sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
          .map((value) => ({ value, count: byDay.get(value)?.length ?? 0, total: undefined }));
  const even = avalonEvenMoney(
    context,
    lanes.map((one) => one.total),
  );
  return lanes.map(({ value, count, total }) => ({
    value: value === "" ? null : value,
    label:
      value === ""
        ? undated
        : ISO_DAY.test(value)
          ? [
              avalonWorkDueLabel(
                value,
                DateTime.toDate(DateTime.makeUnsafe(context.now)),
                context.zone ?? null,
              ),
              (isTimed && avalonZoneBeside(value, context)) || "",
            ]
              .filter((part) => part !== "")
              .join(", ")
          : value,
    count,
    total: total === undefined ? null : avalonCellText({ _tag: "money" }, total, even),
    rows: byDay.get(value) ?? [],
    folded: false,
  }));
}

/** What was typed as one end of a range: minor units when it is money, undefined when it is no number. */
export function avalonRangeRead(text: string, currency: string | null): number | undefined {
  const typed = text.trim();
  if (typed === "") return undefined;
  if (currency !== null) {
    const parsed = parseAvalonMoney(typed, currency);
    if (!("error" in parsed)) return parsed.money.minor;
  }
  const digits = typed.replace(/[\s,]/g, "");
  const plain = Number(digits);
  if (digits === "" || !Number.isFinite(plain)) return undefined;
  return currency === null ? plain : Math.round(plain * 10 ** avalonCurrency(currency).decimals);
}

/** Something was typed that is no number: leaving that end out would show more than was asked for. */
export const avalonRangeUnread = (text: string, currency: string | null): boolean =>
  text.trim() !== "" && avalonRangeRead(text, currency) === undefined;

/** One end of a range as it is typed. */
export const avalonRangeText = (value: number | undefined, currency: string | null): string =>
  value === undefined
    ? ""
    : String(currency === null ? value : value / 10 ** avalonCurrency(currency).decimals);
