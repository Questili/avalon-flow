import {
  avalonLocalFigure,
  formatAvalonMoney,
  parseAvalonMoney,
} from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineListBlock, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineViewMode } from "@t3tools/contracts/avalonEngineViews";
import { avalonSpaceDayIn } from "@t3tools/contracts/avalonSpace";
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
    group: group ?? null,
    view: view === "table" ? "rows" : view,
    day: view === "calendar" ? on : isDay && view !== "table" ? group : undefined,
    undated: options.undated,
  });
  return { block, boardBy, group, look };
}

/**
 * Rows under each day they cover. A stay stands under its first day, under every later day that has
 * a heading, and under today; one that began before today stands under today instead of its first.
 */
function avalonStayDays<Row>(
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

/** Days in order and named as days, sorted by time within each day, with undated records last. */
export function avalonDayLanes(
  { block, rows }: Pick<AvalonListLook, "block" | "rows">,
  field: string,
  context: AvalonLookContext,
  undated: string,
  useServerGroups = false,
): ReadonlyArray<AvalonLaneLook> {
  const column = block.columns.find((one) => one.name === field);
  const until = column?.until;
  const isTimed = column?.type._tag === "date" && column.type.time === true;
  const dayIn = (row: AvalonRowLook, name: string) => {
    const cell = row.row.cells[name];
    return typeof cell === "string" ? cell.slice(0, 10) : "";
  };
  const byDay =
    until === undefined
      ? Map.groupBy(rows, (row) => dayIn(row, field))
      : avalonStayDays(
          rows,
          (row) => dayIn(row, field),
          (row) => dayIn(row, until),
          DateTime.formatIso(
            DateTime.makeUnsafe(avalonSpaceDayIn(context.zone)(context.now) * 86_400_000),
          ).slice(0, 10),
        );
  for (const [day, held] of byDay)
    if (day !== "" && held.length > 1)
      held.sort((a, b) =>
        String(a.row.cells[field] ?? "").localeCompare(String(b.row.cells[field] ?? "")),
      );
  // Only trust server counts when the host grouped by this same date field (never stays or stages).
  const sent =
    until === undefined &&
    useServerGroups &&
    (block.groups ?? []).every((one) => one.value === "" || ISO_DAY.test(one.value))
      ? (block.groups ?? [])
      : [];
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
export function avalonRangeRead(text: string, currency: string | null, locale?: string) {
  const typed = text.trim();
  if (typed === "") return undefined;
  if (currency !== null) {
    const parsed = parseAvalonMoney(typed, currency, { locale });
    return "money" in parsed && parsed.money.currency === currency ? parsed.money.minor : undefined;
  }
  const digits = typed.replace(/[\s,]/g, "");
  const plain = Number(digits);
  return digits === "" || !Number.isFinite(plain) ? undefined : plain;
}

/** Something was typed that is no number: leaving that end out would show more than was asked for. */
export const avalonRangeUnread = (text: string, value: number | undefined): boolean =>
  text.trim() !== "" && value === undefined;

/** One end of a range as it is typed. */
export const avalonRangeText = (value: number | undefined, unit: string | null, locale?: string) =>
  value === undefined || unit === null
    ? String(value ?? "")
    : avalonLocalFigure(formatAvalonMoney(value, unit, { bare: true }), locale);
