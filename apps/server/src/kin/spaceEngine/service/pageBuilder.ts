import {
  KIN_DEFAULT_HOME_CURRENCY,
  type KinEngineBlockView,
  type KinEngineCard,
  type KinEngineDoable,
  type KinEngineFigure,
  type KinEngineListBlock,
  type KinEngineListInput,
  type KinEnginePageView,
  type KinEngineRow,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { addDate, nextMonth } from "../engine.ts";
import { ANY, type CList, type T } from "../lang.ts";
import type { Company, ListAnswer, ListAsk, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { holdersOf, outlinesFor, type SpaceOutline } from "./compose.ts";
import { printOptionsOf } from "../prints/words.ts";
import { rightsOf } from "./rights.ts";
import {
  addDoable,
  cellOf,
  columnOf,
  untilOf,
  factCells,
  nameOf,
  factsOf,
  fitting,
  isLong,
  isPast,
  mentioned,
  mentionsMe,
  recordDoables,
  saysLate,
  stageLabels,
  standing,
  titleOf,
  typeIn,
  valueType,
  type Lookup,
} from "./shapes.ts";
import { type CompanyDetailName, companyDetailValue } from "../companyDetails.ts";
import { figureLabel, kindWords, labelOf, readable } from "./words.ts";
import { groupsOf } from "./groups.ts";
import { pickNone } from "./pickNone.ts";

export type Drawing = {
  readonly store: SpaceStore;
  readonly org: string;
  readonly who: Who;
  /** The company's day, as "2026-12-22". */
  readonly today: string;
  /** The moment on its own clock, as "2026-12-22T09:31". Without it, the day has just begun. */
  readonly now?: string | undefined;
  /** The currency the company keeps its books in. */
  readonly home?: string | undefined;
  readonly people: (
    ids: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyMap<string, string>, SqlError>;
  /** Everyone in the company now, to say who can do what this person can't. A draft has only roles. */
  readonly staff?:
    | Effect.Effect<
        ReadonlyArray<{ readonly id: string; readonly name: string; readonly owner: boolean }>,
        SqlError
      >
    | undefined;
};

type BlockDef = {
  readonly list?: string;
  readonly show?: ReadonlyArray<string>;
  readonly as?: ReadonlyArray<string> | string;
  readonly by?: string;
  readonly on?: string;
  readonly figures?: ReadonlyArray<string>;
  readonly buttons?: ReadonlyArray<string>;
  readonly record?: ReadonlyArray<string>;
  readonly lead?: ReadonlyArray<string>;
  readonly words?: unknown;
  readonly instead_of?: string;
};
type ListSpec = {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly show: ReadonlyArray<string>;
  readonly views: ReadonlyArray<string>;
  readonly by?: string | undefined;
  readonly on?: string | undefined;
  /** The list in the definition; none when the engine made it. */
  readonly list?: CList | undefined;
  readonly linked?: { readonly field: string; readonly to: string } | undefined;
  readonly from?: string | undefined;
  /** Added by the engine for reverse links, so hidden while empty. */
  readonly auto?: boolean | undefined;
  readonly insteadOf?: string | undefined;
  readonly size: number;
  readonly withAdd: boolean;
};
type Changes = Pick<KinEngineListInput, "search" | "filters" | "sort" | "group" | "cursor">;
/** A block whose records are read but whose ids don't have names yet. */
type Drawn = {
  readonly rank: number;
  readonly rows: ReadonlyArray<RawRow>;
  readonly grouped?: Grouped | undefined;
  readonly draw: (lookup: Lookup) => KinEngineBlockView | undefined;
};

type Grouped = { readonly type: T; readonly values: ReadonlyArray<Raw> };

const FIRST_PAGE = 40;
/** Lists after the first on a page start shorter; each reads on by itself. */
const NEXT_PAGE = 20;
const SHORT_PAGE = 10;
const VIEWS = ["rows", "board", "calendar"] as const;
const RANK = { buttons: 0, waiting: 1, record: 2, figures: 3, bars: 4, list: 5, past: 6 } as const;
const PICK = "pick.";
const LINKED = "linked.";

const PERIODS: Readonly<Record<string, (today: string) => { from: string; before: string }>> = {
  today: (today) => ({ from: today, before: addDate(today, 1, "days") ?? today }),
  this_month: (today) => ({
    from: `${today.slice(0, 7)}-01`,
    before: `${nextMonth(today.slice(0, 7))}-01`,
  }),
  last_month: (today) => {
    const [year, month] = today.split("-").map(Number) as [number, number];
    const last = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
    return { from: `${last}-01`, before: `${today.slice(0, 7)}-01` };
  },
  this_year: (today) => ({
    from: `${today.slice(0, 4)}-01-01`,
    before: `${Number(today.slice(0, 4)) + 1}-01-01`,
  }),
};

const begin = Effect.fn("SpacePages.begin")(function* (drawing: Drawing) {
  const company: Company = yield* drawing.store.company(drawing.org);
  const details = drawing.store.details && (yield* drawing.store.details(drawing.org));
  const outlines = outlinesFor(company);
  const rights = rightsOf(company.c, drawing.who);
  const home = drawing.home ?? KIN_DEFAULT_HOME_CURRENCY;
  const holders = holdersOf(outlines, company.paused);
  return { ...drawing, home, details, company, c: company.c, outlines, holders, rights };
});
type Room = Effect.Success<ReturnType<typeof begin>>;
const askingOf = ({ c, rights, who, today, now, details, home }: Room) => ({
  c,
  rights,
  me: who.id,
  today,
  now,
  company: (name: CompanyDetailName) => companyDetailValue(details, today, home, name),
});

const askerOf = (room: Room) => ({
  me: room.who.id,
  now: room.now ?? `${room.today}T00:00`,
});
const homeOf = (room: Room, kind: string) =>
  room.outlines.find((outline) => outline.kinds.includes(kind));

const figureRef = (space: string, written: string) => {
  const [head = "", how, period = ""] = written.split(" ");
  const dot = head.indexOf(".");
  const fromSpace = dot === -1 ? space : head.slice(0, dot);
  const name = dot === -1 ? head : head.slice(dot + 1);
  return { fromSpace, name, key: `${fromSpace}__${name}`, how, period };
};

const buttonOpen = (room: Room, button: string, ofKind: string | undefined) => {
  const [verb, what = ""] = button.split(" ");
  if (verb === "add") return Object.hasOwn(room.c.kinds, what) && room.rights.may(what, "add");
  if (verb === "read") return Object.hasOwn(room.c.kinds, what) && room.rights.opens(what);
  if (verb === "print") return true;
  return ofKind !== undefined && room.rights.may(ofKind, button);
};

const cardOf = (
  room: Room,
  outline: SpaceOutline,
  extraKinds: ReadonlyArray<string> = [],
): KinEngineCard | undefined => {
  const own = outline.kinds.filter((kind) => room.rights.opens(kind));
  const screens = Object.entries(outline.screens).filter(
    ([name, screen]) => screen.of === undefined && blocksOf(room, outline, name).length > 0,
  );
  if (own.length === 0 && (outline.kinds.length > 0 || screens.length === 0) && !room.who.owner)
    return;
  const holder = room.holders.get(outline.space);
  const kinds = [...new Set([...own, ...extraKinds.filter((kind) => room.rights.opens(kind))])];
  return {
    space: outline.space,
    name: outline.name,
    version: outline.version,
    ...(outline.icon === undefined ? {} : { icon: outline.icon }),
    screens: screens.map(([id, screen]) => ({
      id,
      label: id === "home" && screen.words === undefined ? outline.name : labelOf(id, screen),
    })),
    kinds: kinds.map((kind) => {
      const held = room.c.kinds[kind]!;
      const { one, many } = kindWords(kind, held.d as never);
      const stages = room.rights.reads(kind, "stage") ? stageLabels(held, room.c) : [];
      return { kind, one, many, stages, ...(room.rights.may(kind, "add") ? { add: true } : {}) };
    }),
    paused: room.company.paused.has(outline.space),
    ...(holder === undefined
      ? {}
      : {
          inside: {
            space: holder.space,
            name: holder.name,
            ...(holder.icon === undefined ? {} : { icon: holder.icon }),
          },
        }),
  };
};

/** A screen's blocks this person has something in. */
const blocksOf = (room: Room, outline: SpaceOutline, screen: string) => {
  const raw = outline.screens[screen] ?? {};
  const ofKind = typeof raw.of === "string" ? raw.of : undefined;
  return Object.entries(raw).flatMap(([name, held]) => {
    if (name === "of" || name === "words" || typeof held !== "object" || held === null) return [];
    const block = held as BlockDef;
    const id = `${screen}.${name}`;
    const list = room.c.lists.find((one) => one.id === `${outline.space}__${id}`);
    if (block.list !== undefined && (list === undefined || !room.rights.list(list))) return [];
    if (
      block.figures !== undefined &&
      !block.figures.some((one) => room.rights.figure(figureRef(outline.space, one).key))
    )
      return [];
    if (block.buttons !== undefined && !block.buttons.some((one) => buttonOpen(room, one, ofKind)))
      return [];
    if (
      block.list === undefined &&
      block.figures === undefined &&
      block.buttons === undefined &&
      block.record === undefined
    )
      return [];
    return [{ id, name, block, list }];
  });
};

const linksTo = (room: Room, kind: string, to: string) =>
  Object.values(room.c.kinds[kind]!.fields).filter(
    (field) =>
      (field.ty.t === "link" || field.ty.t === "links") &&
      (field.ty.to === to || field.ty.to === ANY),
  );

const specOf = (
  room: Room,
  outline: SpaceOutline,
  held: ReturnType<typeof blocksOf>[number],
  about: RawRow | undefined,
): ListSpec | undefined => {
  const { list, block, id, name } = held;
  if (list === undefined) return;
  const field = about && linksTo(room, list.kind, about.kind)[0]?.name;
  if (field !== undefined && !room.rights.reads(list.kind, field)) return;
  const words = room.c.kinds[list.kind]!;
  const source = homeOf(room, list.kind);
  const from = source !== undefined && source.space !== outline.space ? source.name : undefined;
  return {
    id,
    kind: list.kind,
    label:
      name === "all" && block.words === undefined
        ? kindWords(list.kind, words.d as never).many
        : labelOf(name, block),
    show: list.show,
    views: typeof block.as === "string" ? [block.as] : (block.as ?? ["rows"]),
    by: block.by,
    on: block.on,
    ...(block.instead_of === undefined
      ? {}
      : { insteadOf: `${id.slice(0, id.lastIndexOf("."))}.${block.instead_of}` }),
    list,
    ...(field === undefined ? {} : { linked: { field, to: about!.id } }),
    ...(from === undefined ? {} : { from }),
    size: isPast(room.c, list) ? SHORT_PAGE : FIRST_PAGE,
    withAdd: about !== undefined,
  };
};

/** What a list shows when nobody wrote it: its title, then what matters on any kind. */
const plainColumns = (room: Room, kind: string, without?: string) => {
  const held = room.c.kinds[kind]!;
  const names = Object.keys(held.fields).filter(
    (name) => name !== without && name !== held.d.title && !isLong(held, name),
  );
  const first = (...types: ReadonlyArray<string>) =>
    names.find((name) => types.includes(held.fields[name]!.ty.t));
  const chosen = [
    held.d.title,
    held.stages.length > 0 ? "stage" : undefined,
    nameOf(held.waits[0]?.who) ?? first("person"),
    nameOf(held.waits[0]?.until) ?? first("date"),
    first("money"),
  ];
  return [...new Set(chosen.filter((name) => name !== undefined))];
};

/** Every kind that links to this record, from any Space, unless the screen already lists it. */
const linkedSpecs = (
  room: Room,
  about: RawRow,
  written: ReadonlyArray<ListSpec>,
): ReadonlyArray<ListSpec> =>
  Object.keys(room.c.kinds).flatMap((kind) => {
    const fields = linksTo(room, kind, about.kind);
    return fields
      .filter(
        (field) =>
          room.rights.opens(kind) &&
          room.rights.reads(kind, field.name) &&
          !written.some((spec) => spec.kind === kind && spec.linked?.field === field.name),
      )
      .map((field) => {
        const { many } = kindWords(kind, room.c.kinds[kind]!.d as never);
        return {
          id: `${LINKED}${kind}.${field.name}`,
          kind,
          label: fields.length > 1 ? `${many}: ${labelOf(field.name, field.d as never)}` : many,
          show: plainColumns(room, kind, field.name),
          views: ["rows"],
          linked: { field: field.name, to: about.id },
          from: homeOf(room, kind)?.name ?? many,
          auto: true,
          size: SHORT_PAGE,
          withAdd: true,
        };
      });
  });

/** A list with only what this person may read in it, and only the ways to view it that work for them. */
const readList = Effect.fnUntraced(function* (
  room: Room,
  spec: ListSpec,
  about: RawRow | undefined,
  changes: Changes = {},
) {
  const { c, rights } = room;
  const kind = c.kinds[spec.kind]!;
  const reads = (name: string | undefined): name is string =>
    name !== undefined && typeIn(kind, name) !== undefined && rights.reads(spec.kind, name);
  const show = spec.show.filter((name) => reads(name) && name !== spec.linked?.field);
  const splits = (name: string) => ["choice", "person", "link"].includes(typeIn(kind, name)!.t);
  const settable = (name: string) =>
    name === "stage"
      ? Object.keys(kind.d.moves ?? {}).some((move) => rights.may(spec.kind, move))
      : splits(name) && columnOf(c, rights, spec.kind, name).editable;
  const by = reads(spec.by) && settable(spec.by) ? spec.by : undefined;
  const on = reads(spec.on) ? spec.on : undefined;
  const lasting = on === undefined ? undefined : kind.fields[on]?.d.lasts;
  const lasts = reads(lasting) ? lasting : undefined;
  const views = VIEWS.filter(
    (view) =>
      spec.views.includes(view) &&
      (view !== "board" || by !== undefined) &&
      (view !== "calendar" || on !== undefined),
  ).toSorted((a, b) => spec.views.indexOf(a) - spec.views.indexOf(b));
  const names = [
    changes.sort?.name,
    changes.group,
    ...(changes.filters ?? []).map((one) => one.name),
  ];
  if (names.some((name) => name !== undefined && !reads(name))) return;
  if (changes.group !== undefined && !splits(changes.group)) return;
  const isLink = (name: string) => ["link", "links"].includes(typeIn(kind, name)!.t);
  // The order of linked ids would show which records share one this person can't open.
  if (changes.sort !== undefined && isLink(changes.sort.name)) return;
  const wanted = (changes.filters ?? [])
    .filter((filter) => isLink(filter.name))
    .flatMap((filter) => filter.is ?? [])
    .filter((id) => id !== null);
  if (wanted.length > 0) {
    const open = yield* room.store.titles(room.org, room.who, wanted);
    if (wanted.some((id) => !open.has(id))) return;
  }
  const group = changes.group ?? (views.includes("board") ? by : undefined);
  const answer: ListAnswer | undefined = yield* room.store.list(room.org, room.who, {
    kind: spec.kind,
    ...(spec.list === undefined ? {} : { list: spec.list.id }),
    ...(spec.linked === undefined ? {} : { linked: spec.linked }),
    ...(changes.search === undefined ? {} : { search: changes.search }),
    ...(changes.filters === undefined ? {} : { filters: changes.filters as never }),
    ...(changes.sort === undefined ? {} : { sort: changes.sort }),
    ...(group === undefined ? {} : { group }),
    ...(changes.cursor === undefined ? {} : { cursor: changes.cursor }),
    size: spec.size,
  } satisfies ListAsk);
  if (answer === undefined) return;
  const facts = factsOf(c, rights, spec.kind);
  const cells = [
    ...new Set([
      ...show,
      ...factCells(facts),
      ...[
        by,
        on,
        lasts,
        ...[...show, on].map((name) =>
          name === undefined ? undefined : untilOf(kind, rights, spec.kind, name),
        ),
      ].filter((name) => name !== undefined),
    ]),
  ];
  const total = reads(spec.list?.total) ? spec.list.total : undefined;
  const parentLocked =
    kind.part !== undefined &&
    about?.kind === kind.part.to &&
    about.stage !== null &&
    c.kinds[about.kind]!.d.stages?.[about.stage]?.locks === true;
  const draw = (lookup: Lookup): KinEngineListBlock => {
    const asking = { ...askingOf(room), lookup };
    const add = spec.withAdd ? addDoable(asking, spec.kind, about) : undefined;
    const can: ReadonlyArray<KinEngineDoable> = [
      ...(add === undefined ? [] : [add]),
      ...(answer.count === 0 ? [] : recordDoables(asking, spec.kind, { edits: show })),
    ];
    const totalCell = (value: Raw | undefined) =>
      total === undefined || value === undefined
        ? {}
        : { total: cellOf(typeIn(kind, total)!, value, null, lookup) };
    const many = kindWords(spec.kind, kind.d as never).many.toLowerCase();
    return {
      _tag: "list",
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      views: views.length === 0 ? ["rows"] : views,
      columns: [...new Set([...show, ...(by === undefined ? [] : [by])])].map((name) =>
        columnOf(c, rights, spec.kind, name),
      ),
      ...(by === undefined ? {} : { by }),
      ...(on === undefined ? {} : { on }),
      ...(lasts === undefined ? {} : { lasts }),
      can: paused(room, spec.kind) ? [] : can,
      ...(Object.keys(facts).length === 0 ? {} : { facts }),
      rows: answer.rows.map((row) => rowView(room, row, cells, can, lookup, parentLocked)),
      count: answer.count,
      ...totalCell(answer.total),
      ...(total === undefined || !show.includes(total) ? {} : { totals: total }),
      ...(answer.groups && group !== undefined
        ? {
            groups: groupsOf(room.c, spec.kind, group, answer.groups, lookup).map(
              ({ total: sum, ...one }) => ({ ...one, ...totalCell(sum) }),
            ),
          }
        : {}),
      ...(answer.next === undefined ? {} : { next: answer.next }),
      empty: spec.list?.where === undefined ? `No ${many} yet.` : `No ${many} here now.`,
      ...(spec.from === undefined ? {} : { from: spec.from }),
      ...(spec.insteadOf === undefined ? {} : { insteadOf: spec.insteadOf }),
    };
  };
  const grouped: Grouped | undefined =
    group === undefined
      ? undefined
      : { type: typeIn(kind, group)!, values: (answer.groups ?? []).map((one) => one.value) };
  return { rows: answer.rows, count: answer.count, grouped, draw };
});

const paused = (room: Room, kind: string) => {
  const home = homeOf(room, kind);
  return home !== undefined && room.company.paused.has(home.space);
};

const rowView = (
  room: Room,
  row: RawRow,
  names: ReadonlyArray<string>,
  can: ReadonlyArray<KinEngineDoable>,
  lookup: Lookup,
  locked = false,
): KinEngineRow => {
  const kind = room.c.kinds[row.kind]!;
  const cells = names.filter((name) => row.cells[name] !== undefined);
  return {
    id: row.id,
    kind: row.kind,
    rev: row.rev,
    title: titleOf(room.c, row, lookup),
    cells: Object.fromEntries(
      cells.map((name) => [
        name,
        cellOf(typeIn(kind, name)!, row.cells[name], row.currency, lookup),
      ]),
    ),
    can: paused(room, row.kind)
      ? []
      : fitting(room.c, room.rights, row, can, askerOf(room), locked),
    ...(row.stage === null || cells.includes("stage") || !room.rights.reads(row.kind, "stage")
      ? {}
      : { stage: row.stage }),
    ...standing(room.c, row, room.who.id, room.now ?? `${room.today}T00:00`),
  };
};

const readFigure = Effect.fnUntraced(function* (room: Room, space: string, written: string) {
  const { fromSpace, key, how, period } = figureRef(space, written);
  const figure = room.c.figures[key];
  if (figure === undefined || !room.rights.figure(key)) return;
  const span = how === "in" ? PERIODS[period]?.(room.today) : undefined;
  const answer = yield* room.store.figure(room.org, room.who, {
    name: key,
    ...span,
    ...(how === "by" && period ? { by: period } : {}),
  });
  if (answer === undefined) return;
  const partly = room.rights.leavesOut(key);
  // Nothing they may add up: an empty total would read as the company having none.
  if (partly && (answer.value === null || Object.keys(Object(answer.value)).length === 0)) return;
  const type = figure.node.ty;
  const cell = (value: Raw) =>
    cellOf(type, value, null, {
      titles: new Map(),
      people: new Map(),
      files: new Map(),
      home: room.home,
    });
  const source =
    fromSpace === space
      ? undefined
      : room.outlines.find((outline) => outline.space === fromSpace)?.name;
  const drawn: KinEngineFigure = {
    name: written,
    label: figureLabel(room.c, key),
    ...(source === undefined ? {} : { from: source }),
    type: valueType(type),
    value: cell(answer.value),
    ...(saysLate(figure.late, answer.value) ? { late: true } : {}),
    ...(partly ? { partly } : {}),
    ...(how === "in" ? { period: readable(period) } : {}),
    ...(answer.parts
      ? { parts: answer.parts.map((part) => ({ key: part.key, value: cell(part.value) })) }
      : {}),
  };
  return drawn;
});

const readLookup = Effect.fnUntraced(function* (
  room: Room,
  rows: ReadonlyArray<RawRow>,
  grouped: ReadonlyArray<Grouped | undefined> = [],
) {
  const { records, people, files } = mentioned(room.c, rows);
  for (const one of grouped)
    for (const value of one?.values ?? []) {
      if (typeof value !== "string") continue;
      if (one?.type.t === "link") records.add(value);
      if (one?.type.t === "person") people.add(value);
    }
  people.add(room.who.id);
  return {
    titles: yield* room.store.titles(room.org, room.who, [...records]),
    people: yield* room.people([...people]),
    files: yield* room.store.files(room.org, [...files]),
    home: room.home,
  };
});

const screenFor = (room: Room, outline: SpaceOutline, input: PageInput, about?: RawRow) => {
  if (about !== undefined) {
    const own = Object.entries(outline.screens).find(([, screen]) => screen.of === about.kind);
    return own?.[0];
  }
  const asked =
    input.screen ??
    Object.keys(outline.screens).find((name) => outline.screens[name]!.of === undefined);
  return asked !== undefined && outline.screens[asked]?.of === undefined ? asked : undefined;
};

type PageInput = {
  readonly space: string;
  readonly screen?: string | undefined;
  readonly record?: string | undefined;
};
/** Finds the Space, the record and the screen, or nothing when any of them isn't this person's. */
const openPage = Effect.fnUntraced(function* (room: Room, input: PageInput) {
  const asked = room.outlines.find((outline) => outline.space === input.space);
  if (asked === undefined || cardOf(room, asked) === undefined) return;
  if (input.record === undefined) {
    const screen = screenFor(room, asked, input);
    return screen === undefined ? undefined : { outline: asked, screen, about: undefined };
  }
  const about = yield* room.store.record(room.org, room.who, input.record);
  if (about === undefined) return;
  // A record opened from another Space keeps the page its own Space wrote for it.
  const home = homeOf(room, about.kind) ?? asked;
  const outline = screenFor(room, asked, input, about) === undefined ? home : asked;
  if (cardOf(room, outline) === undefined) return;
  return { outline, screen: screenFor(room, outline, input, about) ?? about.kind, about };
});

/** The record's own actions: what the author put on its page first, then the rest it has. */
const aboutView = (room: Room, about: RawRow, buttons: ReadonlyArray<string>, lookup: Lookup) => {
  const { c, rights } = room;
  const kind = c.kinds[about.kind]!;
  const asking = { ...askingOf(room), lookup };
  const adds = buttons
    .filter((button) => button.startsWith("add "))
    .flatMap((button) => addDoable(asking, button.slice(4), about) ?? []);
  const own = recordDoables(asking, about.kind, {
    own: true,
    first: buttons,
    edits: Object.keys(kind.fields).filter((name) => rights.reads(about.kind, name)),
    row: about,
  });
  const fits = fitting(c, rights, about, own, askerOf(room));
  const written = (one: KinEngineDoable) => (one.id === "add" ? `add ${one.kind}` : one.id);
  const place = (one: KinEngineDoable) => {
    const at = buttons.indexOf(written(one));
    return at === -1 ? buttons.length : at;
  };
  const can = paused(room, about.kind)
    ? []
    : [...adds, ...own.filter((one) => fits.includes(one.id))].toSorted(
        (a, b) => place(a) - place(b),
      );
  const facts = factsOf(c, rights, about.kind);
  const prints = printOptionsOf(kind, rights);
  return {
    row: rowView(room, about, factCells(facts), can, lookup),
    ...(about.stage === null || !rights.reads(about.kind, "stage") ? {} : { stage: about.stage }),
    can,
    ...(Object.keys(facts).length === 0 ? {} : { facts }),
    ...(prints.length === 0 ? {} : { prints }),
  };
};

/** Every record of a kind this person can open. */
/** With what each one can't be without: two may have one name, and differ in whose they are. */
const pickColumns = (room: Room, kind: string) => {
  const held = room.c.kinds[kind]!;
  const [title, ...rest] = plainColumns(room, kind);
  const of = Object.values(held.fields).flatMap((field) =>
    field.d.need === true && field.ty.t === "link" ? [field.name] : [],
  );
  return [...new Set([...(title === undefined ? [] : [title]), ...of, ...rest])];
};
const pickSpec = (room: Room, kind: string): ListSpec | undefined =>
  !Object.hasOwn(room.c.kinds, kind) || !room.rights.opens(kind)
    ? undefined
    : {
        id: `${PICK}${kind}`,
        kind,
        label: kindWords(kind, room.c.kinds[kind]!.d as never).many,
        show: pickColumns(room, kind),
        views: ["rows"],
        size: FIRST_PAGE,
        withAdd: true,
      };

/** One person's page. Undefined when there is no such page for them, whatever the reason. */
export const drawPage = Effect.fn("SpacePages.drawPage")(function* (
  drawing: Drawing,
  input: PageInput,
) {
  const room = yield* begin(drawing);
  const opened = yield* openPage(room, input);
  if (opened === undefined) return;
  const { outline, screen, about } = opened;
  const held = blocksOf(room, outline, screen);
  const written = held.flatMap((one) => specOf(room, outline, one, about) ?? []);
  const lead =
    written.find((spec) => mentionsMe(spec.list?.where)) ??
    written.find((spec) => room.c.kinds[spec.kind]!.waits.length > 0) ??
    written[0];
  const specs = written.map((spec) =>
    spec === lead ? spec : { ...spec, size: Math.min(spec.size, NEXT_PAGE) },
  );
  const linked = about === undefined ? [] : linkedSpecs(room, about, specs);
  const blocks: Array<Drawn> = [];
  let seen = false;
  const buttons = held.flatMap(({ block }) => block.buttons ?? []);

  const waits = (spec: ListSpec) =>
    room.c.kinds[spec.kind]!.waits.length > 0 &&
    !(spec.list && isPast(room.c, spec.list)) &&
    (about !== undefined || spec === lead);
  for (const spec of [...specs, ...linked]) {
    const read = yield* readList(room, spec, about);
    // A list the engine added says nothing while it is empty.
    if (read === undefined || (spec.auto === true && read.count === 0)) continue;
    seen ||= read.count > 0;
    const past = spec.list !== undefined && isPast(room.c, spec.list);
    const rank = waits(spec) ? RANK.waiting : past ? RANK.past : RANK.list;
    blocks.push({ rank, rows: read.rows, grouped: read.grouped, draw: read.draw });
  }

  for (const { id, name, block } of held) {
    if (block.figures === undefined) continue;
    const items: Array<KinEngineFigure> = [];
    for (const asked of block.figures) {
      const figure = yield* readFigure(room, outline.space, asked);
      if (figure) items.push(figure);
    }
    if (items.length === 0) continue;
    const bars = block.as === "bars";
    blocks.push({
      rank: bars ? RANK.bars : RANK.figures,
      rows: [],
      draw: () =>
        bars
          ? { _tag: "bars", id, label: labelOf(name, block), series: items }
          : { _tag: "figures", id, items },
    });
  }

  // Lists that leave some out can all be empty in a Space that is in use.
  if (about === undefined)
    for (const kind of new Set([...outline.kinds, ...specs.map((spec) => spec.kind)])) {
      if (seen) break;
      const spec = pickSpec(room, kind);
      const read = spec && (yield* readList(room, { ...spec, size: 1 }, undefined));
      seen = read !== undefined && read.count > 0;
    }

  if (about === undefined) {
    blocks.push({
      rank: RANK.buttons,
      rows: [],
      draw: (lookup) => {
        const asking = {
          ...askingOf(room),
          lookup,
        };
        const adds = buttons
          .filter((button) => button.startsWith("add "))
          .map((button) => button.slice(4));
        // A Space with nothing in it always offers a way to begin, by what needs no other record.
        const begins = seen
          ? []
          : written
              .map((spec) => spec.kind)
              .filter((kind) =>
                Object.values(room.c.kinds[kind]!.fields).every(
                  (field) => field.d.need !== true || field.ty.t !== "link",
                ),
              )
              .slice(0, 1);
        const can = (adds.length > 0 ? adds : begins)
          .filter((kind) => !paused(room, kind))
          .flatMap((kind) => addDoable(asking, kind) ?? []);
        return can.length === 0 ? undefined : { _tag: "buttons", id: `${screen}.do`, can };
      },
    });
  } else {
    const kind = room.c.kinds[about.kind]!;
    const chosen = held.flatMap(({ block }) => block.record ?? []);
    const names = (
      chosen.length > 0 ? chosen : [...Object.keys(kind.fields), ...Object.keys(kind.values)]
    ).filter(
      (name) => name !== "stage" && name !== kind.d.title && room.rights.reads(about.kind, name),
    );
    const lead = held.flatMap(({ block }) => block.lead ?? []).filter((one) => names.includes(one));
    blocks.push({
      rank: RANK.record,
      rows: [about],
      draw: (lookup) => ({
        _tag: "record",
        id: `${screen}.record`,
        columns: names.map((name) => columnOf(room.c, room.rights, about.kind, name)),
        row: rowView(room, about, names, [], lookup),
        ...(lead.length === 0 ? {} : { lead }),
      }),
    });
  }

  const found = yield* readLookup(
    room,
    blocks.flatMap((block) => block.rows),
    blocks.map((block) => block.grouped),
  );
  // A new record's form names the record its page is about, which no row may point at yet.
  const lookup =
    about === undefined
      ? found
      : {
          ...found,
          titles: new Map([...found.titles, [about.id, titleOf(room.c, about, found)]]),
        };
  const shownKinds = [
    ...specs.map((spec) => spec.kind),
    ...buttons.filter((button) => button.startsWith("add ")).map((button) => button.slice(4)),
  ];
  const spaceCard = cardOf(room, outline, outline.kinds.length === 0 ? shownKinds : [])!;
  const page: KinEnginePageView = {
    space: spaceCard,
    screen: {
      id: screen,
      title:
        about === undefined
          ? (spaceCard.screens.find((one) => one.id === screen)?.label ?? outline.name)
          : titleOf(room.c, about, lookup),
    },
    seq: room.company.seq ?? 0,
    ...(about === undefined ? {} : { about: aboutView(room, about, buttons, lookup) }),
    blocks: blocks.toSorted((a, b) => a.rank - b.rank).flatMap((block) => block.draw(lookup) ?? []),
    ...(about === undefined && !seen ? { unused: true } : {}),
  };
  return page;
});

/**
 * One list again, searched, filtered, sorted or further down. `pick.<kind>` is every record of a
 * kind this person can open, for choosing what to link to.
 */
export const drawList = Effect.fn("SpacePages.drawList")(function* (
  drawing: Drawing,
  input: PageInput & { readonly screen: string; readonly block: string } & Changes,
) {
  const room = yield* begin(drawing);
  const spec = yield* listSpec(room, input);
  if (spec === undefined) return;
  const read = yield* readList(room, spec.spec, spec.about, input);
  if (read === undefined) return;
  const drawn = read.draw(yield* readLookup(room, read.rows, [read.grouped]));
  if (!input.block.startsWith(PICK) || drawn?._tag !== "list") return drawn;
  if (drawn.count > 0 || drawn.can.some((one) => one.id === "add")) return drawn;
  const { kind } = spec.spec;
  const stopped = paused(room, kind) ? homeOf(room, kind)?.name : undefined;
  return { ...drawn, empty: yield* pickNone(drawing, room.company, kind, stopped, input.search) };
});
const listSpec = Effect.fnUntraced(function* (
  room: Room,
  input: PageInput & { readonly screen: string; readonly block: string },
) {
  if (input.block.startsWith(PICK)) {
    const kind = input.block.slice(PICK.length);
    const outline = room.outlines.find((one) => one.space === input.space);
    const spec = outline && pickSpec(room, kind);
    return spec && { spec, about: undefined };
  }
  const opened = yield* openPage(room, input);
  if (opened === undefined) return;
  const { outline, screen, about } = opened;
  const specs = blocksOf(room, outline, screen).flatMap(
    (one) => specOf(room, outline, one, about) ?? [],
  );
  const all = about === undefined ? specs : [...specs, ...linkedSpecs(room, about, specs)];
  const spec = all.find((one) => one.id === input.block);
  return spec && { spec, about };
});

export const drawSpaces = Effect.fn("SpacePages.drawSpaces")(function* (drawing: Drawing) {
  const room = yield* begin(drawing);
  return room.outlines
    .filter((outline) => !room.holders.has(outline.space))
    .flatMap((outline) => {
      const card = cardOf(room, outline);
      const parts = outline.holds.flatMap((space) => {
        const part = room.outlines.find((one) => one.space === space);
        return part === undefined ? [] : (cardOf(room, part) ?? []);
      });
      // A paused holder's parts are rows of their own, where the list itself comes to them.
      const inside = parts.filter((part) => part.inside !== undefined);
      return card === undefined || saysNoMore(room, outline, parts) ? inside : [card, ...inside];
    });
});

/** A holder with no records of its own only repeats its part to someone who can open just that one. */
const saysNoMore = (room: Room, outline: SpaceOutline, parts: ReadonlyArray<KinEngineCard>) => {
  const [only, ...others] = parts;
  if (room.who.owner || outline.kinds.length > 0 || only === undefined || others.length > 0)
    return false;
  const from = Object.keys(outline.screens).flatMap((screen) =>
    blocksOf(room, outline, screen).flatMap(({ block, list }) => [
      ...(list === undefined ? [] : [homeOf(room, list.kind)?.space]),
      ...(block.figures ?? [])
        .map((one) => figureRef(outline.space, one))
        .filter(({ key }) => room.rights.figure(key))
        .map(({ fromSpace }) => fromSpace),
    ]),
  );
  return from.every((space) => space === only.space);
};

/** These records as rows, leaving out any this person can't open. */
export const drawRows = Effect.fn("SpacePages.drawRows")(function* (
  drawing: Drawing,
  ids: ReadonlyArray<string>,
) {
  const room = yield* begin(drawing);
  const rows: Array<RawRow> = [];
  for (const id of ids) {
    const row = yield* room.store.record(room.org, room.who, id);
    if (row) rows.push(row);
  }
  const lookup = yield* readLookup(room, rows);
  return rows.map((row) => {
    const names = plainColumns(room, row.kind).filter((name) => room.rights.reads(row.kind, name));
    return rowView(room, row, names, [], lookup);
  });
});

export const isPausedFor = (company: Company, kind: string) => {
  const home = outlinesFor(company).find((outline) => outline.kinds.includes(kind));
  return home !== undefined && company.paused.has(home.space) ? home.name : undefined;
};
