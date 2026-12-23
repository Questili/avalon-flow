import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonStayDays } from "@t3tools/client-runtime/avalon/engine/viewLook";
import { avalonSpaceCalendarField } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_TASK_FILTER } from "@t3tools/client-runtime/avalon/avalonTasksList";
import { avalonWorkDueLabel } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  avalonSpaceDayIn,
  type AvalonSpaceField,
  type AvalonSpaceListBlock,
  type AvalonSpaceRow,
} from "@t3tools/contracts";

import { ListRows } from "./ListRows";
import { ListTaskRows, taskShape } from "./ListTaskRows";
import type { Drawn } from "./listParts";
import { SpaceNote } from "./surfaces";

const DAY = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** The group of open records whose day has passed; never a day's own key. */
const LATE = "late";

/** A value's calendar day in `zone`: a bare day is that day anywhere, a moment the zone's. */
const dayOf = (raw: unknown, dayIn: (ms: number) => number): number | null => {
  if (typeof raw !== "string" || raw === "") return null;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return DATE_ONLY.test(raw) ? Math.floor(at / DAY) : dayIn(at);
};
const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/**
 * Records as an agenda on one date: Late first (open ones whose day has passed, where the list's
 * records have a state that closes), then each day in order, then those with no date. Days are the
 * company's (`view.zone`). Each day's records are drawn as the list's own rows draw them.
 */
function calendarGroups(
  rows: ReadonlyArray<AvalonSpaceRow>,
  field: AvalonSpaceField,
  context: {
    readonly now: number;
    readonly zone: string | undefined;
    /** Whether a record is still open, for a list whose records close; null when none do. */
    readonly open: ((row: AvalonSpaceRow) => boolean) | null;
  },
): Drawn["groups"] {
  const dayIn = avalonSpaceDayIn(context.zone);
  const today = dayIn(context.now);
  const late: Array<{ day: number; row: AvalonSpaceRow }> = [];
  const days = new Map<number, Array<AvalonSpaceRow>>();
  const none: Array<AvalonSpaceRow> = [];
  for (const row of rows) {
    const day = dayOf(row.values[field.name], dayIn);
    if (day === null) none.push(row);
    else if (day < today && context.open?.(row) === true) late.push({ day, row });
    else {
      const held = days.get(day);
      if (held) held.push(row);
      else days.set(day, [row]);
    }
  }
  // Stable: rows keep the host's order within a day, and among the late, within their day.
  late.sort((a, b) => a.day - b.day);
  return [
    ...(late.length === 0 ? [] : [{ value: LATE, rows: late.map((one) => one.row) }]),
    ...[...days.keys()]
      .sort((a, b) => a - b)
      .map((day) => ({ value: isoDay(day), rows: days.get(day)! })),
    ...(none.length === 0 ? [] : [{ value: null, rows: none }]),
  ];
}

/** Rows whose stays cover days, each under every day it covers that has a heading. */
function stayGroups(
  rows: ReadonlyArray<AvalonSpaceRow>,
  on: string,
  until: NonNullable<Drawn["until"]>,
  today: string,
): Drawn["groups"] {
  const days = avalonStayDays(
    rows,
    (row) => String(row.values[on] ?? ""),
    (row) => until(row) ?? "",
    today,
  );
  return [...days.keys()]
    .sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map((day) => ({ value: day === "" ? null : day, rows: days.get(day)! }));
}

/**
 * A list as an agenda: its records under the day they fall on, each day headed by its name. Counts
 * per day are the loaded rows'; the host's group counts are for the saved grouping, not days.
 */
export function ListCalendar(props: Drawn) {
  const { block, kit, fields } = props;
  const field = avalonSpaceCalendarField(block, fields);
  if (field === undefined) return <SpaceNote>{kit.m(AVALON_SPACE_COPY.notHere)}</SpaceNote>;
  const tasks = taskShape(props);
  const zone = kit.view.zone;
  const rows = props.groups.flatMap((group) => group.rows);
  const { until } = props;
  const groups =
    until !== undefined
      ? stayGroups(rows, field.name, until, isoDay(avalonSpaceDayIn(zone)(kit.now)))
      : calendarGroups(rows, field, {
          now: kit.now,
          zone,
          open:
            tasks === null
              ? null
              : (row) => {
                  const state = row.values[tasks.state.name];
                  return state !== "done" && state !== "dropped";
                },
        });
  const drawn: Drawn = {
    ...props,
    block: { ...block, groupBy: field.name } as AvalonSpaceListBlock,
    groups,
    everyBand: true,
    groupLabel: (value) => ({
      text:
        value === LATE
          ? AVALON_TASK_FILTER.late
          : value === null
            ? AVALON_LISTS.entry.noDate
            : avalonWorkDueLabel(value, new Date(kit.now), zone ?? null),
      late: value === LATE,
    }),
  };
  return tasks === null ? <ListRows {...drawn} /> : <ListTaskRows {...drawn} shape={tasks} />;
}
