import { avalonCellReach } from "@t3tools/client-runtime/avalon/engine/cells";
import { avalonBoardDrop } from "@t3tools/client-runtime/avalon/engine/lists";
import type {
  AvalonActionsLook,
  AvalonCellLook,
  AvalonListLook,
  AvalonPageLook,
  AvalonRowLook,
  AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonGlance,
  avalonListHolds,
  avalonPageGlance,
  avalonPageTabs,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { avalonStack, type avalonShortList } from "@t3tools/client-runtime/avalon/engine/stack";
import type { AvalonChartSpec } from "@t3tools/contracts/avalonChart";
import { isAvalonCurrency } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineBlockView,
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineSearchHit } from "@t3tools/contracts/avalonEngineSearch";

/**
 * A page as one flat list, so a list of thousands scrolls as smoothly as a list of ten: every
 * record is its own item and only the ones on screen are mounted.
 */
export type EngineItem =
  | { readonly kind: "headline"; readonly id: string }
  | { readonly kind: "block"; readonly id: string; readonly at: number }
  | {
      readonly kind: "head";
      readonly id: string;
      readonly list: AvalonListLook;
      /** The lists it shares its place with, itself among them. */
      readonly tabs: AvalonTabsLook | null;
    }
  /** One of several lists under each other: its name, which opens all of it, over its first rows. */
  | { readonly kind: "section"; readonly id: string; readonly list: AvalonListLook }
  /** The row of tabs above a chart, which has no list of its own to stand over. */
  | {
      readonly kind: "tabs";
      readonly id: string;
      readonly tabs: AvalonTabsLook;
      readonly open: string;
    }
  | {
      readonly kind: "group";
      readonly id: string;
      readonly list: AvalonListLook;
      readonly label: string;
      readonly detail: string;
    }
  | {
      readonly kind: "row";
      readonly id: string;
      readonly list: AvalonListLook;
      readonly row: AvalonRowLook;
      readonly first: boolean;
      readonly last: boolean;
    }
  | { readonly kind: "now"; readonly id: string }
  | { readonly kind: "free"; readonly id: string; readonly until: string }
  | { readonly kind: "board"; readonly id: string; readonly list: AvalonListLook }
  | {
      readonly kind: "empty";
      readonly id: string;
      readonly list: AvalonListLook;
      /** The page is about nothing else, so it says so in the middle; otherwise it is one quiet row. */
      readonly alone: boolean;
      readonly add: AvalonEngineDoable | null;
    }
  /** Ends the list above it, or starts the ones nothing is in yet. */
  | {
      readonly kind: "add";
      readonly id: string;
      readonly doable: AvalonEngineDoable;
      readonly first: boolean;
      readonly last: boolean;
    }
  /** A record the words typed find in another list of the Space. */
  | {
      readonly kind: "found";
      readonly id: string;
      readonly list: AvalonListLook;
      readonly hit: AvalonEngineSearchHit;
      readonly first: boolean;
      readonly last: boolean;
    }
  | {
      readonly kind: "foot";
      readonly id: string;
      readonly list: AvalonListLook;
      /** It shows only its first rows, with more already here. */
      readonly cut: boolean;
    };

type ShortList = ReturnType<typeof avalonShortList>;

const DAY = 10;
/** A gap shorter than this between two entries isn't worth offering. */
const FREE_MINUTES = 15;

const minutesOf = (at: string) => {
  const clock = /T(\d\d):(\d\d)/.exec(at);
  return clock === null ? null : Number(clock[1]) * 60 + Number(clock[2]);
};
const cellText = (row: AvalonEngineRow, name: string | undefined) => {
  const cell = name === undefined ? null : row.cells[name];
  return typeof cell === "string" ? cell : null;
};
const cellNumber = (row: AvalonEngineRow, name: string | undefined) => {
  const cell = name === undefined ? null : row.cells[name];
  return typeof cell === "number" ? cell : null;
};

function rowItems(
  list: AvalonListLook,
  rows: ReadonlyArray<AvalonRowLook>,
  group: string,
): EngineItem[] {
  return rows.map((row, index) => ({
    kind: "row",
    id: `${list.id}/${group}/${row.id}`,
    list,
    row,
    first: index === 0,
    last: index === rows.length - 1,
  }));
}

/** Records under the day lanes already worked out in runtime, with the line for now and free gaps. */
function agendaItems(list: AvalonListLook, words: EngineWords, now: string): EngineItem[] {
  const { on, lasts } = list.block;
  const type = list.block.columns.find((one) => one.name === on)?.type;
  const isTimed = type?._tag === "date" && type.time === true;
  const at = (row: AvalonRowLook) => cellText(row.row, on);
  const today = now.slice(0, DAY);
  const nowMinute = minutesOf(now) ?? 0;
  const items: EngineItem[] = [];
  for (const lane of list.lanes) {
    if (lane.rows.length === 0) continue;
    const day = lane.value;
    if (day === null) {
      items.push({
        kind: "group",
        id: `${list.id}/undated`,
        list,
        label: words.undated,
        detail: String(lane.count),
      });
      items.push(...rowItems(list, lane.rows, "undated"));
      continue;
    }
    items.push({
      kind: "group",
      id: `${list.id}/${day}`,
      list,
      label: [words.day(day), isTimed ? words.zone?.(day) : undefined]
        .filter((part) => part !== undefined)
        .join(", "),
      detail: String(lane.count),
    });
    const marks = new Map<number, EngineItem>();
    let ends: number | null = null;
    let nowPlaced = day !== today;
    lane.rows.forEach((row, index) => {
      const time = at(row);
      const starts = time !== null && time.startsWith(day) ? minutesOf(time) : null;
      if (starts === null) return;
      if (!nowPlaced && starts > nowMinute) {
        nowPlaced = true;
        marks.set(index, { kind: "now", id: `${list.id}/${day}/now` });
      }
      if (ends !== null && starts - ends >= FREE_MINUTES && !marks.has(index))
        marks.set(index, {
          kind: "free",
          id: `${list.id}/${day}/free/${index}`,
          until: time!,
        });
      const minutes = cellNumber(row.row, lasts);
      ends = minutes === null ? null : Math.max(ends ?? 0, starts + minutes);
    });
    lane.rows.forEach((row, index) => {
      const mark = marks.get(index);
      if (mark !== undefined) items.push(mark);
      items.push({
        kind: "row",
        id: `${list.id}/${day}/${row.id}`,
        list,
        row,
        first: index === 0 || mark !== undefined,
        last: index === lane.rows.length - 1 || marks.has(index + 1),
      });
    });
  }
  return items;
}

export interface EngineWords {
  readonly day: (day: string) => string;
  /** The company's zone, named with a day of times for a reader on another clock. */
  readonly zone?: (day: string) => string | undefined;
  readonly undated: string;
}

const sameAct = (a: AvalonEngineDoable, b: AvalonEngineDoable) =>
  a.id === b.id && a.kind === b.kind;

export function enginePageItems(
  look: AvalonPageLook,
  words: EngineWords,
  now: string,
  reader: {
    /** The page stands under a row of tabs, so its lists stand under each other: each one's first rows. */
    readonly stacked?: ((list: AvalonListLook) => ShortList) | undefined;
    /** The tab picked in each place that several lists share. */
    readonly picked?: Readonly<Record<string, string>>;
    /** Lists with no match step aside, and one line says so when none has any. */
    readonly searching?: boolean;
    /** Whether filters or search are on in this list, by its id. */
    readonly narrowed?: (list: string) => boolean;
    /** Whether a list must stay visible even with 0 rows (e.g. loading or failed query). */
    readonly keep?: (list: string) => boolean;
    /** A list of a record's page shown whole where it stands, by id: the others start with their first rows. */
    readonly whole?: string | undefined;
    /** The one list the page is opened on, with nothing else of it. */
    readonly only?: string | undefined;
    /** What the words typed find in the whole Space, and what the ones beyond the open list are headed. */
    readonly found?:
      | {
          readonly hits: ReadonlyArray<AvalonEngineSearchHit>;
          readonly heading: string;
          /** The host hasn't said yet, so nothing says that there is none. */
          readonly waiting: boolean;
        }
      | undefined;
  } = {},
): ReadonlyArray<EngineItem> {
  const { picked = {}, searching = false } = reader;
  const { only, stacked } = reader;
  const holdsOnly = (place: ReturnType<typeof avalonPageTabs>[number]) =>
    place._tag === "tabs" ? place.lists.some((one) => one.id === only) : place.id === only;
  const stack = stacked === undefined ? null : avalonStack(look);
  const every = stack?.blocks ?? avalonPageTabs(look);
  const alike = only === undefined ? [] : (stack === null ? every : look.blocks).filter(holdsOnly);
  const places = alike.length > 0 ? alike : every;
  const glance = avalonPageGlance(look, places);
  const record = alike.length === 0 && look.blocks.some((block) => block._tag === "record");
  const alone =
    !record && places.filter((one) => one._tag === "list" || one._tag === "tabs").length === 1;
  const head: ReadonlyArray<EngineItem> =
    alike.length === 0 && (record || look.head !== null)
      ? [{ kind: "headline", id: "headline" }]
      : [];
  const isEmpty = (list: AvalonListLook) =>
    !avalonListHolds(list) &&
    !searching &&
    reader.narrowed?.(list.id) !== true &&
    reader.keep?.(list.id) !== true;
  const holds = look.blocks.some((one) => one._tag === "list" && avalonListHolds(one));
  const begins: AvalonEngineDoable[] = [];
  const blocks = places.flatMap((place): ReadonlyArray<EngineItem> => {
    const tabs = place._tag === "tabs" ? place : null;
    const chart = searching ? undefined : tabs?.charts.find((one) => one.id === picked[tabs.id]);
    if (tabs !== null && chart !== undefined)
      return [
        { kind: "tabs", id: `${tabs.id}/head`, tabs, open: chart.id },
        { kind: "block", id: chart.id, at: look.blocks.indexOf(chart) },
      ];
    const full =
      place._tag === "tabs"
        ? (place.lists.find((one) => one.id === picked[place.id]) ??
          place.lists.find((one) => one.id === place.open) ??
          place.lists[0]!)
        : place;
    if (full._tag !== "list")
      return [{ kind: "block", id: full.id, at: look.blocks.indexOf(full) }];
    if (stacked !== undefined && stack?.short === true && alike.length === 0) {
      const list = stacked(full);
      if (searching && list.count === 0 && reader.keep?.(list.id) !== true) return [];
      const section: EngineItem = { kind: "section", id: `${list.id}/section`, list };
      if (list.rows.length === 0)
        return [section, { kind: "empty", id: `${list.id}/empty`, list, alone: false, add: null }];
      if (stack.named.has(full.id)) return [section];
      return [section, ...rowItems(list, list.rows, "")];
    }
    const rows = alike.length > 0 || reader.whole === full.id ? undefined : glance.get(place.id);
    const cut = rows === undefined ? null : avalonGlance(full, rows);
    const block = cut ?? full;
    if (
      searching &&
      (tabs?.lists ?? [block]).every((one) => one.count === 0 && reader.keep?.(one.id) !== true)
    )
      return [];
    // The page's own buttons already hold most adds; one only this list offers sits under it.
    const add =
      block.add === null || engineActs(look.can).some((one) => sameAct(one, block.add!))
        ? null
        : block.add;
    // Nothing in it: it steps aside while another list has something.
    if (!record && !alone && holds && (tabs?.lists ?? [block]).every(isEmpty)) return [];
    // On a record's page an empty list is only its button, among the others nothing is in yet.
    if (record && tabs === null && isEmpty(block)) {
      if (block.add !== null && (look.can.main === null || !sameAct(block.add, look.can.main)))
        begins.push(block.add);
      return [];
    }
    const items: EngineItem[] = [
      { kind: "head", id: `${tabs?.id ?? block.id}/head`, list: block, tabs },
    ];
    if (block.rows.length === 0)
      items.push({ kind: "empty", id: `${block.id}/empty`, list: block, alone, add });
    else if (block.view === "board" && block.lanes.length > 0)
      items.push({ kind: "board", id: `${block.id}/board`, list: block });
    else if (block.view === "calendar") items.push(...agendaItems(block, words, now));
    else if (block.lanes.length > 0)
      for (const lane of block.lanes) {
        if (lane.rows.length === 0) continue;
        const key = lane.value ?? "";
        items.push({
          kind: "group",
          id: `${block.id}/group/${key}`,
          list: block,
          label: lane.label,
          // One group that is the whole list would only repeat the number above it.
          detail:
            lane.count === block.count
              ? ""
              : lane.total === null
                ? String(lane.count)
                : `${lane.count} · ${lane.total}`,
        });
        items.push(...rowItems(block, lane.rows, key));
      }
    else items.push(...rowItems(block, block.rows, ""));
    if (cut !== null || block.next !== null)
      items.push({ kind: "foot", id: `${block.id}/foot`, list: block, cut: cut !== null });
    const end = items.at(-1);
    if (add !== null && block.rows.length > 0) {
      const joins = end?.kind === "row";
      if (joins) items[items.length - 1] = { ...end, last: false };
      items.push({ kind: "add", id: `${block.id}/add`, doable: add, first: !joins, last: true });
    }
    return items;
  });
  const [list] = look.blocks.filter((block) => block._tag === "list");
  // What a short list leaves out is in it all the same.
  const shown = blocks.flatMap((item) =>
    item.kind === "head"
      ? [item.list]
      : item.kind === "section"
        ? look.blocks.flatMap((one) =>
            one._tag === "list" && one.id === item.list.id ? [one] : [],
          )
        : [],
  );
  const inSight = new Set(shown.flatMap((one) => one.rows.map((row) => row.id)));
  // The open list's own matches come whole before what the Space's others hold.
  const beyond =
    !searching || reader.found === undefined || shown.some((one) => one.next !== null)
      ? []
      : reader.found.hits.filter((hit) => !inSight.has(hit.id));
  const own = beyond.length === 0 ? blocks : blocks.filter((item) => item.kind !== "empty");
  const none: ReadonlyArray<EngineItem> =
    searching &&
    list !== undefined &&
    beyond.length === 0 &&
    reader.found?.waiting !== true &&
    !blocks.some((item) => item.kind === "head" || item.kind === "section")
      ? [{ kind: "empty", id: "no-match", list, alone: true, add: null }]
      : [];
  const elsewhere: ReadonlyArray<EngineItem> =
    list === undefined || beyond.length === 0
      ? []
      : [
          ...(inSight.size === 0
            ? []
            : [
                {
                  kind: "group" as const,
                  id: "found",
                  list,
                  label: reader.found?.heading ?? "",
                  detail: "",
                },
              ]),
          ...beyond.map((hit, at) => ({
            kind: "found" as const,
            id: `found/${hit.id}`,
            list: shown[0] ?? list,
            hit,
            first: at === 0,
            last: at === beyond.length - 1,
          })),
        ];
  const starts = begins.map((doable, at): EngineItem => ({
    kind: "add",
    id: `begin/${doable.kind}/${doable.id}`,
    doable,
    first: at === 0,
    last: at === begins.length - 1,
  }));
  return [...head, ...own, ...starts, ...none, ...elsewhere];
}

/** The app writes its English days one way; another language keeps its own. */
export const engineLocale = (locale: string) => (/^en\b/.test(locale) ? undefined : locale);

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The app's own chart for a figure split into parts, one per currency because they can't share a scale. */
export function engineCharts(
  block: Extract<AvalonEngineBlockView, { readonly _tag: "bars" }>,
  labelOf: (key: string) => string,
  periodOf?: (period: string) => string,
): ReadonlyArray<AvalonChartSpec> {
  return block.series.flatMap((figure): ReadonlyArray<AvalonChartSpec> => {
    const parts = figure.parts ?? [];
    if (parts.length === 0) return [];
    const months = parts.every((part) => MONTH.test(part.key));
    const period = figure.period && periodOf ? periodOf(figure.period) : figure.period;
    const shared = {
      chart: "bar" as const,
      caption: period ?? null,
      labelType: months ? ("month" as const) : ("category" as const),
      labels: parts.map((part) => (months ? part.key : labelOf(part.key))),
      comparison: null,
      valueLabels: true,
    };
    const currencies = new Set(
      parts.flatMap(({ value }) =>
        typeof value === "object" && value?._tag === "money"
          ? value.amounts.map((amount) => amount.currency)
          : [],
      ),
    );
    const name =
      figure.from === undefined || figure.from === figure.label
        ? figure.label
        : `${figure.from}: ${figure.label}`;
    if (currencies.size === 0)
      return [
        {
          ...shared,
          title: name,
          unit: { kind: "count" },
          series: [
            {
              name,
              values: parts.map(({ value }) => (typeof value === "number" ? value : null)),
            },
          ],
        },
      ];
    return [...currencies].filter(isAvalonCurrency).map((currency) => ({
      ...shared,
      title: currencies.size > 1 ? `${name} · ${currency}` : name,
      unit: { kind: "money", currency },
      series: [
        {
          name,
          values: parts.map(({ value }) =>
            typeof value === "object" && value?._tag === "money"
              ? (value.amounts.find((amount) => amount.currency === currency)?.minor ?? 0)
              : null,
          ),
        },
      ],
    }));
  });
}

/** Every act on offer, the main one first. */
export const engineActs = (can: AvalonActionsLook): ReadonlyArray<AvalonEngineDoable> =>
  can.main === null ? can.more : [can.main, ...can.more];

export interface EngineMove {
  readonly id: string;
  readonly label: string;
  readonly doable: AvalonEngineDoable | null;
  readonly command: AvalonEngineCommand | null;
}

/** What a held row offers: its moves, then each lane a drag could have put it in. */
export function engineRowMoves(
  list: AvalonListLook,
  row: AvalonRowLook,
  moveTo: (label: string) => string,
): ReadonlyArray<EngineMove> {
  const moves: EngineMove[] = row.can.map((doable) => ({
    id: `do:${doable.id}`,
    label: doable.label,
    doable,
    command: null,
  }));
  if (list.view !== "board") return moves;
  for (const lane of list.lanes) {
    if (lane.value === null) continue;
    const drop = avalonBoardDrop(list.block, list.block.by, row, lane.value);
    // A lane that one of the moves above already leads to isn't said twice.
    if (drop._tag === "send" && drop.command.do === "edit")
      moves.push({
        id: `lane:${lane.value}`,
        label: moveTo(lane.label),
        doable: null,
        command: drop.command,
      });
  }
  return moves;
}

/** A change asks for the fields this person may set, each holding what is there now. */
export const engineAsksOf = (
  columns: ReadonlyArray<AvalonEngineColumn>,
  row: Pick<AvalonEngineRow, "cells">,
): ReadonlyArray<AvalonEngineFormField> =>
  columns
    .filter((column) => column.editable && !column.worked)
    .map((column) => ({
      name: column.name,
      label: column.label,
      type: column.type,
      need: false,
      start: row.cells[column.name] ?? null,
    }));

/** With this many or fewer to change, the blank ones show too. */
const ALL_AT_ONCE = 8;

/** A long change keeps what is blank under More: the host says that only of a new record's form. */
export const engineFolded = (
  asks: ReadonlyArray<AvalonEngineFormField>,
): ReadonlyArray<AvalonEngineFormField> =>
  asks.length <= ALL_AT_ONCE || asks.some((field) => field.more === true)
    ? asks
    : asks.map((field) => (field.need ? field : { ...field, more: true }));

/** Field names that the record's edit doable marks as required. */
export const engineRecordRequiredFields = (
  edit: Pick<AvalonEngineDoable, "asks"> | undefined,
): ReadonlySet<string> =>
  new Set((edit?.asks ?? []).filter((field) => field.need).map((field) => field.name));

export type EngineOpenTarget =
  | {
      readonly _tag: "record";
      readonly key: string;
      readonly text: string;
      readonly id: string;
      readonly kind: string;
    }
  | { readonly _tag: "url"; readonly key: string; readonly text: string; readonly url: string };

/** Openable targets on a populated record field (links, phones, emails, websites, addresses), plus whether an explicit edit action sits beside them. */
export function engineFieldOpenPlan(input: {
  readonly cell: AvalonCellLook;
  readonly raw: AvalonEngineCell;
  readonly canEdit: boolean;
  readonly mapUrl: (query: string) => string;
}): {
  readonly opens: ReadonlyArray<EngineOpenTarget>;
  readonly showEditAction: boolean;
} {
  const { cell, raw, canEdit, mapUrl } = input;
  const { type } = cell.column;
  const opens: Array<EngineOpenTarget> = [
    ...cell.parts.flatMap((part): Array<EngineOpenTarget> => {
      const { id } = part;
      return type._tag === "link" && id !== null
        ? [{ _tag: "record", key: id, text: part.text, id, kind: type.kind }]
        : [];
    }),
    ...avalonCellReach(cell.role, raw, mapUrl).map(({ text, url }): EngineOpenTarget => ({
      _tag: "url",
      key: text,
      text,
      url,
    })),
  ];
  return {
    opens,
    showEditAction: opens.length > 0 && canEdit && cell.column.editable,
  };
}
