// What a new record's form starts with from records there already are, read once for a whole page.
import * as Effect from "effect/Effect";

import { isStopped } from "../settled.ts";
import type { RawRow } from "../types.ts";
import { askingOf, readLookup, type Grouped, type Room } from "./lists.ts";
import {
  lastKey,
  lastWanted,
  onlyWanted,
  pointedAt,
  standing,
  titleOf,
  type FormStarts,
  type Lookup,
} from "./shapes.ts";

/** Records added in one minute have the same time, and come oldest first. */
const SAME_MINUTE = 10;
type Reading = Parameters<typeof askingOf>[0] & Pick<Room, "store" | "org">;

/**
 * Everything here is read as the person who asks, so what a form starts with is always theirs to
 * open. What is only one for them may be one of many: that is never said.
 */
export const formStarts = Effect.fn("SpacePages.formStarts")(function* (
  room: Reading,
  kinds: ReadonlyArray<string>,
  about: RawRow | undefined,
  /** Kinds this page already shows several of. */
  several: ReadonlySet<string> = new Set(),
) {
  const { c, rights, store, org, who, today } = room;
  const added = [...new Set(kinds)].filter((kind) => rights.may(kind, "add"));
  const held = new Map<string, RawRow>();
  if (about !== undefined)
    for (const id of new Set(added.flatMap((kind) => pointedAt(room, kind, about)))) {
      const row = id === about.id ? about : yield* store.record(org, who, id);
      if (row !== undefined) held.set(id, row);
    }
  const only = new Map<string, RawRow>();
  for (const kind of new Set(added.flatMap((one) => onlyWanted(room, one, about)))) {
    if (several.has(kind)) continue;
    const read = yield* store
      .list(org, who, { kind, size: 1 })
      .pipe(Effect.catchIf(isStopped, () => Effect.undefined));
    const [row] = read?.rows ?? [];
    if (read?.count !== 1 || row === undefined) continue;
    // One that is done with is no start for something new, where another can be added.
    const isDone = standing(c, row, who.id, room.now ?? `${today}T00:00`).done === true;
    if (!isDone || !rights.may(kind, "add")) only.set(kind, row);
  }
  const last = new Map<string, RawRow>();
  const starts: FormStarts = { only, held, last };
  const none = new Map<string, never>();
  const lookup: Lookup = { titles: none, people: none, files: none, home: room.home, starts };
  for (const kind of added) {
    const linked = lastWanted({ ...askingOf(room), lookup }, kind, about);
    if (linked === undefined) continue;
    const read = yield* store
      .list(org, who, {
        kind,
        linked,
        sort: { name: "added_at", down: true },
        size: SAME_MINUTE,
      })
      .pipe(Effect.catchIf(isStopped, () => Effect.undefined));
    const newest = read?.rows[0]?.cells.added_at;
    const row = read?.rows.findLast((one) => one.cells.added_at === newest);
    if (row !== undefined) last.set(lastKey(kind, linked.to), row);
  }
  const rows = [...held.values(), ...only.values()];
  const ids = [...new Set(rows.map((row) => row.id))];
  return { starts, rows, titles: yield* store.titles(org, who, ids) };
});

/** Names for the ids on a page, and for all that its forms for these kinds start with. */
export const formLookup = Effect.fnUntraced(function* (
  room: Room,
  rows: ReadonlyArray<RawRow>,
  grouped: ReadonlyArray<Grouped | undefined>,
  kinds: ReadonlyArray<string>,
  about: RawRow | undefined,
  several?: ReadonlySet<string>,
) {
  const { starts, rows: from, titles } = yield* formStarts(room, kinds, about, several);
  const found = yield* readLookup(room, [...rows, ...from], grouped);
  const named = { ...found, starts, titles: new Map([...found.titles, ...titles]) };
  // A new record's form names the record its page is about, which no row may point at yet.
  if (about !== undefined) named.titles.set(about.id, titleOf(room.c, about, found));
  return named;
});
