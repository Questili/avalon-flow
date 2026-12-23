import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { ANY } from "../lang.ts";
import type { Query } from "../sql.ts";
import type { Held, Viewer } from "../store/viewer.ts";
import type { Change, Raw, RawRow } from "../types.ts";

export type SeenChange = { readonly row: RawRow; readonly own: boolean; readonly change: Change };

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
  const always: Array<string> = [];
  const some = new Map<string, { readonly first: string; readonly keys: Array<string> }>();
  for (const name of [...(k.stages.length > 0 ? ["stage"] : []), ...Object.keys(k.fields)]) {
    const key = name === "stage" ? name : live.get(name)?.field;
    const shared = viewer.sharedGate(kind, name);
    if (key === undefined || shared === false) continue;
    if (shared === undefined) {
      always.push(`,"${key}"`);
      continue;
    }
    const group = some.get(shared);
    if (group) group.keys.push(`,"${key}"`);
    else some.set(shared, { first: name, keys: [`,"${key}"`] });
  }
  const gated = [...some.values()].map(
    ({ first, keys }) =>
      ` || CASE WHEN ${viewer.gate(q, kind, a, first) as string} THEN '${keys.join("")}' ELSE '' END`,
  );
  return `('[""${always.join("")}'${gated.join("")} || ']')`;
};

/**
 * This record, the records linking to it and the parts of those, each with what its reader may
 * read. SQLite copies a WITH table for each use of it and stops at about a thousand subqueries, so
 * what they may read is asked once a kind, and only row numbers are used twice.
 */
const underOf = (viewer: Viewer, q: Query, about: Held, under: boolean) => {
  const { c, names } = viewer;
  const rid = q.bind(about.rid);
  const read = (kind: string, where: (a: string) => string) => {
    const a = q.alias();
    return `SELECT ${a}.rid AS rid, ${readableKeys(viewer, q, kind, a)} AS keys FROM ${names.table(kind)} ${a} WHERE ${where(a)}`;
  };
  if (!under) return `under AS MATERIALIZED (${read(about.row.kind, (a) => `${a}.rid = ${rid}`)})`;

  const linking = new Map<string, string>();
  for (const kind of Object.values(c.kinds)) {
    if (!viewer.opens(kind.name)) continue;
    const ways = Object.values(kind.fields).flatMap((field) => {
      if (field.ty.t !== "link" && field.ty.t !== "links") return [];
      if (field.ty.to !== about.row.kind && field.ty.to !== ANY) return [];
      const { name, ty } = field;
      const a = q.alias();
      const gate = viewer.gate(q, kind.name, a, name);
      if (gate === false) return [];
      const links =
        ty.t === "link"
          ? `${a}.${names.column(kind.name, name)} = ${rid}`
          : `${a}.rid IN (SELECT from_rid FROM kin_engine_links WHERE to_rid = ${rid} AND field = ${q.bind(names.field(kind.name, name))})`;
      return [
        `SELECT ${a}.rid AS rid FROM ${names.table(kind.name)} ${a} WHERE ${links}${gate === undefined ? "" : ` AND ${gate}`}`,
      ];
    });
    if (ways.length === 0) continue;
    const a = q.alias();
    linking.set(
      kind.name,
      `SELECT ${a}.rid AS rid FROM ${names.table(kind.name)} ${a} WHERE ${a}.rid IN (${ways.join(" UNION ")}) AND ${viewer.seen(q, kind.name, a)}`,
    );
  }
  const cte = (kind: string) => `under_${names.kind(kind)}`;
  const reads = Object.values(c.kinds).flatMap(({ name, part }) => {
    const from: Array<string> = [];
    if (name === about.row.kind) from.push(`SELECT ${rid}`);
    if (linking.has(name)) from.push(`SELECT rid FROM ${cte(name)}`);
    if (part !== undefined && linking.has(part.to) && viewer.opens(name)) {
      const a = q.alias();
      from.push(
        `SELECT ${a}.rid FROM ${names.table(name)} ${a} WHERE ${a}.${names.column(name, part.field)} IN (SELECT rid FROM ${cte(part.to)}) AND ${viewer.seen(q, name, a)}`,
      );
    }
    return from.length > 0 ? [read(name, (a) => `${a}.rid IN (${from.join(" UNION ")})`)] : [];
  });
  return [
    ...[...linking].map(([kind, text]) => `${cte(kind)} AS MATERIALIZED (${text})`),
    `under AS MATERIALIZED (${reads.join(" UNION ALL ")})`,
  ].join(", ");
};

/**
 * What happened on a record and under it, newest first, as this person may read it. A change to
 * nothing they can read is left out in the statement, so it is neither counted nor stood in for.
 */
export const seenChanges = Effect.fn("SpaceHistory.seenChanges")(function* (
  viewer: Viewer,
  about: Held,
  ask: { readonly under: boolean; readonly before?: number | undefined; readonly limit: number },
): Effect.fn.Return<
  { readonly items: ReadonlyArray<SeenChange>; readonly left: number },
  SqlError
> {
  const q = viewer.query();
  const rows = yield* viewer.run<ChangeRow>(
    q.done(`WITH ${underOf(viewer, q, about, ask.under)}
      SELECT h.seq, h.at, h.by_id AS "by", h.via, h.op, h.was, h.became, h.kind, h.rid,
        COUNT(*) OVER () AS "left"
      FROM under CROSS JOIN kin_engine_changes h ON h.rid = under.rid
      WHERE ${ask.before === undefined ? "1" : `h.seq < ${q.bind(ask.before)}`}
        AND (h.op IN ('add', 'reverse') OR under.keys IS NULL OR EXISTS (
          SELECT 1 FROM json_each(h.became) moved
          WHERE moved.key IN (SELECT value FROM json_each(under.keys))))
      ORDER BY h.seq DESC LIMIT ${q.bind(ask.limit)}`),
  );
  const kindOf = new Map([...viewer.catalog.values()].map((table) => [table.kind, table]));
  const held = new Map<number, RawRow>([[about.rid, about.row]]);
  for (const [number, some] of Map.groupBy(rows, (row) => row.kind)) {
    const rids = [...new Set(some.map((row) => row.rid))].filter((rid) => !held.has(rid));
    if (rids.length === 0) continue;
    for (const one of yield* viewer.rows(kindOf.get(number)!.name, { rids }))
      held.set(one.rid, one.row);
  }
  const items = rows.flatMap(({ kind, rid, left: _, was, became, ...change }) => {
    const row = held.get(rid);
    if (row === undefined) return [];
    const { ever } = kindOf.get(kind)!;
    const readable = (text: string) => {
      const out: Record<string, Raw> = {};
      for (const [key, value] of Object.entries(JSON.parse(text) as Record<string, Raw>)) {
        const name = key === "stage" ? key : ever.get(Number(key))?.name;
        if (name !== undefined && (viewer.who.owner || name in row.cells)) out[name] = value;
      }
      return out;
    };
    return [
      {
        row,
        own: rid === about.rid,
        change: { ...change, id: row.id, was: readable(was), became: readable(became) },
      },
    ];
  });
  return { items, left: rows[0]?.left ?? 0 };
});
