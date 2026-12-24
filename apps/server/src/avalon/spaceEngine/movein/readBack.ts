import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { momentIn } from "../compare/bringOver.ts";
import type { C } from "../lang.ts";
import { normalizeKey } from "../search/keys.ts";
import { type Catalog, tableOf } from "../store/catalog.ts";
import { columnsOf, fieldsOf } from "../store/load.ts";
import type { Raw } from "../types.ts";
import { insertMany } from "./bulk.ts";
import { isRef, type OldWorld, type Want } from "./readOld.ts";

export type Checked = { readonly checked: number; readonly wrong: ReadonlyArray<string> };

/** Nothing and an empty list say the same. */
const plain = (value: unknown): string =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0)
    ? "nothing"
    : JSON.stringify(value);

type There = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly rid: number;
  readonly held: Readonly<Record<string, Raw>>;
};

/**
 * Every record in the new tables against what the old rows say has to be there, both ways: a record,
 * a value, a link or a word nobody claims is as wrong as one that is missing.
 */
export const readBack = Effect.fn("SpaceMovein.readBack")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly c: C;
  readonly catalog: Catalog;
  readonly old: OldWorld;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, c, catalog, old } = input;
  const moment = momentIn(old.zone);
  const wrong: Array<string> = [...old.wrong];
  let checked = 0;

  /** The field of each kind of part that names what it belongs to. */
  const parentField = new Map(
    old.wants.flatMap((want) => {
      const [field] =
        [...want.cells].find(
          ([, { value }]) => want.parent !== null && isRef(value) && value.ref === want.parent,
        ) ?? [];
      return field === undefined ? [] : [[want.kind, field] as const];
    }),
  );
  const there = new Map<string, There>();
  /** The parts under each record, in the order they were written. */
  const under = new Map<string, Array<string>>();
  for (const [kind, table] of catalog) {
    const parent = parentField.get(kind);
    const rows = yield* sql.unsafe<Record<string, unknown> & { id: string; rid: number }>(
      `SELECT i.id, i.made_at, i.made_by, t.*${columnsOf(table)
        .map((column) => `, ${column}`)
        .join("")}
        FROM ${tableOf(table.kind)} t JOIN avalon_engine_ids i ON i.rid = t.rid
        WHERE i.org_id = ? ORDER BY t.rid`,
      [orgId],
    );
    for (const row of rows) {
      const held = fieldsOf(table, row);
      there.set(row.id, { ...row, held });
      const at = `${kind}|${parent === undefined ? "" : String(held[parent])}`;
      const list = under.get(at);
      if (list === undefined) under.set(at, [row.id]);
      else list.push(row.id);
    }
  }
  const moved = new Map(
    (yield* sql<{ old: string; id: string }>`SELECT m.old_id AS old, i.id FROM avalon_engine_moved m
      JOIN avalon_engine_ids i ON i.rid = m.rid WHERE m.org_id = ${orgId}`).map((one) => [
      one.old,
      one.id,
    ]),
  );
  const found = new Map<Want, string | undefined>();
  const idOf = (want: Want): string | undefined => {
    if (found.has(want)) return found.get(want);
    const at = want.parent === null ? "" : String(idOf(want.parent));
    const id =
      want.old === null ? under.get(`${want.kind}|${at}`)?.[want.place] : moved.get(want.old);
    found.set(want, id);
    return id;
  };
  const newId = (ref: string | Want) =>
    (typeof ref === "string" ? moved.get(ref) : idOf(ref)) ?? "something that isn't there";

  const claimed = new Set<string>();
  const keys = new Map(
    (yield* sql<{ key: string; id: string }>`SELECT k.key, i.id FROM avalon_engine_keys k
      JOIN avalon_engine_ids i ON i.rid = k.rid WHERE k.org_id = ${orgId}`).map((one) => [
      one.key,
      one.id,
    ]),
  );
  let keyed = 0;
  const links: Array<string> = [];
  const words: Array<string> = [];
  for (const want of old.wants) {
    const id = idOf(want);
    const row = id === undefined ? undefined : there.get(id);
    if (id === undefined || row === undefined) {
      wrong.push(`${want.name} isn't there`);
      continue;
    }
    if (claimed.has(id)) wrong.push(`${want.name}: ${id} is another entry's already`);
    claimed.add(id);
    const is = (what: string, has: unknown, wanted: unknown) => {
      checked += 1;
      if (plain(has) !== plain(wanted))
        wrong.push(`${want.name}, ${what}: ${plain(has)} instead of ${plain(wanted)}`);
    };
    if (!id.startsWith(`${want.kind}:`)) wrong.push(`${want.name} became ${id}, not ${want.kind}`);
    is("stage", row.stage, want.stage);
    is("currency", row.cur, want.cur);
    is("who added it", [row.added_by, row.made_by], [want.by, want.by]);
    is("when it was added", [row.added_at, row.made_at], [moment(want.at), want.at]);
    is("when it changed", row.changed_at, moment(want.changed));
    is("since when it is at its step", row.stage_since, moment(want.since));
    is("the step before", row.prev_stage, want.before);
    is("the day it repeats on", row.anchor_day, want.anchorDay);
    is("whether the next one was made", row.repeated === 1, want.repeated);
    is("taken back", row.gone_at, want.gone === null ? null : moment(want.gone));
    if (want.key !== null) {
      keyed += 1;
      is("its key opens it", keys.get(normalizeKey(want.key)), id);
    }
    const table = catalog.get(want.kind)!;
    for (const [name, { value }] of want.cells)
      if (!table.live.has(name) && plain(value) !== "nothing")
        wrong.push(`${want.name}: no field ${name} to hold ${plain(isRef(value) ? "it" : value)}`);
    for (const [name, column] of table.live) {
      const cell = want.cells.get(name)?.value ?? null;
      const value: Raw = Array.isArray(cell)
        ? cell.some(isRef)
          ? [...new Set(cell.map((one) => (isRef(one) ? newId(one.ref) : String(one))))]
          : (cell as ReadonlyArray<string>)
        : isRef(cell)
          ? newId(cell.ref)
          : (cell as Raw);
      is(name, row.held[name], value);
      if (column.holds === "links" && Array.isArray(value))
        for (const [place, to] of value.entries())
          links.push(`${id}|${column.field}|${place}|${to}`);
      const sort = c.kinds[want.kind]!.fields[name]!.ty.t;
      const text = Array.isArray(value) ? value.join("\n") : value;
      if ((sort === "text" || sort === "texts") && typeof text === "string" && text !== "")
        words.push(`${id}|${column.field}|${text.normalize("NFC")}`);
    }
  }
  for (const id of there.keys())
    if (!claimed.has(id)) wrong.push(`${id} is there, and no old row says so`);
  if (keys.size !== keyed) wrong.push(`${keys.size} keys open something, and ${keyed} should`);

  const both = (what: string, has: ReadonlyArray<string>, wanted: ReadonlyArray<string>) => {
    checked += wanted.length;
    const [a, b] = [new Set(has), new Set(wanted)];
    for (const one of b) if (!a.has(one)) wrong.push(`${what} missing: ${one}`);
    for (const one of a) if (!b.has(one)) wrong.push(`${what} nobody claims: ${one}`);
    if (has.length !== a.size) wrong.push(`${what}: some are there twice`);
  };
  both(
    "A link",
    (yield* sql<{ at: string }>`SELECT f.id || '|' || l.field || '|' || l.place || '|' || t.id AS at
      FROM avalon_engine_links l JOIN avalon_engine_ids f ON f.rid = l.from_rid
      JOIN avalon_engine_ids t ON t.rid = l.to_rid WHERE l.org_id = ${orgId}`).map((one) => one.at),
    links,
  );
  // The index keeps no text of its own, so its words are held against an index of the same text.
  yield* sql`CREATE VIRTUAL TABLE temp.avalon_movein_words USING fts5(t, content='', tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')`;
  const indexed = yield* sql<{ word: number; at: string }>`SELECT w.word_id AS word,
      i.id || '|' || w.field AS at
    FROM avalon_engine_words_of w JOIN avalon_engine_ids i ON i.rid = w.rid WHERE w.org_id = ${orgId}`;
  const textAt = new Map<string, string>(
    words.map((one) => {
      const [id, field] = one.split("|", 2) as [string, string];
      return [`${id}|${field}`, one.slice(id.length + field.length + 2)] as const;
    }),
  );
  both(
    "Words to search by",
    indexed.map((one) => one.at),
    [...textAt.keys()],
  );
  yield* insertMany(
    "temp.avalon_movein_words",
    ["rowid", "t"],
    indexed.map((one) => [one.word, textAt.get(one.at) ?? ""]),
  );
  yield* sql`CREATE VIRTUAL TABLE temp.avalon_movein_here USING fts5vocab('main', 'avalon_engine_words', 'instance')`;
  yield* sql`CREATE VIRTUAL TABLE temp.avalon_movein_meant USING fts5vocab('temp', 'avalon_movein_words', 'instance')`;
  const [differ] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM (
      SELECT * FROM (SELECT term, doc, offset FROM temp.avalon_movein_meant
        EXCEPT SELECT term, doc, offset FROM temp.avalon_movein_here)
      UNION ALL SELECT * FROM (SELECT term, doc, offset FROM temp.avalon_movein_here
        WHERE doc IN (SELECT word_id FROM avalon_engine_words_of WHERE org_id = ${orgId})
        EXCEPT SELECT term, doc, offset FROM temp.avalon_movein_meant))`;
  if (differ!.n > 0) wrong.push(`${differ!.n} words would be searched for and not found right`);
  yield* sql`DROP TABLE temp.avalon_movein_here`;
  yield* sql`DROP TABLE temp.avalon_movein_meant`;
  yield* sql`DROP TABLE temp.avalon_movein_words`;

  return { checked, wrong, idOf, there, moved };
});
export type Back = Effect.Success<ReturnType<typeof readBack>>;
