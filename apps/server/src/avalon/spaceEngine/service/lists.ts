// What a list is and how it is drawn, for a page and for a view alike.
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import {
  AVALON_READ_STOPPED,
  type AvalonEngineCard,
  type AvalonEngineDoable,
  type AvalonEngineListBlock,
  type AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { localeOf } from "@t3tools/contracts/avalonRegion";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";
import { ANY, type C, type CList, type T } from "../lang.ts";
import { goesByOf } from "../build/goesBy.ts";
import { isStarter } from "../starters/starters.ts";
import { isHistory } from "../listOrder.ts";
import { knows } from "../sight.ts";
import type { Behind, Company, ListAnswer, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { holdersOf, outlinesFor, type SpaceOutline } from "./compose.ts";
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
  recordDoables,
  stageLabels,
  standing,
  titleOf,
  typeIn,
  type Lookup,
} from "./shapes.ts";
import { firstOfSome, saysEveryStage } from "./stageSaid.ts";
import { type CompanyDetailName, companyDetailValue } from "../companyDetails.ts";
import { paidThemselves } from "./ownPaid.ts";
import { kindWords, labelOf } from "./words.ts";
import { groupsOf } from "./groups.ts";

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
  ) => Effect.Effect<ReadonlyMap<string, string>, SqlError.SqlError>;
  /** Everyone in the company now, to say who can do what this person can't. A draft has only roles. */
  readonly staff?:
    | Effect.Effect<
        ReadonlyArray<{ readonly id: string; readonly name: string; readonly owner: boolean }>,
        SqlError.SqlError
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
export type ListSpec = {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly show: ReadonlyArray<string>;
  /** The stage its rows don't say, where the engine has them say any other. */
  readonly quiet?: string | undefined;
  readonly views: ReadonlyArray<string>;
  readonly by?: string | undefined;
  readonly on?: string | undefined;
  /** The list in the definition; none when the engine made it. */
  readonly list?: CList | undefined;
  /** The records a figure counts, in the order of the page's own list of that kind. */
  readonly behind?: Behind | undefined;
  readonly sortedAs?: CList | undefined;
  readonly linked?: { readonly field: string; readonly to: string } | undefined;
  readonly from?: string | undefined;
  /** Added by the engine for reverse links, so hidden while empty. */
  readonly auto?: boolean | undefined;
  readonly insteadOf?: string | undefined;
  readonly size: number;
  readonly withAdd: boolean;
  /** Behind another tab, for a reader that asks for its rows when it is opened. */
  readonly later?: boolean | undefined;
};
export type Grouped = { readonly type: T; readonly values: ReadonlyArray<Raw> };

export const FIRST_PAGE = 40;
const SHORT_PAGE = 10;
export const PICK = "pick.";
export const LINKED = "linked.";

export const begin = Effect.fn("SpacePages.begin")(function* (drawing: Drawing) {
  const company: Company = yield* drawing.store.company(drawing.org);
  const details = drawing.store.details && (yield* drawing.store.details(drawing.org));
  const outlines = outlinesFor(company);
  const rights = rightsOf(company.c, drawing.who);
  const home = drawing.home ?? AVALON_NO_CURRENCY;
  const holders = holdersOf(outlines, company.paused);
  return { ...drawing, home, details, company, c: company.c, outlines, holders, rights };
});
export type Room = Effect.Success<ReturnType<typeof begin>>;
export const askingOf = ({
  c,
  rights,
  who,
  today,
  now,
  details,
  home,
}: Pick<Room, "c" | "rights" | "who" | "today" | "now" | "details" | "home">) => ({
  c,
  rights,
  me: who.id,
  today,
  now,
  details,
  company: (name: CompanyDetailName) => companyDetailValue(details, today, home, name),
});

export const askerOf = (room: Room) => ({
  me: room.who.id,
  now: room.now ?? `${room.today}T00:00`,
});
export const homeOf = (room: Room, kind: string) =>
  room.outlines.find((outline) => outline.kinds.includes(kind));

export const figureRef = (space: string, written: string) => {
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

/** Rows can be brought in where the Space's own pages add or list them; what only a record's page holds goes in there. */
export const takesRows = ({ screens }: SpaceOutline, kind: string) =>
  Object.values(screens).some(
    ({ of, ...blocks }) =>
      of === undefined &&
      Object.values(blocks).some((held) => {
        const block = held as BlockDef | null | undefined;
        return block?.list === kind || block?.buttons?.includes(`add ${kind}`) === true;
      }),
  );

// Only cards returned to the client need lineage. A publish replaces the sources array.
const origins = new WeakMap<Company["sources"], Map<string, boolean>>();
export const withOrigin = Effect.fnUntraced(function* (room: Room, card: AvalonEngineCard) {
  const { space, version } = card;
  if (!isStarter(space)) return { ...card, readyMade: false };
  const { sources } = room.company;
  const known = origins.get(sources) ?? new Map<string, boolean>();
  if (!known.has(space)) {
    const versions = yield* room.store.versions(room.org, space);
    known.set(space, (yield* goesByOf(space, versions, version)) !== undefined);
    origins.set(sources, known);
  }
  return { ...card, readyMade: known.get(space) };
});

export const cardOf = (
  room: Room,
  outline: SpaceOutline,
  extraKinds: ReadonlyArray<string> = [],
): AvalonEngineCard | undefined => {
  const own = outline.kinds.filter((kind) => room.rights.opens(kind));
  const screens = Object.entries(outline.screens).filter(
    ([name, screen]) => screen.of === undefined && blocksOf(room, outline, name).length > 0,
  );
  if (own.length === 0 && (outline.kinds.length > 0 || screens.length === 0) && !room.who.owner)
    return;
  const holder = room.holders.get(outline.space);
  const paid = paidThemselves(room.c, room.who);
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
      return {
        kind,
        one,
        many,
        stages,
        ...(room.rights.may(kind, "add") && takesRows(outline, kind) ? { add: true } : {}),
        ...(held.d.takes?.mail_read === undefined ? {} : { mail: true }),
      };
    }),
    paused: room.company.paused.has(outline.space),
    ...(paid !== undefined &&
    room.rights.opens(paid.kind.name) &&
    outline.kinds.includes(paid.kind.name)
      ? { ownMail: paid.kind.name }
      : {}),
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
export const blocksOf = (room: Room, outline: SpaceOutline, screen: string) => {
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

/**
 * The list whose place each list of a screen shares, by name. All of a page's lists are tabs in one
 * row. A record's page keeps its parts apart, and there only lists of one kind share a place.
 */
const placesIn = (screen: Readonly<Record<string, unknown>>): ReadonlyMap<string, string> => {
  const lists = Object.entries(screen).flatMap(([name, held]) => {
    const block = typeof held === "object" ? (held as BlockDef | null) : null;
    return block?.list === undefined ? [] : [{ name, kind: block.list, beside: block.instead_of }];
  });
  const isRecord = screen.of !== undefined;
  return new Map(
    lists.map(({ name, kind }) => {
      const some = lists.filter((one) => !isRecord || one.kind === kind);
      return [name, (some.find((one) => one.beside === undefined) ?? some[0]!).name];
    }),
  );
};

const linksTo = (room: Room, kind: string, to: string) =>
  Object.values(room.c.kinds[kind]!.fields).filter(
    (field) =>
      (field.ty.t === "link" || field.ty.t === "links") &&
      (field.ty.to === to || field.ty.to === ANY),
  );

/** No page has a button for adding one, and no step or record of another kind brings it. */
const nowhereAdded = (room: Room, kind: string) =>
  room.c.kinds[kind]!.part === undefined &&
  !room.outlines.some(({ screens }) =>
    Object.values(screens).some((blocks) =>
      Object.values(blocks).some((block) =>
        (block as BlockDef | null)?.buttons?.includes(`add ${kind}`),
      ),
    ),
  ) &&
  !Object.values(room.c.kinds).some((one) =>
    Object.values(one.makes).some((makes) => makes.kind === kind),
  );

/** What a list shows, with the stage its rows are at where nothing else on them says it. */
export const withStage = (
  room: Room,
  list: Pick<CList, "kind" | "where" | "show">,
): Pick<ListSpec, "show" | "quiet"> => {
  const show = list.show.filter((one) => room.rights.reads(list.kind, one));
  const quiet = firstOfSome(room.c, { ...list, show });
  return quiet === undefined ? { show: list.show } : { show: [...list.show, "stage"], quiet };
};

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
  const screen = id.slice(0, id.lastIndexOf("."));
  const blocks = outline.screens[screen] ?? {};
  const place = placesIn(blocks).get(name) ?? name;
  const isFirstOfKind = Object.entries(blocks).find(
    ([, one]) => (one as BlockDef | null)?.list === list.kind,
  );
  const source = homeOf(room, list.kind);
  const from = source !== undefined && source.space !== outline.space ? source.name : undefined;
  return {
    id,
    kind: list.kind,
    label:
      name === "all" && block.words === undefined
        ? kindWords(list.kind, words.d as never).many
        : labelOf(name, block),
    ...withStage(room, list),
    views: typeof block.as === "string" ? [block.as] : (block.as ?? ["rows"]),
    by: block.by,
    on: block.on,
    ...(place === name ? {} : { insteadOf: `${screen}.${place}` }),
    list,
    ...(field === undefined ? {} : { linked: { field, to: about!.id } }),
    ...(from === undefined ? {} : { from }),
    size: isPast(room.c, list) ? SHORT_PAGE : FIRST_PAGE,
    withAdd:
      about !== undefined ||
      (from === undefined && isFirstOfKind?.[0] === name && nowhereAdded(room, list.kind)),
  };
};

/**
 * What a list shows when nobody wrote it: its title, the records each can't be without (two may have
 * one name, and differ in whose they are), then what matters on any kind.
 */
export const plainColumns = (room: Room, kind: string, without?: string) => {
  const held = room.c.kinds[kind]!;
  const names = Object.keys(held.fields).filter(
    (name) => name !== without && name !== held.title[0] && !isLong(held, name),
  );
  const first = (...types: ReadonlyArray<string>) =>
    names.find((name) => types.includes(held.fields[name]!.ty.t));
  const chosen = [
    held.title[0],
    ...names.filter((name) => {
      const { d, ty } = held.fields[name]!;
      return d.need === true && ty.t === "link";
    }),
    saysEveryStage(room.c, held, (name) => room.rights.reads(kind, name)),
    nameOf(held.waits[0]?.who) ?? first("person"),
    nameOf(held.waits[0]?.until) ?? first("date"),
    first("money"),
  ];
  return [...new Set(chosen.filter((name) => name !== undefined))];
};

/**
 * The amounts some record's page lists these by, as a client's page does its invoices: what one comes
 * to and what is still owed on it. Listed on any other page, the same record says the same.
 */
const amountsListed = (room: Room, kind: string): ReadonlyArray<string> => {
  const { fields, values } = room.c.kinds[kind]!;
  return (
    room.outlines
      .flatMap((outline) =>
        Object.entries(outline.screens).flatMap(([screen, { of }]) =>
          of === undefined ? [] : blocksOf(room, outline, screen),
        ),
      )
      .find(({ list }) => list?.kind === kind && list.where === undefined)
      ?.list?.show.filter(
        (name) =>
          (values[name]?.node.ty ?? fields[name]?.ty)?.t === "money" &&
          room.rights.reads(kind, name),
      ) ?? []
  );
};

const linkedColumns = (room: Room, kind: string, link: string) => {
  const names = plainColumns(room, kind, link);
  const amounts = amountsListed(room, kind);
  const { fields } = room.c.kinds[kind]!;
  return amounts.length === 0
    ? names
    : [...names.filter((name) => fields[name]?.ty.t !== "money"), ...amounts];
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
        const source = homeOf(room, kind);
        const near = source !== undefined && source.space === homeOf(room, about.kind)?.space;
        return {
          id: `${LINKED}${kind}.${field.name}`,
          kind,
          label: fields.length > 1 ? `${many}: ${labelOf(field.name, field.d as never)}` : many,
          ...withStage(room, { kind, show: linkedColumns(room, kind, field.name) }),
          views: ["rows"],
          linked: { field: field.name, to: about.id },
          ...(near ? {} : { from: source?.name ?? many }),
          auto: true,
          size: SHORT_PAGE,
          withAdd: true,
        };
      });
  });

export const paused = (room: Room, kind: string) => {
  const home = homeOf(room, kind);
  return home !== undefined && room.company.paused.has(home.space);
};

/** Whether this record is at a step where its parts can't change either. */
export const shutsParts = (c: C, { kind, stage, closed }: RawRow) =>
  closed !== undefined || (stage !== null && c.kinds[kind]!.d.stages?.[stage]?.locks === true);

export const rowView = (
  room: Room,
  row: RawRow,
  names: ReadonlyArray<string>,
  can: ReadonlyArray<AvalonEngineDoable>,
  lookup: Lookup,
  locked = false,
): AvalonEngineRow => {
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

export const readLookup = Effect.fnUntraced(function* (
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
    locale: localeOf(room.details?.country),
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

export type PageInput = {
  readonly space: string;
  readonly screen?: string | undefined;
  readonly record?: string | undefined;
  readonly oneTab?: boolean | undefined;
};
/** Finds the Space, the record and the screen, or nothing when any of them isn't this person's. */
export const openPage = Effect.fnUntraced(function* (room: Room, input: PageInput) {
  const asked = room.outlines.find((outline) => outline.space === input.space);
  if (asked === undefined || cardOf(room, asked) === undefined) return;
  if (input.record === undefined) {
    const screen = screenFor(room, asked, input);
    return screen === undefined
      ? undefined
      : { outline: asked, screen, about: undefined, held: blocksOf(room, asked, screen) };
  }
  const about = yield* room.store.record(room.org, room.who, input.record);
  if (about === undefined) return;
  // A record opened from another Space keeps the page its own Space wrote for it.
  const home = homeOf(room, about.kind) ?? asked;
  const outline = screenFor(room, asked, input, about) === undefined ? home : asked;
  if (cardOf(room, outline) === undefined) return;
  const own = screenFor(room, outline, input, about);
  // Without a page of its own it is named by its kind, and a list may stand under that name.
  const held = own === undefined ? [] : blocksOf(room, outline, own);
  return { outline, screen: own ?? about.kind, about, held };
});

/** Every record of a kind this person can open. */
export const pickSpec = (room: Room, kind: string): ListSpec | undefined =>
  !Object.hasOwn(room.c.kinds, kind) || !room.rights.opens(kind)
    ? undefined
    : {
        id: `${PICK}${kind}`,
        kind,
        label: kindWords(kind, room.c.kinds[kind]!.d as never).many,
        ...withStage(room, { kind, show: plainColumns(room, kind) }),
        views: ["rows"],
        size: FIRST_PAGE,
        withAdd: true,
      };

/** Record actions carry the whole form. A linked list needn't send it again, even on refresh. */
export const listsFor = (
  room: Room,
  { outline, about, held }: NonNullable<Effect.Success<ReturnType<typeof openPage>>>,
) => {
  const buttons = held.flatMap(({ block }) => block.buttons ?? []);
  const listedForm = (spec: ListSpec) =>
    about && spec.linked && buttons.includes(`add ${spec.kind}`)
      ? { ...spec, withAdd: false }
      : spec;
  const written = held.flatMap((one) => specOf(room, outline, one, about) ?? []).map(listedForm);
  const linked = about === undefined ? [] : linkedSpecs(room, about, written).map(listedForm);
  return { buttons, written, linked };
};

export const listSpec = Effect.fnUntraced(function* (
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
  const { written, linked } = listsFor(room, opened);
  const spec = [...written, ...linked].find((one) => one.id === input.block);
  return spec && { spec, about: opened.about };
});

/** What the Space of this kind is called while it is paused. Only whoever knows of the kind is told. */
export const isPausedFor = (company: Company, who: Who, kind: string) => {
  if (!knows(company.c, who, kind)) return undefined;
  const home = outlinesFor(company).find((outline) => outline.kinds.includes(kind));
  return home !== undefined && company.paused.has(home.space) ? home.name : undefined;
};

/** How one list is drawn for this reader: only what they may read, grouped and dated by what works. */
type Shown = {
  readonly show: ReadonlyArray<string>;
  readonly views: ReadonlyArray<"rows" | "board" | "calendar">;
  /** What the Space itself groups and places it by. */
  readonly by?: string | undefined;
  readonly on?: string | undefined;
  /** What a reader could lay it out by instead: read with it, never said to be the Space's own. */
  readonly boardBy?: string | undefined;
  readonly calendarOn?: string | undefined;
  readonly group?: string | undefined;
  /** Its read ran past the limit, so it holds no answer. */
  readonly stopped?: boolean | undefined;
};

export const canSet = ({ c, rights }: Room, kindName: string, name: string) => {
  const kind = c.kinds[kindName]!;
  return name === "stage"
    ? Object.keys(kind.d.moves ?? {}).some((move) => rights.may(kindName, move))
    : ["choice", "person", "link"].includes(typeIn(kind, name)?.t ?? "") &&
        columnOf(c, rights, kindName, name).editable;
};

export const readsIn =
  ({ c, rights }: Room, kindName: string) =>
  (name: string | undefined): name is string =>
    name !== undefined &&
    typeIn(c.kinds[kindName]!, name) !== undefined &&
    rights.reads(kindName, name);

/** The one way a list's answer becomes what a screen shows, on a page or as a view of its own. */
export const listBlock = (
  room: Room,
  spec: ListSpec,
  about: RawRow | undefined,
  shown: Shown,
  answer: ListAnswer,
) => {
  const { c, rights } = room;
  const kind = c.kinds[spec.kind]!;
  const reads = readsIn(room, spec.kind);
  const { show, views, by, on, group } = shown;
  const board = shown.boardBy ?? by;
  const calendar = shown.calendarOn ?? on;
  const lasting = calendar === undefined ? undefined : kind.fields[calendar]?.d.lasts;
  const lasts = reads(lasting) ? lasting : undefined;
  const facts = factsOf(c, rights, spec.kind);
  const until = (name: string | undefined) =>
    name === undefined ? undefined : untilOf(kind, rights, spec.kind, name);
  const cells = [
    ...new Set(
      [
        ...show,
        ...factCells(facts),
        board,
        calendar,
        lasts,
        group,
        ...[...show, calendar].map(until),
      ].filter((name) => name !== undefined),
    ),
  ];
  const total = reads(spec.list?.total) ? spec.list.total : undefined;
  const parentLocked =
    kind.part !== undefined && about?.kind === kind.part.to && shutsParts(c, about);
  const draw = (lookup: Lookup): AvalonEngineListBlock => {
    const asking = { ...askingOf(room), lookup };
    const add = spec.withAdd ? addDoable(asking, spec.kind, about) : undefined;
    const can: ReadonlyArray<AvalonEngineDoable> = paused(room, spec.kind)
      ? []
      : [
          ...(add === undefined ? [] : [add]),
          ...(answer.count === 0 ? [] : recordDoables(asking, spec.kind, { edits: show })),
        ];
    const totalCell = (value: Raw | undefined) =>
      total === undefined || value === undefined
        ? {}
        : { total: cellOf(typeIn(kind, total)!, value, null, lookup) };
    const many = manyOf(room, spec.kind);
    return {
      _tag: "list",
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      views: views.length === 0 ? ["rows"] : views,
      columns: [...new Set([...show, by, group].filter((name) => name !== undefined))].map(
        (name) => ({
          ...columnOf(c, rights, spec.kind, name),
          // Its lanes are headed by every stage there is.
          ...(name !== "stage" || spec.quiet === undefined || by === name || group === name
            ? {}
            : { quiet: spec.quiet }),
        }),
      ),
      ...(by === undefined ? {} : { by }),
      ...(on === undefined ? {} : { on }),
      ...(lasts === undefined ? {} : { lasts }),
      can,
      ...(Object.keys(facts).length === 0 ? {} : { facts }),
      rows: answer.rows.map((row) => rowView(room, row, cells, can, lookup, parentLocked)),
      count: answer.count,
      ...totalCell(answer.total),
      ...(total === undefined || !show.includes(total) ? {} : { totals: total }),
      ...(answer.groups && group !== undefined
        ? {
            groups: groupsOf(c, spec.kind, group, answer.groups, lookup).map(
              ({ total: sum, ...one }) => ({ ...one, ...totalCell(sum) }),
            ),
          }
        : {}),
      ...(answer.next === undefined ? {} : { next: answer.next }),
      ...(shown.stopped ? { stopped: AVALON_READ_STOPPED } : {}),
      empty: shown.stopped
        ? AVALON_READ_STOPPED
        : spec.list?.where === undefined && spec.behind === undefined
          ? `No ${many} yet.`
          : `No ${many} here now.`,
      ...(spec.from === undefined ? {} : { from: spec.from }),
      ...(spec.insteadOf === undefined ? {} : { insteadOf: spec.insteadOf }),
      ...(spec.list && isHistory(c, spec.list) ? { past: true as const } : {}),
      ...(spec.later && answer.count > 0 ? { later: true as const } : {}),
    };
  };
  const grouped: Grouped | undefined =
    group === undefined
      ? undefined
      : { type: typeIn(kind, group)!, values: (answer.groups ?? []).map((one) => one.value) };
  return {
    rows: answer.rows,
    count: answer.count,
    stopped: shown.stopped === true,
    grouped,
    draw,
  };
};
export const manyOf = (room: Room, kind: string) =>
  kindWords(kind, room.c.kinds[kind]!.d as never).many.toLowerCase();
