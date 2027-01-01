import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { ANY } from "../lang.ts";
import type { Query } from "../sql.ts";
import { readLoggedPair } from "../store/logged.ts";
import type { Held, Viewer } from "../store/viewer.ts";
import type { Change, RawRow } from "../types.ts";

export type SeenChange = {
  readonly row: RawRow;
  readonly own: boolean;
  /** The record was removed since, so nothing opens it. */
  readonly gone: boolean;
  readonly change: Change;
};

type ChangeRow = Omit<Change, "id" | "was" | "became"> & {
  readonly kind: number;
  readonly rid: number;
  readonly was: string;
  readonly became: string;
  /** How many changes the whole ask matches from here back, this one included. */
  readonly left: number;
};

/** The keys the log keeps this record's readable fields under, as a JSON list; NULL for an owner. */
const readableKeys = (viewer: Viewer, q: Query, kind: string, a: string) => {
  if (viewer.who.owner) return "NULL";
  const k = viewer.c.kinds[kind]!;
  const live = viewer.catalog.get(kind)!.live;
  const keyOf = (name: string) => (name === "stage" ? name : live.get(name)?.field);
  const all = [...(k.stages.length > 0 ? ["stage"] : []), ...Object.keys(k.fields)];
  const parts = viewer
    .gated(
      kind,
      all.filter((name) => keyOf(name) !== undefined),
    )
    .map(({ names, on }) => {
      const keys = `'${names.map((name) => `,"${keyOf(name)}"`).join("")}'`;
      const when = on(q, a);
      return when === undefined ? keys : `CASE WHEN ${when} THEN ${keys} ELSE '' END`;
    });
  return `(${["'[\"\"'", ...parts, "']'"].join(" || ")})`;
};

/** A record whose past is asked for, and the keys of what they may read on it. */
type Under = { readonly rid: number; readonly keys: string | null };

const listed = (some: ReadonlyArray<Under>) =>
  JSON.stringify(some.map(({ rid, keys }) => [rid, keys]));

/**
 * This record, the records linking to it and the parts of those, each with what its reader may
 * read. Each kind is asked for alone: together they pass what SQLite takes in one statement.
 */
export const underOf = Effect.fn("SpaceHistory.under")(function* (
  viewer: Viewer,
  about: Held,
  under: boolean,
): Effect.fn.Return<ReadonlyArray<Under>, SqlError.SqlError> {
  const { c, names } = viewer;
  const { kind: ofKind } = about.row;
  const found = new Map<number, Under>();
  const ask = Effect.fnUntraced(function* (
    kind: string,
    where: (q: Query, a: string) => string,
  ): Effect.fn.Return<ReadonlyArray<number>, SqlError.SqlError> {
    const q = viewer.query();
    const a = q.alias();
    const rows = yield* viewer.run<Under>(
      q.done(
        `SELECT ${a}.rid AS rid, ${readableKeys(viewer, q, kind, a)} AS keys FROM ${names.table(kind)} ${a} WHERE ${where(q, a)}`,
      ),
    );
    for (const row of rows) found.set(row.rid, row);
    return rows.map((row) => row.rid);
  });
  yield* ask(ofKind, (q, a) => `${a}.rid = ${q.bind(about.rid)}`);
  if (!under) return [...found.values()];

  const linking = new Map<string, ReadonlyArray<number>>();
  for (const kind of Object.values(c.kinds)) {
    if (!viewer.opens(kind.name)) continue;
    const pointing = Object.values(kind.fields).filter(
      ({ ty }) => (ty.t === "link" || ty.t === "links") && (ty.to === ofKind || ty.to === ANY),
    );
    const ways = viewer.gated(
      kind.name,
      pointing.map((field) => field.name),
    );
    if (ways.length === 0) continue;
    const rids = yield* ask(kind.name, (q, a) => {
      const rid = q.bind(about.rid);
      const some = ways.flatMap((way) =>
        way.names.map((name) => {
          const b = q.alias();
          const links =
            kind.fields[name]!.ty.t === "link"
              ? `${b}.${names.column(kind.name, name)} = ${rid}`
              : `${b}.rid IN (SELECT from_rid FROM avalon_engine_links WHERE to_rid = ${rid} AND field = ${q.bind(names.field(kind.name, name))})`;
          const when = way.on(q, b);
          return `SELECT ${b}.rid FROM ${names.table(kind.name)} ${b} WHERE ${links}${when === undefined ? "" : ` AND ${when}`}`;
        }),
      );
      return `${a}.rid IN (${some.join(" UNION ALL ")}) AND ${viewer.seen(q, kind.name, a)}`;
    });
    linking.set(kind.name, rids);
  }
  for (const { name, part } of Object.values(c.kinds)) {
    const of = part && linking.get(part.to);
    if (!of?.length || !viewer.opens(name)) continue;
    yield* ask(
      name,
      (q, a) =>
        `${a}.${names.column(name, part!.field)} IN (SELECT value FROM json_each(${q.bind(JSON.stringify(of))})) AND ${viewer.seen(q, name, a)}`,
    );
  }
  return [...found.values()];
});

/**
 * What happened on these records, newest first, as this person may read it. A change to
 * nothing they can read is left out in the statement, so it is neither counted nor stood in for.
 */
export const seenChanges = Effect.fn("SpaceHistory.seenChanges")(function* (
  viewer: Viewer,
  about: Held,
  ask: {
    readonly under: ReadonlyArray<Under>;
    /** Records removed since whose past is asked for too, with only what is told of them. */
    readonly removed: ReadonlyArray<Held>;
    readonly before?: number | undefined;
    readonly limit: number;
  },
): Effect.fn.Return<
  { readonly items: ReadonlyArray<SeenChange>; readonly left: number },
  SqlError.SqlError
> {
  const gone = new Map(ask.removed.map(({ rid, row }) => [rid, row]));
  // That one was added and removed is read without keys.
  const under = [...ask.under, ...[...gone.keys()].map((rid) => ({ rid, keys: "[]" }))];
  const q = viewer.query();
  const rows = yield* viewer.run<ChangeRow>(
    q.done(`SELECT h.seq, h.at, h.by_id AS "by", h.via, h.op, h.was, h.became, h.kind, h.rid,
        COUNT(*) OVER () AS "left"
      FROM (SELECT value ->> 0 AS rid, value ->> 1 AS keys
          FROM json_each(${q.bind(listed(under))})) under
        CROSS JOIN avalon_engine_changes h ON h.rid = under.rid
      WHERE ${ask.before === undefined ? "1" : `h.seq < ${q.bind(ask.before)}`}
        ${viewer.who.owner ? "" : `AND (h.owner_only = 0 OR h.by_id = ${q.bind(viewer.who.id)})`}
        AND (h.op IN ('add', 'reverse') OR h.via GLOB 'undo:*:back' OR under.keys IS NULL OR EXISTS (
          SELECT 1 FROM json_each(h.became) moved
          WHERE moved.key IN (SELECT value FROM json_each(under.keys))))
      ORDER BY h.seq DESC LIMIT ${q.bind(ask.limit)}`),
  );
  const kindOf = new Map([...viewer.catalog.values()].map((table) => [table.kind, table]));
  const held = new Map<number, RawRow>([[about.rid, about.row], ...gone]);
  for (const [number, some] of Map.groupBy(rows, (row) => row.kind)) {
    const rids = [...new Set(some.map((row) => row.rid))].filter((rid) => !held.has(rid));
    if (rids.length === 0) continue;
    for (const one of yield* viewer.rows(kindOf.get(number)!.name, { rids }))
      held.set(one.rid, one.row);
  }
  const items = rows.flatMap(({ kind, rid, left: _, was, became, ...change }) => {
    const row = held.get(rid);
    if (row === undefined) return [];
    const table = kindOf.get(kind)!;
    // Not even an owner reads more of a removed record than its row tells.
    const who = gone.has(rid) ? { ...viewer.who, owner: false } : viewer.who;
    const pair = readLoggedPair(table, who, row.cells, was, became);
    return [
      {
        row,
        own: rid === about.rid,
        gone: gone.has(rid),
        change: { ...change, id: row.id, ...pair },
      },
    ];
  });
  return { items, left: rows[0]?.left ?? 0 };
});
