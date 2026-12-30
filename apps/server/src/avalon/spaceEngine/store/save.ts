import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { C } from "../lang.ts";
import { alikeText, type Rec } from "../reader.ts";
import { WITH_NUMBER } from "../serials.ts";
import type { Raw } from "../types.ts";
import {
  alikeColumn,
  alikeFields,
  columnOf,
  tableOf,
  toColumn,
  type Catalog,
  type Column,
  type KindTable,
} from "./catalog.ts";
import { ANCHOR_DAY } from "./logged.ts";

/** Values in one statement: well under what SQLite takes, so no statement is a long wait by itself. */
const MOST_BOUND = 8_000;

/** Runs a statement over many rows, as few times as SQLite's limit on bound values allows. */
const overRows = Effect.fnUntraced(function* <A extends object = object>(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  text: (values: string) => string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [first] = rows;
  if (first === undefined) return [];
  const one = `(${first.map(() => "?").join(", ")})`;
  const many = Math.max(1, Math.floor(MOST_BOUND / first.length));
  const out: Array<A> = [];
  for (let at = 0; at < rows.length; at += many) {
    const some = rows.slice(at, at + many);
    const found = yield* sql.unsafe<A>(text(some.map(() => one).join(", ")), some.flat());
    for (const row of found) out.push(row);
    if (at + many < rows.length) yield* Effect.yieldNow;
  }
  return out;
});

type Changed = Saving & {
  readonly table: KindTable;
  /** The fields that hold something else now. */
  readonly columns: ReadonlyArray<Column>;
  readonly rid: number;
};
export type Saving = { readonly was: Rec | undefined; readonly now: Rec };
export type Saved = {
  readonly rec: Rec;
  readonly rid: number;
  readonly seq: number;
  readonly became: string;
};

const textOf = (value: Raw) =>
  Array.isArray(value) ? value.join("\n") : typeof value === "string" ? value : "";

const saveLinks = Effect.fnUntraced(function* (
  org: string,
  rids: ReadonlyMap<string, number>,
  changed: ReadonlyArray<Changed>,
) {
  const held = changed.flatMap((one) =>
    one.columns.flatMap((column) => (column.holds === "links" ? [{ ...one, column }] : [])),
  );
  yield* overRows(
    held.flatMap(({ was, rid, column }) => (was === undefined ? [] : [[rid, column.field]])),
    (values) => `DELETE FROM avalon_engine_links WHERE (from_rid, field) IN (VALUES ${values})`,
  );
  yield* overRows(
    held.flatMap(({ now, rid, column }) =>
      [...new Set((now.f[column.name] ?? []) as ReadonlyArray<string>)].map((id, place) => [
        org,
        rid,
        column.field,
        rids.get(id)!,
        place,
      ]),
    ),
    (values) =>
      `INSERT INTO avalon_engine_links (org_id, from_rid, field, to_rid, place) VALUES ${values}`,
  );
});

/** Files each text field's words for search: one row for each, so a field nobody may see is never matched. */
const saveWords = Effect.fnUntraced(function* (org: string, c: C, changed: ReadonlyArray<Changed>) {
  const held = changed.flatMap((one) => {
    const { fields } = c.kinds[one.now.kind]!;
    return one.columns.flatMap(({ name, field }) => {
      const type = fields[name]?.ty.t;
      return type === "text" || type === "texts"
        ? [{ ...one, field, text: textOf(one.now.f[name] ?? null) }]
        : [];
    });
  });
  const key = (rid: number, field: number) => `${rid} ${field}`;
  const ids = new Map(
    (yield* overRows<{ id: number; rid: number; field: number }>(
      held.flatMap(({ was, rid, field }) => (was === undefined ? [] : [[rid, field]])),
      (values) => `SELECT word_id AS id, rid, field FROM avalon_engine_words_of
        WHERE (rid, field) IN (VALUES ${values})`,
    )).map((row) => [key(row.rid, row.field), row.id]),
  );
  yield* overRows(
    [...ids.values()].map((id) => [id]),
    (values) => `DELETE FROM avalon_engine_words WHERE rowid IN (VALUES ${values})`,
  );
  const filled = held.filter((one) => one.text !== "");
  const added = yield* overRows<{ id: number; rid: number; field: number }>(
    filled.flatMap(({ rid, field, table }) =>
      ids.has(key(rid, field)) ? [] : [[org, rid, table.kind, field]],
    ),
    (values) => `INSERT INTO avalon_engine_words_of (org_id, rid, kind, field)
      VALUES ${values} RETURNING word_id AS id, rid, field`,
  );
  for (const { id, rid, field } of added) ids.set(key(rid, field), id);
  yield* overRows(
    filled.map(({ rid, field, text }) => [ids.get(key(rid, field))!, text.normalize("NFC")]),
    (values) => `INSERT INTO avalon_engine_words (rowid, t) VALUES ${values}`,
  );
});

/**
 * Saves records with their links, their words for search and one line of history each, a table at a
 * time: however many a change touches, it is a handful of statements. One change is the same.
 */
export const saveRecords = Effect.fn("SpaceStore.saveRecords")(function* (
  about: {
    readonly org: string;
    readonly c: C;
    readonly catalog: Catalog;
    readonly definition: number;
    readonly by: string;
    readonly via: string;
    /** Those added with a number they already had. */
    readonly numbered?: ReadonlySet<string> | undefined;
    /** Records kept to owners just before or just after the write. */
    readonly ownerOnly?: ReadonlySet<string> | undefined;
    readonly at: number;
    /** The row of every record the change read. New ones are added here. */
    readonly rids: Map<string, number>;
  },
  some: ReadonlyArray<Saving>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { org, c, catalog, rids } = about;
  // Pre-allocate ids and defer FK checks until commit so forward and mutual batch links save cleanly.
  if (some.length > 1) yield* sql`PRAGMA defer_foreign_keys = ON`;
  const made = yield* overRows<{ id: string; rid: number }>(
    some.flatMap(({ now }) =>
      rids.has(now.id)
        ? []
        : [
            [
              org,
              catalog.get(now.kind)!.kind,
              now.id,
              about.at,
              about.by,
              now.repeatOf ?? null,
            ] as const,
          ],
    ),
    (values) => `INSERT INTO avalon_engine_ids (org_id, kind, id, made_at, made_by, repeat_of)
      VALUES ${values} RETURNING id, rid`,
  );
  for (const { id, rid } of made) rids.set(id, rid);

  // Claiming a hand-entered occurrence changes no user fields or revision.
  yield* overRows(
    some.flatMap(({ was, now }) =>
      was && now.repeatOf && !was.repeatOf ? [[rids.get(now.id)!, now.repeatOf]] : [],
    ),
    (values) =>
      `UPDATE avalon_engine_ids SET repeat_of = v.column2 FROM (VALUES ${values}) v WHERE rid = v.column1`,
  );
  const changed = some.map(({ was, now }): Changed => {
    const same = (name: string) =>
      JSON.stringify(was?.f[name] ?? null) === JSON.stringify(now.f[name] ?? null);
    const table = catalog.get(now.kind)!;
    const columns = [...table.live.values()].filter((column) => !same(column.name));
    return { was, now, table, columns, rid: rids.get(now.id)! };
  });
  const cellsOf = (one: Changed, columns: ReadonlyArray<Column>) =>
    columns.map((column) => toColumn(column, one.now.f[column.name], rids));
  const factsOf = ({ now }: Changed) => [
    now.rev,
    now.stage || null,
    now.changed,
    now.since,
    now.prevStage ?? null,
    now.anchorDay ?? null,
    now.repeated ? 1 : null,
    now.undone ?? null,
  ];
  const FACTS = [
    "rev",
    "stage",
    "changed_at",
    "stage_since",
    "prev_stage",
    "anchor_day",
    "repeated",
    "gone_at",
  ];
  for (const all of Map.groupBy(changed, (one) => one.table).values()) {
    const { table } = all[0]!;
    const name = tableOf(table.kind);
    const fresh = all.filter((one) => one.was === undefined);
    const every = [...table.live.values()];
    // A text no two may share is also kept as it is compared.
    const alike = alikeFields(c.kinds[table.name]!);
    const comparedIn = (columns: ReadonlyArray<Column>) =>
      columns.filter((column) => alike.has(column.name));
    const alikeOf = ({ now }: Changed, columns: ReadonlyArray<Column>) =>
      comparedIn(columns).map(({ name }) => {
        const text = now.f[name];
        return typeof text === "string" ? alikeText(text) : null;
      });
    const namesOf = (columns: ReadonlyArray<Column>) => [
      ...columns.map((column) => columnOf(column.field)),
      ...comparedIn(columns).map((column) => alikeColumn(column.field)),
    ];
    yield* overRows(
      fresh.map((one) => [
        one.rid,
        one.now.cur,
        one.now.by,
        one.now.at,
        ...factsOf(one),
        ...cellsOf(one, every),
        ...alikeOf(one, every),
      ]),
      (values) =>
        `INSERT INTO ${name} (${["rid", "cur", "added_by", "added_at", ...FACTS, ...namesOf(every)].join(", ")}) VALUES ${values}`,
    );
    // Only what changed is written, so records whose same fields changed go together.
    const edited = all.filter((one) => one.was !== undefined);
    const groups = Map.groupBy(edited, (one) => one.columns.map((column) => column.field).join());
    for (const group of groups.values()) {
      const { columns } = group[0]!;
      const set = [...FACTS, ...namesOf(columns)];
      yield* overRows(
        group.map((one) => [
          one.rid,
          ...factsOf(one),
          ...cellsOf(one, columns),
          ...alikeOf(one, columns),
        ]),
        (values) =>
          `UPDATE ${name} SET ${set
            .map((column, at) => `${column} = v.column${at + 2}`)
            .join(", ")} FROM (VALUES ${values}) v WHERE ${name}.rid = v.column1`,
      );
    }
  }
  if (some.length > 1) yield* Effect.yieldNow;
  yield* saveLinks(org, rids, changed);
  yield* saveWords(org, c, changed);

  // That the next one of a record was made is kept on it, and is no change anybody made to it.
  const told = changed.filter(({ was, now }) => was?.rev !== now.rev);
  const said = told.map(({ was, now, columns }) => {
    const on = c.kinds[now.kind]?.repeat?.on;
    const keepAnchor = was && (was.anchorDay !== now.anchorDay || (on && was.f[on] !== now.f[on]));
    const values = (rec: Rec | undefined, isWas: boolean) =>
      JSON.stringify({
        ...(rec?.stage === was?.stage && rec?.stage === now.stage
          ? {}
          : { stage: rec?.stage || null }),
        ...(isWas && keepAnchor ? { [ANCHOR_DAY]: was.anchorDay ?? null } : {}),
        ...Object.fromEntries(columns.map((column) => [column.field, rec?.f[column.name] ?? null])),
      });
    return { was: values(was, true), became: values(now, false) };
  });
  const lines = yield* overRows<{ seq: number; rid: number; rev: number }>(
    told.map(({ was, now, table, rid }, at) => [
      org,
      table.kind,
      rid,
      now.rev,
      about.at,
      about.by,
      about.numbered?.has(now.id) ? about.via + WITH_NUMBER : about.via,
      !was ? "add" : now.undone ? "reverse" : now.stage !== was.stage ? "move" : "edit",
      about.definition,
      said[at]!.was,
      said[at]!.became,
      about.ownerOnly?.has(now.id) ? 1 : 0,
    ]),
    (values) => `INSERT INTO avalon_engine_changes
        (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became, owner_only)
      VALUES ${values} RETURNING seq, rid, rev`,
  );
  const seqs = new Map(lines.map(({ seq, rid, rev }) => [`${rid} ${rev}`, seq]));
  return told.map(({ now, rid }, at): Saved => ({
    rec: now,
    rid,
    seq: seqs.get(`${rid} ${now.rev}`)!,
    became: said[at]!.became,
  }));
});
