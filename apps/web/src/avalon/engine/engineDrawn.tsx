import { avalonLaneDrop, avalonTextsDraft } from "@t3tools/client-runtime/avalon/engine/forms";
import { avalonSpaceAmount } from "@t3tools/client-runtime/avalon/avalonSpace";
import type {
  AvalonCellLook,
  AvalonListLook,
  AvalonListView,
  AvalonRowLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonCheckColumn } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import type {
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonSpaceField,
  AvalonSpaceList,
  AvalonSpaceListBlock,
  AvalonSpaceRow,
  AvalonSpaceValue,
  AvalonSpaceView,
} from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react";
import { PaperclipIcon } from "lucide-react";

import { AvalonTaskTick } from "../AvalonTaskRowParts";
import type { Send } from "../space/kit";
import type { Drawn, DrawnKit, RowSlots } from "../space/listParts";
import { Amount, ShareBar, ShareDots } from "../space/values";
import type { EngineHost } from "./engineHost";

export interface EngineTickControl {
  readonly busy: string | null;
  readonly disabled: boolean;
  readonly toggle: (row: AvalonRowLook, column: AvalonEngineColumn, on: boolean) => void;
}
export type EngineKit = ((
  cells: ReadonlyArray<readonly [AvalonCellLook, AvalonEngineCell | undefined]>,
) => DrawnKit) & { readonly tick?: EngineTickControl | undefined };

export function withEngineTick(kit: EngineKit, tick: EngineTickControl): EngineKit {
  return Object.assign(
    (cells: ReadonlyArray<readonly [AvalonCellLook, AvalonEngineCell | undefined]>) => kit(cells),
    { tick },
  );
}

/** The shared shapes take a list of today's; the engine's records are handed to them as this one. */
export const ENGINE_LIST: AvalonSpaceList = "list:engine";
/** The field whose moves the shared board checks per record (`avalonSpaceCanChoose`). */
const LANE_FIELD = "state";

const KIND: Record<AvalonEngineColumn["type"]["_tag"], AvalonSpaceField["kind"]> = {
  number: "number",
  money: "money",
  date: "date",
  choice: "choice",
  text: "text",
  person: "person",
  link: "text",
  file: "text",
  yesno: "text",
};

export function engineField(
  column: AvalonEngineColumn,
  name: string = column.name,
): AvalonSpaceField {
  const { type } = column;
  return {
    name,
    label: column.label,
    kind: type._tag === "person" && type.many ? "text" : KIND[type._tag],
    writes: false,
    ...(type._tag === "choice"
      ? { options: type.of.map((one) => ({ id: one.id, name: one.label })) }
      : {}),
    ...(type._tag === "text" && type.long === true ? { multiline: true as const } : {}),
  };
}

const peopleOf = (cell: AvalonEngineCell | undefined) =>
  cell !== null && typeof cell === "object" && cell._tag === "people" ? cell.who : [];

/** What a shape needs beside a cell's words: a person's face, a choice's shade, a date's day. */
function drawnValue(cell: AvalonCellLook, raw: AvalonEngineCell | undefined): AvalonSpaceValue {
  if (cell.text === null) return null;
  const { type } = cell.column;
  if (type._tag === "person" && !type.many) return peopleOf(raw)[0]?.id ?? null;
  if ((type._tag === "choice" || type._tag === "date") && typeof raw === "string") return raw;
  return cell.text;
}

/** A kit for the shared shapes over the engine's records: words come from the look, ready made. */
export function useEngineKit(host: EngineHost, openId: string | null): EngineKit {
  const m = useMessages();
  const locale = useLocale();
  return (cells) => {
    const words = new Map<string, string>();
    const people = new Map(host.people.map((one) => [one.id, one.name]));
    for (const [cell, raw] of cells) {
      for (const one of peopleOf(raw)) people.set(one.id, one.name);
      if (cell.text !== null) words.set(`${cell.name}\0${drawnValue(cell, raw)}`, cell.text);
      if (cell.text !== null && raw && typeof raw === "object" && raw._tag === "texts")
        words.set(`${cell.name}\0${avalonTextsDraft(raw.texts)}`, cell.text);
    }
    const view: AvalonSpaceView = {
      space: "engine",
      body: { name: "engine", version: 1, pages: [] },
      from: "starter",
      rev: 0,
      history: [],
      can: { add: [] },
      me: host.me,
      ownerLevel: true,
      people: [...people].map(([id, name]) => ({ id, name })),
      lists: [],
      ...(host.zone === undefined ? {} : { zone: host.zone }),
    };
    return {
      target: host.target,
      view,
      m,
      currency: host.currency,
      now: host.now,
      param: undefined,
      openKey: openId,
      mayChange: host.online,
      // The engine reads and writes through its own calls; no shape it uses reaches today's.
      send: {} as Send,
      amount: (amount, currency) => avalonSpaceAmount(amount, currency, locale),
      text: (field, value) => {
        // A row whose day and amount say it all has no name; its id is never shown for one.
        if (value === "" && (field?.name === "title" || field?.kind === "money")) return "";
        if (value === null || value === undefined || value === "") return null;
        if (typeof value === "object")
          return "title" in value
            ? value.title
            : avalonSpaceAmount(value.minor, value.currency, locale);
        const said = words.get(`${field?.name ?? ""}\0${value}`);
        if (said !== undefined) return said;
        if (field?.kind === "person") return people.get(String(value)) ?? null;
        return field?.options?.find((one) => one.id === value)?.name ?? String(value);
      },
      edit: async () => false,
      openLink: (id) => host.open({ id, kind: id.slice(0, id.lastIndexOf(":")) }),
    };
  };
}

const laneOf = (row: AvalonRowLook, by: AvalonEngineColumn): string | null => {
  const raw = row.row.cells[by.name];
  return typeof raw === "string" ? raw : (peopleOf(raw)[0]?.id ?? null);
};

export type EngineShape = AvalonListView | "table";

const tickColumnOf = (look: AvalonListLook, shape: EngineShape) => {
  const column = shape === "rows" ? avalonCheckColumn(look) : null;
  return column?.editable === true ? column : undefined;
};

const isTicked = (row: AvalonRowLook, column: AvalonEngineColumn) => {
  const value = row.row.cells[column.name];
  return value === true || value === "yes";
};

/** A list's look as the shared shapes take it. */
export function engineDrawn(input: {
  readonly look: AvalonListLook;
  readonly shape: EngineShape;
  readonly kit: EngineKit;
  readonly opener: (row: AvalonRowLook) => (() => void) | undefined;
  /** What it is grouped by now: the reader's choice, else the list's own. */
  readonly group: string | undefined;
  readonly unfolded: boolean;
  readonly slots: Pick<RowSlots, "lane"> & {
    readonly control: (row: AvalonRowLook) => React.ReactNode;
    readonly end: (row: AvalonRowLook) => React.ReactNode;
  };
  readonly move: (row: AvalonRowLook, to: string) => Promise<boolean>;
}): Drawn {
  const { look, shape } = input;
  const tickCol = tickColumnOf(look, shape);
  const by =
    look.lanes.length === 0
      ? undefined
      : look.block.columns.find((one) => one.name === input.group);
  const board = shape === "board";
  const calendar = shape === "calendar";
  const grouped = !calendar && by !== undefined && look.lanes.length > 0;
  const byName = !grouped ? undefined : board ? LANE_FIELD : by.name;
  const byId = new Map(look.rows.map((row) => [row.id, row] as const));
  const cellsOf = (row: AvalonRowLook) =>
    shape === "table"
      ? row.cells
      : row.second.filter(
          (cell) =>
            cell.name !== tickCol?.name &&
            !loudCell(row, cell) &&
            !repeats(row, cell) &&
            !(row.lead._tag === "level" && row.lead.text === cell.text),
        );
  // An amount equal to the one the row ends with is said there.
  function repeats(row: AvalonRowLook, cell: AvalonCellLook) {
    const whole = row.cells.find((one) => one.name === cell.name)?.text;
    return cell.role === "amount" && row.trailing !== null && whole === row.trailing.text;
  }
  // The word that stands out is said once, before the line, never again inside it.
  function loudCell(row: AvalonRowLook, cell: AvalonCellLook) {
    return shape !== "table" && loud(row)?.text === cell.text;
  }
  function loud(row: AvalonRowLook) {
    // A red day alone says nothing to someone who can't see the red.
    if (row.late !== null) return { text: row.late, tone: "late" as const };
    const near = row.second.find((one) => one.tone === "near" && one.text !== null);
    return near === undefined ? null : { text: near.text ?? "", tone: "soon" as const };
  }
  const trailing = look.rows.find((row) => row.trailing !== null)?.trailing ?? null;
  const total =
    trailing !== null && (trailing.role === "amount" || trailing.role === "number")
      ? trailing.name
      : undefined;
  const names: string[] = [];
  const add = (name: string) => {
    if (name !== total && name !== by?.name && name !== "title" && !names.includes(name))
      names.push(name);
  };
  if (shape === "table") for (const column of look.columns) add(column.name);
  else for (const row of look.rows) for (const cell of cellsOf(row)) add(cell.name);
  if (trailing !== null) add(trailing.name);
  const stage = look.rows.find((row) => row.lead._tag === "stage");
  const stageColumn = stage && look.block.columns.find((one) => one.name === "stage");
  if (stageColumn !== undefined && shape === "rows") add(stageColumn.name);
  const on = calendar ? look.block.on : undefined;
  const until = look.block.columns.find((one) => one.name === on)?.until;
  const drawnRow = (row: AvalonRowLook): AvalonSpaceRow => {
    const cells = [...cellsOf(row), ...(row.trailing === null ? [] : [row.trailing])];
    const values: Record<string, AvalonSpaceValue> = { title: row.title };
    if (stageColumn !== undefined)
      values[stageColumn.name] = row.row.cells[stageColumn.name] as string;
    for (const cell of cells)
      if (cell.name !== "title") values[cell.name] = drawnValue(cell, row.row.cells[cell.name]);
    // A row that ends with no amount says nothing there, not a dash.
    // One whose amount is in another column ends with that one, in the same place.
    if (total !== undefined && shape === "rows") values[total] ??= row.trailing?.text ?? "";
    if (on !== undefined) {
      const raw = row.row.cells[on];
      values[on] = typeof raw === "string" ? raw : null;
    }
    if (board && by !== undefined) values[LANE_FIELD] = laneOf(row, by);
    return {
      key: row.id,
      rev: row.row.rev,
      values,
      can: {
        edit: row.can.length > 0,
        remove: false,
        ...(board && by !== undefined
          ? {
              states: look.lanes.flatMap((lane) =>
                lane.value !== null && avalonLaneDrop(look, row, lane)._tag !== "no"
                  ? [lane.value]
                  : [],
              ),
            }
          : {}),
      },
    };
  };
  const lanes = look.lanes.filter((lane) => !board || !lane.folded || input.unfolded);
  const groups = grouped
    ? lanes.map((lane) => ({ value: lane.value, rows: lane.rows.map(drawnRow) }))
    : [{ value: null, rows: look.rows.map(drawnRow) }];
  // A late row brings the day it was due even where its list has no such column.
  const brought = look.rows.flatMap((row) =>
    row.second.flatMap(({ column }) =>
      look.block.columns.some((one) => one.name === column.name) ? [] : [column],
    ),
  );
  const fields: AvalonSpaceField[] = [
    { name: "title", label: titleLabel(look), kind: "text", writes: false },
    ...[...look.block.columns, ...new Map(brought.map((one) => [one.name, one])).values()]
      .filter((one) => one.name !== "title")
      .map((one) =>
        // The shared rows take any number for the total and draw a dash where one has none.
        shape === "table" || one.name === total
          ? engineField(one)
          : { ...engineField(one), ...(isSize(one) ? { kind: "text" as const } : {}) },
      ),
    ...(board && by !== undefined ? [{ ...engineField(by, LANE_FIELD), writes: true }] : []),
  ];
  const base = {
    type: "list" as const,
    id: look.id,
    title:
      look.from === null || look.from === look.label ? look.label : `${look.label} · ${look.from}`,
    source: { list: ENGINE_LIST },
    columns: ["title", ...names, ...(total === undefined ? [] : [total])],
    ...(byName === undefined ? {} : { groupBy: byName }),
    ...(total === undefined ? {} : { total }),
  };
  const block = {
    ...base,
    layout: shape,
    ...(on === undefined ? {} : { dateField: on }),
  } as AvalonSpaceListBlock;
  const cells = look.rows.flatMap((row) =>
    [...row.cells, ...cellsOf(row), ...(row.trailing === null ? [] : [row.trailing])].map(
      (cell) => [cell, row.row.cells[cell.name]] as const,
    ),
  );
  const kit = input.kit(cells);
  const lookOf = (row: AvalonSpaceRow) => byId.get(row.key)!;
  return {
    block,
    kit: {
      ...kit,
      edit: (_list, row, values) => {
        const to = values[LANE_FIELD];
        return typeof to === "string" && to !== ""
          ? input.move(lookOf(row), to)
          : Promise.resolve(false);
      },
    },
    list: ENGINE_LIST,
    fields,
    groups,
    sum: () => null,
    totalText: look.total,
    complete: look.next === null,
    opener: (row) => input.opener(lookOf(row)),
    ...(until === undefined
      ? {}
      : {
          until: (row) => {
            const day = lookOf(row).row.cells[until];
            return typeof day === "string" ? day : null;
          },
        }),
    ...(grouped
      ? {
          groupCount: (value: string | null) =>
            look.lanes.find((lane) => lane.value === value)?.count,
          groupSum: (value: string | null) =>
            look.lanes.find((lane) => lane.value === value)?.total ?? null,
          everyBand: look.lanes.filter((lane) => lane.count > 0).length > 1,
        }
      : {}),
    slots: {
      control: (row) => {
        const lookRow = lookOf(row);
        const existing = input.slots.control(lookRow);
        if (existing !== null || tickCol === undefined) return existing;
        const on = isTicked(lookRow, tickCol);
        const tick = input.kit.tick;
        const mayTick = tick !== undefined && !tick.disabled && lookRow.row.can.includes("edit");
        return (
          <span className="[&>*]:mt-0 [&>*]:pt-0">
            <AvalonTaskTick
              state={on ? "done" : "open"}
              tick={mayTick ? (on ? "reopen" : "done") : null}
              title={lookRow.title || lookRow.row.title}
              saving={tick?.busy === lookRow.id}
              onTick={() => tick?.toggle(lookRow, tickCol, !on)}
            />
          </span>
        );
      },
      end: (row) => input.slots.end(lookOf(row)),
      ...(input.slots.lane === undefined ? {} : { lane: input.slots.lane }),
      said: (row) => loud(lookOf(row)),
      quiet: (row) =>
        lookOf(row).tone === "done" || (tickCol !== undefined && isTicked(lookOf(row), tickCol)),
      before: (row) => <Before row={lookOf(row)} calendar={calendar} />,
      under: (row) => <Level row={lookOf(row)} />,
    },
  };
}

const isSize = ({ type }: AvalonEngineColumn) => type._tag === "number" || type._tag === "money";
const titleLabel = (look: AvalonListLook) => look.titleColumn?.label ?? look.label;

/** What a record is read by before its name: its day in a ledger, its time in a day. */
function Before(props: { readonly row: AvalonRowLook; readonly calendar: boolean }) {
  const { lead } = props.row;
  if (lead._tag === "date" || lead._tag === "time")
    return (
      <span className="min-w-18 shrink-0 text-sm tabular-nums text-muted-foreground">
        {lead.text}
      </span>
    );
  if (lead._tag === "file")
    return <PaperclipIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  return null;
}

/** How much of a whole is used: dots for a few, else a bar, always with the words. */
export function Level(props: { readonly row: Pick<AvalonRowLook, "lead"> }) {
  const { lead } = props.row;
  if (lead._tag !== "level") return null;
  const near = lead.tone === "near";
  return (
    <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {lead.dots === null ? (
        <ShareBar share={lead.share} near={near} className="w-24 shrink-0" />
      ) : (
        <ShareDots on={lead.dots.on} of={lead.dots.of} near={near} />
      )}
      <span dir="auto" className="min-w-0 text-xs">
        <Amount quiet text={lead.text} className="text-xs" />
      </span>
    </span>
  );
}
