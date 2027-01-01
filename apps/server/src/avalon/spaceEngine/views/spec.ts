import type {
  AvalonEngineViewChoice,
  AvalonEngineViewFilter,
  AvalonEngineViewMode,
} from "@t3tools/contracts/avalonEngineViews";
import * as Effect from "effect/Effect";

import type { CKind } from "../lang.ts";
import { behindSpec } from "../service/behind.ts";
import {
  canSet,
  listBlock,
  listSpec,
  manyOf,
  readLookup,
  readsIn,
  type ListSpec,
  type Room,
} from "../service/lists.ts";
import { factsOf, isLong, typeIn } from "../service/shapes.ts";
import type { ListAnswer, RawRow } from "../types.ts";

/** A list as a page has it, with every way this reader could lay it out. */
export type ResolvedListSpec = Omit<ListSpec, "views"> & {
  readonly views: ReadonlyArray<AvalonEngineViewMode>;
  readonly many: string;
  readonly boardBy?: string | undefined;
  readonly calendarOn?: string | undefined;
  readonly about?: RawRow | undefined;
};

const ALL_MODES: ReadonlyArray<AvalonEngineViewMode> = ["rows", "board", "calendar", "table"];
const GROUPABLE = new Set(["choice", "person", "link", "bool", "date"]);

export const resolveListSpec = Effect.fn("SpaceViews.resolveListSpec")(function* (
  room: Room,
  input: Parameters<typeof listSpec>[1],
) {
  const behind = behindSpec(room, input);
  const found = behind ? { spec: behind, about: undefined } : yield* listSpec(room, input);
  if (found === undefined) return undefined;
  const { about, spec } = found;
  const { c, rights } = room;
  const kind = c.kinds[spec.kind]!;
  const reads = readsIn(room, spec.kind);
  const settable = (name: string) => canSet(room, spec.kind, name);
  const show = spec.show.filter((name) => reads(name) && name !== spec.linked?.field);
  const boardBy =
    reads(spec.by) && settable(spec.by)
      ? spec.by
      : reads("stage") && settable("stage")
        ? "stage"
        : show.find(settable);
  const facts = factsOf(c, rights, spec.kind);
  const isDate = (name: string | undefined): name is string =>
    reads(name) && typeIn(kind, name)?.t === "date";
  const calendarOn = [spec.on, facts.due, ...show].find(isDate);
  const allowed = (mode: AvalonEngineViewMode) =>
    mode === "rows" ||
    mode === "table" ||
    (mode === "board" ? boardBy !== undefined : calendarOn !== undefined);
  const declared = ALL_MODES.filter((mode) => spec.views.includes(mode)).toSorted(
    (a, b) => spec.views.indexOf(a) - spec.views.indexOf(b),
  );
  return {
    ...spec,
    about,
    by: spec.by === boardBy ? spec.by : undefined,
    on: spec.on === calendarOn ? spec.on : undefined,
    show,
    views: [...new Set([...declared, ...ALL_MODES])].filter(allowed),
    boardBy,
    calendarOn,
    many: manyOf(room, spec.kind),
  } satisfies ResolvedListSpec;
});

/** Whether a list of this kind can be put in order by it at all. */
export const sortsBy = (kind: CKind, name: string): boolean => {
  const ty = typeIn(kind, name);
  if (!ty || isLong(kind, name)) return false;
  // Sorting by linked ids leaks which records share a link this person can't open.
  // Amounts in several currencies have no one size to put them in order by.
  if (ty.t === "money" && ty.cur === "each") return false;
  return !["link", "links", "file", "files", "people", "texts"].includes(ty.t);
};
const sortable = (room: Room, kind: string, name: string) =>
  room.rights.reads(kind, name) && sortsBy(room.c.kinds[kind]!, name);

export const groupsBy = (kind: CKind, name: string) => GROUPABLE.has(typeIn(kind, name)?.t ?? "");
const groupable = (room: Room, kind: string, name: string) =>
  room.rights.reads(kind, name) && groupsBy(room.c.kinds[kind]!, name);

/**
 * Checks whether every field and linked record id in a query or saved view is readable by this
 * viewer. Returns false rather than throwing so saved views referencing hidden fields can be hidden.
 */
export const viewAllowed = Effect.fn("SpaceViews.viewAllowed")(function* (
  room: Room,
  spec: ResolvedListSpec,
  ask: {
    readonly filters?: ReadonlyArray<AvalonEngineViewFilter> | undefined;
    readonly sort?: { readonly name: string; readonly down: boolean } | undefined;
    readonly group?: string | null | undefined;
    readonly view?: AvalonEngineViewMode | undefined;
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
    const open = yield* room.store.titles(room.org, room.who, linkIds);
    if (linkIds.some((id) => !open.has(id))) return false;
  }
  return true;
});

/** Drops any part of a kept preference that this viewer can no longer use after role/schema changes. */
export const sanitizeChoice = (
  room: Room,
  spec: ResolvedListSpec,
  choice: AvalonEngineViewChoice,
  validViewIds: ReadonlySet<string>,
): AvalonEngineViewChoice => {
  const out: {
    viewId?: string | null;
    view?: AvalonEngineViewMode;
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

/** A view's rows, counts and groups, drawn as a page would. */
export const drawViewListBlock = Effect.fn("SpaceViews.drawBlock")(function* (
  room: Room,
  spec: ResolvedListSpec,
  answer: ListAnswer,
  group: string | undefined,
) {
  const views = spec.views.filter((one) => one !== "table");
  const drawn = listBlock(room, spec, spec.about, { ...spec, views, group }, answer);
  return drawn.draw(yield* readLookup(room, drawn.rows, [drawn.grouped]));
});
