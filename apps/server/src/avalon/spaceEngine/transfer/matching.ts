import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { fold, matchName, type NameMatch } from "../../work/nameMatch.ts";
import type { C, CKind } from "../lang.ts";
import { alikeText } from "../reader.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { columnOf, readCatalog, tableOf } from "../store/catalog.ts";
import { openViewer } from "../store/viewer.ts";
import type { Raw, RawRow } from "../types.ts";
import { isTooLong } from "./csv.ts";

const keyOf = (values: ReadonlyArray<unknown>) => JSON.stringify(values);

export type Named = { readonly id: string; readonly key: string; readonly name: string };

export const loadPeople = Effect.fn("SpaceTransfer.people")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Named>`
    SELECT person_id AS id, handle AS key, display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL ORDER BY display_name, person_id`;
});

/** Every record of a kind this person can open, with the name it goes by. */
export const loadNames = Effect.fn("SpaceTransfer.names")(function* (
  asker: SpaceAsker,
  c: C,
  kindName: string,
) {
  if (c.kinds[kindName]!.title.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const ids = yield* sql<{ id: string }>`SELECT i.id FROM avalon_engine_ids i
    JOIN avalon_engine_kinds k ON k.kind = i.kind
    WHERE i.org_id = ${asker.orgId} AND k.org_id = ${asker.orgId} AND k.name = ${kindName}
    ORDER BY i.rid`;
  const own = yield* asker.store.titles(
    asker.org,
    asker.who,
    ids.map((one) => one.id),
  );
  return [...own].flatMap(([id, name]): ReadonlyArray<Named> =>
    name === "" ? [] : [{ id, key: id, name }],
  );
});

const FEW = 5;
/** How many names may be compared letter by letter in one check, across every column. */
export type Effort = { left: number; missed: boolean };

const figuresIn = (text: string): ReadonlyArray<string> => fold(text).match(/\p{N}+/gu) ?? [];
/** "Drill 13" is no slip for "Drill 12": the figures in a name have to be in the one it is read as. */
export const sameFigures = <T extends { readonly name: string }>(
  typed: string,
  match: NameMatch<T>,
): NameMatch<T> => {
  const wanted = figuresIn(typed);
  if (wanted.length === 0 || match._tag === "none") return match;
  const all = match._tag === "found" ? [match.item] : match.items;
  const items = all.filter(({ name }) => {
    const has = figuresIn(name);
    return wanted.every((one) => has.includes(one));
  });
  if (items.length === 0) return { _tag: "none", nearest: all.slice(0, FEW) };
  return items.length === 1 ? { _tag: "found", item: items[0]! } : { _tag: "ambiguous", items };
};

/**
 * Finds a typed name among many. A name written just as stored is found at once; anything else is
 * compared with every name, until `effort` runs out. After that only the same words match, as the
 * whole name or one whole part of it.
 */
export const nameFinder = <T extends Named>(given: ReadonlyArray<T>, effort: Effort) => {
  const names = given.map((one) => ({ ...one, folded: fold(one.name) }));
  const byId = new Map(names.map((one) => [one.id, one]));
  const exact = Map.groupBy(names, (one) => one.name.trim());
  const same = Map.groupBy(names, (one) => one.folded);
  /** Records whose name is several things, "23-4277 · Hotel boiler", under each one that is theirs. */
  let parts: Map<string, Array<T>> | undefined;
  const byPart = (text: string) => {
    if (parts === undefined) {
      parts = new Map();
      for (const one of names) {
        const own = one.name.split(" · ");
        if (own.length === 1) continue;
        for (const part of new Set(own.map(fold))) {
          const had = parts.get(part);
          if (had) had.push(one);
          else parts.set(part, [one]);
        }
      }
    }
    return text === "" ? undefined : parts.get(text);
  };
  const known = new Map<string, NameMatch<T>>();
  const look = (typed: string): NameMatch<T> => {
    const at = byId.get(typed);
    if (at) return { _tag: "found", item: at };
    const written = exact.get(typed);
    if (written?.length === 1) return { _tag: "found", item: written[0]! };
    if (effort.left > 0 && !isTooLong(typed)) {
      effort.left -= names.length;
      return sameFigures(typed, matchName(typed, names));
    }
    const alike = same.get(fold(typed)) ?? byPart(fold(typed)) ?? [];
    if (alike.length === 1) return { _tag: "found", item: alike[0]! };
    if (alike.length > 1) return { _tag: "ambiguous", items: alike };
    effort.missed ||= !isTooLong(typed);
    return { _tag: "none", nearest: [] };
  };
  return {
    /** All of them, where they are few enough to offer. */
    few: names.length <= FEW ? names : [],
    id: (id: string) => byId.get(id),
    match: (typed: string) => {
      const text = typed.trim();
      let had = known.get(text);
      if (!had) known.set(text, (had = look(text)));
      return had;
    },
  };
};

/**
 * The currency each of these records keeps, or the one its links lead to, link by link, exactly as
 * the engine works it out: an amount is read in no other.
 */
export const currenciesAlong = Effect.fn("SpaceTransfer.currencies")(function* (
  orgId: string,
  c: C,
  kindName: string,
  links: ReadonlyArray<string>,
  ids: ReadonlyArray<string>,
) {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  let table = catalog.get(kindName);
  let kind = c.kinds[kindName];
  if (!table) return out;
  let from = `avalon_engine_ids i JOIN ${tableOf(table.kind)} t0 ON t0.rid = i.rid`;
  for (const [at, link] of links.entries()) {
    const type = kind?.fields[link]?.ty;
    const column = table.live.get(link);
    if (type?.t !== "link" || !column) return out;
    table = catalog.get(type.to);
    kind = c.kinds[type.to];
    if (!table) return out;
    from += ` JOIN ${tableOf(table.kind)} t${at + 1} ON t${at + 1}.rid = t${at}.${columnOf(column.field)}`;
  }
  const rows = yield* sql.unsafe<{ id: string; cur: string }>(
    `SELECT i.id, t${links.length}.cur AS cur FROM ${from}
     WHERE i.org_id = ? AND i.id IN (SELECT value FROM json_each(?))`,
    [orgId, keyOf(ids)],
  );
  for (const { id, cur } of rows) out.set(id, cur);
  return out;
});

/**
 * Which of these numbers records here already have, of those that show this person theirs. They are
 * looked up together: told one by one, a file imported twice would take the engine minutes.
 */
export const numbersHere = Effect.fn("SpaceTransfer.numbers")(function* (
  asker: SpaceAsker,
  kindName: string,
  field: string,
  numbers: ReadonlyArray<string>,
) {
  const viewer = yield* openViewer(asker, yield* asker.store.company(asker.org));
  const q = viewer.query();
  const a = q.alias();
  const gate = viewer.gate(q, kindName, a, field, true);
  if (gate === false || numbers.length === 0) return new Set<string>();
  const wanted = new Set(numbers.map(alikeText));
  const at = `${a}.${viewer.names.column(kindName, field)}`;
  const held = yield* viewer.run<{ text: string }>(
    q.done(`SELECT ${at} AS text FROM ${viewer.names.table(kindName)} ${a}
      WHERE ${at} IS NOT NULL AND ${viewer.seen(q, kindName, a, true)}
        ${gate === undefined ? "" : `AND ${gate}`}`),
  );
  return new Set(held.map(({ text }) => alikeText(text)).filter((alike) => wanted.has(alike)));
});

const EASY = ["link", "text", "date", "person", "choice"];
const SOME = 400;
const PAGE_SIZE = 200;

/** A value as the engine compares it, or undefined when only the engine can say. */
const plain = (value: unknown) => {
  if (value === undefined || value === null) return null;
  if (typeof value === "object" && "minor" in value) return value.minor as number;
  return value;
};
const heldAs = (value: Raw | undefined) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (Object.values(value)[0] ?? 0)
    : (value ?? null);

/**
 * Records already here holding the same in all of `fields`, for each row that fills them in. It only
 * spares the engine: what it can't look up, the rules still answer when the rows are tried.
 */
export const loadSame = Effect.fn("SpaceTransfer.same")(function* (
  asker: SpaceAsker,
  kind: CKind,
  fields: ReadonlyArray<string>,
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
) {
  const rowKey = (values: Readonly<Record<string, unknown>>) =>
    keyOf(fields.map((field) => plain(values[field])));
  const by = fields
    .filter((field) => EASY.includes(kind.fields[field]?.ty.t ?? ""))
    .toSorted((a, b) => EASY.indexOf(kind.fields[a]!.ty.t) - EASY.indexOf(kind.fields[b]!.ty.t))[0];
  const found = new Map<string, Array<RawRow>>();
  if (by !== undefined) {
    const wanted = new Set(rows.map(rowKey));
    const values = [
      ...new Set(rows.flatMap((one) => (typeof one[by] === "string" ? [one[by]] : []))),
    ];
    for (let at = 0; at < values.length; at += SOME) {
      let cursor: string | undefined;
      do {
        const page = yield* asker.store.list(asker.org, asker.who, {
          kind: kind.name,
          size: PAGE_SIZE,
          filters: [{ name: by, is: values.slice(at, at + SOME) }],
          ...(cursor === undefined ? {} : { cursor }),
        });
        for (const row of page?.rows ?? []) {
          const key = keyOf(fields.map((field) => heldAs(row.cells[field])));
          if (!wanted.has(key)) continue;
          const had = found.get(key);
          if (had) had.push(row);
          else found.set(key, [row]);
        }
        cursor = page?.next;
      } while (cursor !== undefined);
    }
  }
  return (values: Readonly<Record<string, unknown>>) => found.get(rowKey(values)) ?? [];
});
