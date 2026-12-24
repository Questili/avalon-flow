import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonStayDays } from "@t3tools/client-runtime/avalon/engine/viewLook";
import { avalonSpaceCalendarField } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonWorkDueLabel } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  avalonSpaceDayIn,
  type AvalonSpaceListBlock,
  type AvalonSpaceRow,
} from "@t3tools/contracts";

import { ListRows } from "./ListRows";
import type { Drawn } from "./listParts";
import { SpaceNote } from "./surfaces";

const DAY = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A value's calendar day in `zone`: a bare day is that day anywhere, a moment the zone's. */
const dayOf = (raw: unknown, dayIn: (ms: number) => number): number | null => {
  if (typeof raw !== "string" || raw === "") return null;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return DATE_ONLY.test(raw) ? Math.floor(at / DAY) : dayIn(at);
};
const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/** Records as an agenda on one date: each day in order, in the company's zone, then those with none. */
function calendarGroups(
  rows: ReadonlyArray<AvalonSpaceRow>,
  on: string,
  dayIn: (ms: number) => number,
): Drawn["groups"] {
  const days = new Map<number, Array<AvalonSpaceRow>>();
  const none: Array<AvalonSpaceRow> = [];
  for (const row of rows) {
    const day = dayOf(row.values[on], dayIn);
    if (day === null) none.push(row);
    else {
      const held = days.get(day);
      if (held) held.push(row);
      else days.set(day, [row]);
    }
  }
  // By time within a day; those with none keep the host's order.
  for (const held of days.values())
    held.sort((a, b) => String(a.values[on]).localeCompare(String(b.values[on])));
  return [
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
  const zone = kit.view.zone;
  const rows = props.groups.flatMap((group) => group.rows);
  const { until } = props;
  const groups =
    until !== undefined
      ? stayGroups(rows, field.name, until, isoDay(avalonSpaceDayIn(zone)(kit.now)))
      : calendarGroups(rows, field.name, avalonSpaceDayIn(zone));
  const drawn: Drawn = {
    ...props,
    block: { ...block, groupBy: field.name } as AvalonSpaceListBlock,
    groups,
    everyBand: true,
    groupLabel: (value) =>
      value === null
        ? AVALON_LISTS.entry.noDate
        : [avalonWorkDueLabel(value, new Date(kit.now), zone ?? null), props.dayNote?.(value)]
            .filter((part) => part !== undefined)
            .join(", "),
  };
  return <ListRows {...drawn} />;
}
