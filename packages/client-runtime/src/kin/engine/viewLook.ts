import {
  kinCurrency,
  parseKinMoney,
  type KinEngineListBlock,
  type KinEngineRow,
  type KinEngineViewMode,
  kinSpaceDayIn,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { kinWorkDueLabel } from "../kinWork.ts";
import { kinCellText, kinEvenMoney } from "./cells.ts";
import { kinBoardLane, type KinViewQuery } from "./lists.ts";
import type {
  KinLaneLook,
  KinListLook,
  KinListView,
  KinLookContext,
  KinRowLook,
} from "./lookTypes.ts";
import { kinListLook } from "./spaceLook.ts";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface KinViewLook {
  /** The list with the board and calendar fields its reader's view uses. */
  readonly block: KinEngineListBlock;
  readonly boardBy: string | undefined;
  /** The field its rows are grouped by now. */
  readonly group: string | undefined;
  readonly look: KinListLook;
}

/** A list as its reader looks at it: in the view they picked, grouped as they asked. */
export function kinViewLook(
  list: {
    readonly block: KinEngineListBlock;
    readonly query: KinViewQuery;
    readonly views: ReadonlyArray<KinEngineViewMode>;
    readonly view: KinEngineViewMode;
    readonly boardBy: string | undefined;
    readonly calendarOn: string | undefined;
  },
  context: KinLookContext,
  options: { readonly about?: KinEngineRow | undefined; readonly undated: string },
): KinViewLook {
  const { query, view } = list;
  const board = view === "board";
  const boardBy = board ? kinBoardLane(list.block, query.group, list.boardBy) : list.block.by;
  const on = view === "calendar" ? (list.calendarOn ?? list.block.on) : list.block.on;
  const group = board
    ? boardBy
    : query.group === null
      ? undefined
      : (query.group ?? (view === "calendar" ? undefined : list.block.by));
  const drawn = list.views.filter((one): one is KinListView => one !== "table");
  const block: KinEngineListBlock = {
    ...list.block,
    views: drawn.length === 0 ? ["rows"] : drawn,
    ...(boardBy === undefined ? {} : { by: boardBy }),
    ...(on === undefined ? {} : { on }),
  };
  const look = kinListLook(block, context, {
    about: options.about,
    group,
    view: view === "table" ? "rows" : view,
  });
  const isDay = block.columns.find((one) => one.name === group)?.type._tag === "date";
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
export function kinStayDays<Row>(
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
  { block, rows }: KinListLook,
  field: string,
  context: KinLookContext,
  undated: string,
): ReadonlyArray<KinLaneLook> {
  const until = block.columns.find((one) => one.name === field)?.until;
  const dayIn = (row: KinRowLook, name: string) => {
    const cell = row.row.cells[name];
    return typeof cell === "string" ? cell.slice(0, 10) : "";
  };
  const byDay = kinStayDays(
    rows,
    (row) => dayIn(row, field),
    (row) => (until === undefined ? "" : dayIn(row, until)),
    DateTime.formatIso(
      DateTime.makeUnsafe(kinSpaceDayIn(context.zone)(context.now) * 86_400_000),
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
  const even = kinEvenMoney(
    context,
    lanes.map((one) => one.total),
  );
  return lanes.map(({ value, count, total }) => ({
    value: value === "" ? null : value,
    label:
      value === ""
        ? undated
        : ISO_DAY.test(value)
          ? kinWorkDueLabel(
              value,
              DateTime.toDate(DateTime.makeUnsafe(context.now)),
              context.zone ?? null,
            )
          : value,
    count,
    total: total === undefined ? null : kinCellText({ _tag: "money" }, total, even),
    rows: byDay.get(value) ?? [],
    folded: false,
  }));
}

/** What was typed as one end of a range: minor units when it is money, undefined when it is no number. */
export function kinRangeRead(text: string, currency: string | null): number | undefined {
  const typed = text.trim();
  if (typed === "") return undefined;
  if (currency !== null) {
    const parsed = parseKinMoney(typed, currency);
    if (!("error" in parsed)) return parsed.money.minor;
  }
  const plain = Number(typed.replace(/[\s,]/g, ""));
  if (!Number.isFinite(plain)) return undefined;
  return currency === null ? plain : Math.round(plain * 10 ** kinCurrency(currency).decimals);
}

/** One end of a range as it is typed. */
export const kinRangeText = (value: number | undefined, currency: string | null): string =>
  value === undefined
    ? ""
    : String(currency === null ? value : value / 10 ** kinCurrency(currency).decimals);
