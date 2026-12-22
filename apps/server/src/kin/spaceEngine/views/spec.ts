import {
  KIN_DEFAULT_HOME_CURRENCY,
  type KinEngineDoable,
  type KinEngineListBlock,
  type KinEngineRow,
  type KinEngineViewChoice,
  type KinEngineViewFilter,
  type KinEngineViewMode,
  type KinEngineViewSpec,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { ANY, type C, type CList } from "../lang.ts";
import { outlinesFor, type SpaceOutline } from "../service/compose.ts";
import { rightsOf, type Rights } from "../service/rights.ts";
import {
  addDoable,
  cellOf,
  columnOf,
  factCells,
  factsOf,
  fitting,
  isLong,
  isPast,
  mentioned,
  nameOf,
  PRIVATE,
  recordDoables,
  standing,
  titleOf,
  typeIn,
  valueType,
  type Lookup,
} from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords, labelOf, readable } from "../service/words.ts";
import type { Company, ListAnswer, Raw, RawRow } from "../types.ts";

type BlockDef = {
  readonly list?: string;
  readonly show?: ReadonlyArray<string>;
  readonly as?: ReadonlyArray<string> | string;
  readonly by?: string;
  readonly on?: string;
  readonly words?: unknown;
  readonly instead_of?: string;
};

export interface ResolvedListSpec {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly many: string;
  readonly show: ReadonlyArray<string>;
  readonly views: ReadonlyArray<KinEngineViewMode>;
  readonly boardBy?: string | undefined;
  readonly calendarOn?: string | undefined;
  readonly list?: CList | undefined;
  readonly linked?: { readonly field: string; readonly to: string } | undefined;
  readonly from?: string | undefined;
  readonly insteadOf?: string | undefined;
  readonly size: number;
  readonly withAdd: boolean;
  readonly about?: RawRow | undefined;
}

export interface ViewRoom {
  readonly asker: SpaceAsker;
  readonly company: Company;
  readonly c: C;
  readonly outlines: ReadonlyArray<SpaceOutline>;
  readonly rights: Rights;
  readonly home: string;
}

const FIRST_PAGE = 40;
const SHORT_PAGE = 10;
const PICK = "pick.";
const LINKED = "linked.";
const ALL_MODES: ReadonlyArray<KinEngineViewMode> = ["rows", "board", "calendar", "table"];
const GROUPABLE = new Set(["choice", "person", "link", "bool", "date"]);
const NOT_SHOWN = "private";

export const openViewRoom = Effect.fn("SpaceViews.openRoom")(function* (asker: SpaceAsker) {
  const company = yield* asker.store.company(asker.org);
  const outlines = outlinesFor(company);
  const rights = rightsOf(company.c, asker.who);
  const home = asker.home ?? KIN_DEFAULT_HOME_CURRENCY;
  return { asker, company, c: company.c, outlines, rights, home } satisfies ViewRoom;
});

const homeOf = (room: ViewRoom, kind: string) =>
  room.outlines.find((outline) => outline.kinds.includes(kind));

const pausedFor = (room: ViewRoom, kind: string) => {
  const home = homeOf(room, kind);
  return home !== undefined && room.company.paused.has(home.space);
};

const blocksOf = (room: ViewRoom, outline: SpaceOutline, screen: string) =>
  Object.entries(outline.screens[screen] ?? {}).flatMap(([name, held]) => {
    if (typeof held !== "object" || held === null) return [];
    const block = held as BlockDef;
    const id = `${screen}.${name}`;
    const list = room.c.lists.find((one) => one.id === `${outline.space}__${id}`);
    if (block.list !== undefined && (list === undefined || !room.rights.list(list))) return [];
    return [{ id, name, block, list }];
  });

const linksTo = (room: ViewRoom, kind: string, to: string) =>
  Object.values(room.c.kinds[kind]!.fields).filter(
    (field) =>
      (field.ty.t === "link" || field.ty.t === "links") &&
      (field.ty.to === to || field.ty.to === ANY),
  );

const plainColumns = (room: ViewRoom, kind: string, without?: string) => {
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

const hasCard = (room: ViewRoom, outline: SpaceOutline) =>
  room.asker.who.owner || outline.kinds.some((kind) => room.rights.opens(kind));

const screenFor = (
  outline: SpaceOutline,
  asked: string | undefined,
  about?: RawRow,
): string | undefined => {
  if (about !== undefined)
    return Object.entries(outline.screens).find(([, screen]) => screen.of === about.kind)?.[0];
  const name =
    asked ?? Object.keys(outline.screens).find((one) => outline.screens[one]!.of === undefined);
  return name !== undefined && outline.screens[name]?.of === undefined ? name : undefined;
};

const enrichSpec = (
  room: ViewRoom,
  raw: {
    readonly id: string;
    readonly kind: string;
    readonly label: string;
    readonly show: ReadonlyArray<string>;
    readonly views: ReadonlyArray<string>;
    readonly by?: string | undefined;
    readonly on?: string | undefined;
    readonly list?: CList | undefined;
    readonly linked?: { readonly field: string; readonly to: string } | undefined;
    readonly from?: string | undefined;
    readonly insteadOf?: string | undefined;
    readonly size: number;
    readonly withAdd: boolean;
    readonly about?: RawRow | undefined;
  },
): ResolvedListSpec => {
  const { c, rights } = room;
  const kind = c.kinds[raw.kind]!;
  const reads = (name: string | undefined): name is string =>
    name !== undefined && typeIn(kind, name) !== undefined && rights.reads(raw.kind, name);
  const show = raw.show.filter((name) => reads(name) && name !== raw.linked?.field);
  const settable = (name: string): boolean => {
    const ty = typeIn(kind, name);
    if (!ty) return false;
    if (name === "stage")
      return Object.keys(kind.d.moves ?? {}).some((move) => rights.may(raw.kind, move));
    return (
      (ty.t === "choice" || ty.t === "person" || ty.t === "link") &&
      columnOf(c, rights, raw.kind, name).editable
    );
  };
  const boardBy =
    reads(raw.by) && settable(raw.by)
      ? raw.by
      : reads("stage") && settable("stage")
        ? "stage"
        : show.find((name) => settable(name));
  const facts = factsOf(c, rights, raw.kind);
  const isDate = (name: string | undefined): name is string =>
    reads(name) && typeIn(kind, name)?.t === "date";
  const calendarOn = isDate(raw.on)
    ? raw.on
    : isDate(facts.due)
      ? facts.due
      : show.find((name) => isDate(name));
  const allowed = (mode: KinEngineViewMode) =>
    mode === "rows" ||
    mode === "table" ||
    (mode === "board" && boardBy !== undefined) ||
    (mode === "calendar" && calendarOn !== undefined);
  const declared = raw.views.filter(
    (mode): mode is KinEngineViewMode =>
      ALL_MODES.includes(mode as KinEngineViewMode) && allowed(mode as KinEngineViewMode),
  );
  const views = [...new Set([...declared, ...ALL_MODES.filter(allowed)])];
  return {
    ...raw,
    show,
    views: views.length === 0 ? ["rows"] : views,
    ...(boardBy === undefined ? {} : { boardBy }),
    ...(calendarOn === undefined ? {} : { calendarOn }),
    many: kindWords(raw.kind, kind.d as never).many.toLowerCase(),
  };
};

export const resolveListSpec = Effect.fn("SpaceViews.resolveListSpec")(function* (
  room: ViewRoom,
  input: {
    readonly space: string;
    readonly screen: string;
    readonly record?: string | undefined;
    readonly block: string;
  },
) {
  if (input.block.startsWith(PICK)) {
    const kind = input.block.slice(PICK.length);
    const outline = room.outlines.find((one) => one.space === input.space);
    if (!outline || !Object.hasOwn(room.c.kinds, kind) || !room.rights.opens(kind))
      return undefined;
    return enrichSpec(room, {
      id: input.block,
      kind,
      label: kindWords(kind, room.c.kinds[kind]!.d as never).many,
      show: plainColumns(room, kind),
      views: ["rows"],
      size: FIRST_PAGE,
      withAdd: true,
    });
  }
  const asked = room.outlines.find((outline) => outline.space === input.space);
  if (!asked || !hasCard(room, asked)) return undefined;
  let outline = asked;
  let screen: string | undefined;
  let about: RawRow | undefined;
  if (input.record === undefined) {
    screen = screenFor(asked, input.screen);
    if (screen === undefined) return undefined;
  } else {
    about = yield* room.asker.store.record(room.asker.org, room.asker.who, input.record);
    if (about === undefined) return undefined;
    const home = homeOf(room, about.kind) ?? asked;
    outline = screenFor(asked, input.screen, about) === undefined ? home : asked;
    if (!hasCard(room, outline)) return undefined;
    screen = screenFor(outline, input.screen, about) ?? about.kind;
  }
  const held = blocksOf(room, outline, screen);
  const written = held.flatMap((one) => {
    if (one.list === undefined) return [];
    const field = about && linksTo(room, one.list.kind, about.kind)[0]?.name;
    if (field !== undefined && !room.rights.reads(one.list.kind, field)) return [];
    const words = room.c.kinds[one.list.kind]!;
    return [
      enrichSpec(room, {
        id: one.id,
        kind: one.list.kind,
        label:
          one.name === "all" && one.block.words === undefined
            ? kindWords(one.list.kind, words.d as never).many
            : labelOf(one.name, one.block),
        show: one.list.show,
        views: typeof one.block.as === "string" ? [one.block.as] : (one.block.as ?? ["rows"]),
        by: one.block.by,
        on: one.block.on,
        ...(one.block.instead_of === undefined
          ? {}
          : { insteadOf: `${one.id.slice(0, one.id.lastIndexOf("."))}.${one.block.instead_of}` }),
        list: one.list,
        ...(field === undefined ? {} : { linked: { field, to: about!.id } }),
        size: isPast(room.c, one.list) ? SHORT_PAGE : FIRST_PAGE,
        withAdd: about !== undefined,
        about,
      }),
    ];
  });
  const linked =
    about === undefined
      ? []
      : Object.keys(room.c.kinds).flatMap((kind) => {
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
              return enrichSpec(room, {
                id: `${LINKED}${kind}.${field.name}`,
                kind,
                label:
                  fields.length > 1 ? `${many}: ${labelOf(field.name, field.d as never)}` : many,
                show: plainColumns(room, kind, field.name),
                views: ["rows"],
                linked: { field: field.name, to: about.id },
                from: homeOf(room, kind)?.name ?? many,
                size: SHORT_PAGE,
                withAdd: true,
                about,
              });
            });
        });
  return [...written, ...linked].find((spec) => spec.id === input.block);
});

const sortable = (room: ViewRoom, kindName: string, name: string): boolean => {
  const kind = room.c.kinds[kindName]!;
  const ty = typeIn(kind, name);
  if (!ty || !room.rights.reads(kindName, name)) return false;
  if (isLong(kind, name)) return false;
  // Sorting by linked ids leaks which records share a link this person can't open.
  return !["link", "links", "file", "files", "people", "texts"].includes(ty.t);
};

const groupable = (room: ViewRoom, kindName: string, name: string): boolean => {
  const kind = room.c.kinds[kindName]!;
  const ty = typeIn(kind, name);
  return ty !== undefined && room.rights.reads(kindName, name) && GROUPABLE.has(ty.t);
};

/**
 * Checks whether every field and linked record id in a query or saved view is readable by this
 * viewer. Returns false rather than throwing so saved views referencing hidden fields can be hidden.
 */
export const viewAllowed = Effect.fn("SpaceViews.viewAllowed")(function* (
  room: ViewRoom,
  spec: ResolvedListSpec,
  ask: {
    readonly filters?: ReadonlyArray<KinEngineViewFilter> | undefined;
    readonly sort?: { readonly name: string; readonly down: boolean } | undefined;
    readonly group?: string | null | undefined;
    readonly view?: KinEngineViewMode | undefined;
  },
) {
  const kind = room.c.kinds[spec.kind]!;
  const reads = (name: string) =>
    typeIn(kind, name) !== undefined && room.rights.reads(spec.kind, name);
  if (ask.view !== undefined && !spec.views.includes(ask.view)) return false;
  if (ask.sort !== undefined && !sortable(room, spec.kind, ask.sort.name)) return false;
  if (typeof ask.group === "string" && !groupable(room, spec.kind, ask.group)) return false;
  const linkIds: Array<string> = [];
  for (const filter of ask.filters ?? []) {
    if (!reads(filter.name)) return false;
    const ty = typeIn(kind, filter.name)!;
    if (ty.t === "link" || ty.t === "links") {
      for (const value of filter.is ?? []) if (value !== null) linkIds.push(value);
    }
  }
  if (linkIds.length > 0) {
    const open = yield* room.asker.store.titles(room.asker.org, room.asker.who, linkIds);
    if (linkIds.some((id) => !open.has(id))) return false;
  }
  return true;
});

/** Drops any part of a kept preference that this viewer can no longer use after role/schema changes. */
export const sanitizeChoice = (
  room: ViewRoom,
  spec: ResolvedListSpec,
  choice: KinEngineViewChoice,
  validViewIds: ReadonlySet<string>,
): KinEngineViewChoice => {
  const out: {
    viewId?: string | null;
    view?: KinEngineViewMode;
    group?: string | null;
    sort?: { readonly name: string; readonly down: boolean } | null;
  } = {};
  if (choice.viewId === null || (choice.viewId !== undefined && validViewIds.has(choice.viewId)))
    out.viewId = choice.viewId;
  if (choice.view !== undefined && spec.views.includes(choice.view)) out.view = choice.view;
  if (
    choice.group === null ||
    (choice.group !== undefined && groupable(room, spec.kind, choice.group))
  )
    out.group = choice.group;
  if (
    choice.sort === null ||
    (choice.sort !== undefined && sortable(room, spec.kind, choice.sort.name))
  )
    out.sort = choice.sort;
  return out;
};

/** Draws a `KinEngineListBlock` from SQL rows, counts and groups, identical to `pageBuilder.ts`. */
export const drawViewListBlock = Effect.fn("SpaceViews.drawBlock")(function* (
  room: ViewRoom,
  spec: ResolvedListSpec,
  answer: ListAnswer,
  group: string | undefined,
) {
  const { c, rights, asker } = room;
  const kind = c.kinds[spec.kind]!;
  const reads = (name: string | undefined): name is string =>
    name !== undefined && typeIn(kind, name) !== undefined && rights.reads(spec.kind, name);
  const facts = factsOf(c, rights, spec.kind);
  const lasting = spec.calendarOn === undefined ? undefined : kind.fields[spec.calendarOn]?.d.lasts;
  const lasts = reads(lasting) ? lasting : undefined;
  const cells = [
    ...new Set([
      ...spec.show,
      ...factCells(facts),
      ...[spec.boardBy, spec.calendarOn, lasts, group].filter(
        (name): name is string => name !== undefined,
      ),
    ]),
  ];
  const { records, people } = mentioned(c, answer.rows);
  if (group !== undefined) {
    const ty = typeIn(kind, group);
    for (const one of answer.groups ?? []) {
      if (typeof one.value !== "string") continue;
      if (ty?.t === "link") records.add(one.value);
      if (ty?.t === "person") people.add(one.value);
    }
  }
  people.add(asker.who.id);
  const lookup: Lookup = {
    titles: yield* asker.store.titles(asker.org, asker.who, [...records]),
    people: yield* asker.people([...people]),
    home: room.home,
  };
  const asking = { c, rights, me: asker.who.id, today: asker.today, lookup };
  const add = spec.withAdd ? addDoable(asking, spec.kind, spec.about) : undefined;
  const can: ReadonlyArray<KinEngineDoable> = pausedFor(room, spec.kind)
    ? []
    : [
        ...(add === undefined ? [] : [add]),
        ...(answer.count === 0 ? [] : recordDoables(asking, spec.kind, { edits: spec.show })),
      ];
  const totalName = reads(spec.list?.total) ? spec.list!.total : undefined;
  const totalCell = (value: Raw | undefined) =>
    totalName === undefined || value === undefined
      ? {}
      : { total: cellOf(typeIn(kind, totalName)!, value, null, lookup) };
  const parentLocked =
    kind.part !== undefined &&
    spec.about?.kind === kind.part.to &&
    spec.about.stage !== null &&
    c.kinds[spec.about.kind]!.d.stages?.[spec.about.stage]?.locks === true;
  const columns = [
    ...new Set([
      ...spec.show,
      ...(spec.boardBy === undefined ? [] : [spec.boardBy]),
      ...(spec.calendarOn === undefined ? [] : [spec.calendarOn]),
      ...(group === undefined ? [] : [group]),
    ]),
  ].map((name) => columnOf(c, rights, spec.kind, name));
  const blockViews = spec.views.filter(
    (one): one is "rows" | "board" | "calendar" => one !== "table",
  );
  const rows: ReadonlyArray<KinEngineRow> = answer.rows.map((row) => {
    const rowCells = cells.filter((name) => row.cells[name] !== undefined);
    return {
      id: row.id,
      kind: row.kind,
      rev: row.rev,
      title: titleOf(c, row, lookup),
      cells: Object.fromEntries(
        rowCells.map((name) => [
          name,
          cellOf(typeIn(kind, name)!, row.cells[name], row.currency, lookup),
        ]),
      ),
      can: pausedFor(room, row.kind) ? [] : fitting(c, rights, row, can, parentLocked),
      ...(row.stage === null || rowCells.includes("stage") || !rights.reads(row.kind, "stage")
        ? {}
        : { stage: row.stage }),
      ...standing(c, row, asker.who.id, asker.now ?? `${asker.today}T00:00`),
    };
  });
  const block: KinEngineListBlock = {
    _tag: "list",
    id: spec.id,
    label: spec.label,
    kind: spec.kind,
    views: blockViews.length === 0 ? ["rows"] : blockViews,
    columns,
    ...(spec.boardBy === undefined ? {} : { by: spec.boardBy }),
    ...(spec.calendarOn === undefined ? {} : { on: spec.calendarOn }),
    ...(lasts === undefined ? {} : { lasts }),
    can,
    ...(Object.keys(facts).length === 0 ? {} : { facts }),
    rows,
    count: answer.count,
    ...totalCell(answer.total),
    ...(answer.groups && group !== undefined
      ? {
          groups: formatGroups(room, spec.kind, group, answer.groups, lookup).map(
            ({ total: sum, ...one }) => ({ ...one, ...totalCell(sum) }),
          ),
        }
      : {}),
    ...(answer.next === undefined ? {} : { next: answer.next }),
    empty: spec.list?.where === undefined ? `No ${spec.many} yet.` : `No ${spec.many} here now.`,
    ...(spec.from === undefined ? {} : { from: spec.from }),
    ...(spec.insteadOf === undefined ? {} : { insteadOf: spec.insteadOf }),
  };
  return block;
});

type GroupRow = NonNullable<ListAnswer["groups"]>[number];
type FormattedGroup = {
  readonly value: string;
  readonly label: string;
  readonly count: number;
  readonly total?: Raw;
};

function formatGroups(
  room: ViewRoom,
  kindName: string,
  name: string,
  groups: ReadonlyArray<GroupRow>,
  lookup: Lookup,
): ReadonlyArray<FormattedGroup> {
  const held = room.c.kinds[kindName]!;
  const type = typeIn(held, name)!;
  const shown = valueType(type, held, name);
  const options = shown._tag === "choice" ? shown.of : [];
  const out: Array<FormattedGroup> = [];
  let hidden = 0;
  for (const { value, count, total } of groups) {
    const id = value === null ? "" : String(value);
    if (type.t === "link" && id !== "" && !lookup.titles.has(id)) {
      hidden += count;
      continue;
    }
    const label =
      id === ""
        ? "None"
        : type.t === "bool"
          ? id === "true"
            ? "Yes"
            : "No"
          : type.t === "date"
            ? id
            : (lookup.titles.get(id) ??
              options.find((option) => option.id === id)?.label ??
              (type.t === "person" ? (lookup.people.get(id) ?? "Someone") : readable(id)));
    out.push({ value: id, label, count, ...(total === undefined ? {} : { total }) });
  }
  if (hidden > 0) out.push({ value: NOT_SHOWN, label: PRIVATE, count: hidden });
  if (type.t === "date") {
    return out.toSorted((a, b) =>
      a.value === "" ? 1 : b.value === "" ? -1 : a.value.localeCompare(b.value),
    );
  }
  const place = (one: FormattedGroup) => {
    if (one.value === "") return Number.MAX_SAFE_INTEGER;
    if (type.t === "bool") return one.value === "true" ? 0 : 1;
    const at = options.findIndex((option) => option.id === one.value);
    return at === -1 ? Number.MAX_SAFE_INTEGER - 1 : at;
  };
  return out.toSorted((a, b) => place(a) - place(b));
}

export type CleanViewSpec = KinEngineViewSpec;
