import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { ANY } from "../lang.ts";
import { grantsOf, shows } from "../sight.ts";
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
  const grants = grantsOf(viewer.c, viewer.who, kind);
  // Fields shown by the same roles share one gate: SQLite refuses a statement with a gate per field.
  const some = new Map<string, { readonly gate: string; keys: string }>();
  for (const name of [...(k.stages.length > 0 ? ["stage"] : []), ...Object.keys(k.fields)]) {
    const key = name === "stage" ? name : live.get(name)?.field;
    if (key === undefined) continue;
    const by = grants.map((grant) => (shows(viewer.c, grant, kind, name) ? "1" : "0")).join("");
    const same = some.get(by);
    if (same !== undefined) {
      same.keys += `,"${key}"`;
      continue;
    }
    const gate = viewer.gate(q, kind, a, name);
    if (gate === false) continue;
    if (gate === undefined) always.push(`,"${key}"`);
    else some.set(by, { gate, keys: `,"${key}"` });
  }
  const gated = [...some.values()].map(
    ({ gate, keys }) => ` || CASE WHEN ${gate} THEN '${keys}' ELSE '' END`,
  );
  return `('[""${always.join("")}'${gated.join("")} || ']')`;
};

/** This record, the records linking to it and the parts of those, each with what its reader may read. */
const underOf = (viewer: Viewer, q: Query, about: Held, under: boolean) => {
  const { c, names } = viewer;
  const rid = q.bind(about.rid);
  const row = (kind: string, where: (a: string) => string) => {
    const a = q.alias();
    return `SELECT ${a}.rid AS rid, ${readableKeys(viewer, q, kind, a)} AS keys FROM ${names.table(kind)} ${a} WHERE ${where(a)}`;
  };
  const itself = row(about.row.kind, (a) => `${a}.rid = ${rid}`);
  if (!under) return `under AS MATERIALIZED (${itself})`;

  // One row per record, with every way it links tried inside, so its keys are written out once.
  const linking = new Map<string, string>();
  for (const kind of Object.values(c.kinds)) {
    if (!viewer.opens(kind.name)) continue;
    const ways = Object.values(kind.fields).flatMap((field) => {
      if (field.ty.t !== "link" && field.ty.t !== "links") return [];
      if (field.ty.to !== about.row.kind && field.ty.to !== ANY) return [];
      const { name, ty } = field;
      return [
        (a: string) => {
          const gate = viewer.gate(q, kind.name, a, name);
          const from = `SELECT ${a}.rid FROM ${names.table(kind.name)} ${a} WHERE`;
          if (gate === false) return `${from} 0`;
          const links =
            ty.t === "link"
              ? `${a}.${names.column(kind.name, name)} = ${rid}`
              : `${a}.rid IN (SELECT from_rid FROM kin_engine_links WHERE to_rid = ${rid} AND field = ${q.bind(names.field(kind.name, name))})`;
          return `${from} ${links}${gate === undefined ? "" : ` AND ${gate}`}`;
        },
      ];
    });
    if (ways.length === 0) continue;
    linking.set(
      kind.name,
      row(
        kind.name,
        (a) => `${a}.rid IN (${ways.map((way) => way(q.alias())).join(" UNION ")})
          AND ${viewer.seen(q, kind.name, a)}`,
      ),
    );
  }
  const cte = (kind: string) => `under_${names.kind(kind)}`;
  const parts = Object.values(c.kinds).flatMap(({ name, part }) =>
    part !== undefined && linking.has(part.to) && viewer.opens(name)
      ? [
          row(
            name,
            (a) =>
              `${a}.${names.column(name, part.field)} IN (SELECT rid FROM ${cte(part.to)}) AND ${viewer.seen(q, name, a)}`,
          ),
        ]
      : [],
  );
  return [
    ...[...linking].map(([kind, text]) => `${cte(kind)} AS MATERIALIZED (${text})`),
    `under AS MATERIALIZED (${[
      itself,
      ...[...linking.keys()].map((kind) => `SELECT rid, keys FROM ${cte(kind)}`),
      ...parts,
    ].join(" UNION ")})`,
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
