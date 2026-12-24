import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ANY, type C } from "../lang.ts";
import { allReads } from "../sight.ts";
import { columnOf, tableOf, type Catalog } from "../store/catalog.ts";

type Hop = { readonly kind: string; readonly link: string };
/** The links from a record up to one its sight hangs on, nearest first. */
export type Climb = { readonly to: string; readonly hops: ReadonlyArray<Hop> };

/** Every record above one of this kind that decides whether these roles see it. */
export const climbsFrom = (
  c: C,
  kind: string,
  roles: Iterable<string> = Object.keys(c.roles),
): ReadonlyArray<Climb> => {
  const k = c.kinds[kind]!;
  if (k.part) {
    const hop = { kind, link: k.part.field };
    return [
      { to: k.part.to, hops: [hop] },
      ...climbsFrom(c, k.part.to, roles).map(({ to, hops }) => ({ to, hops: [hop, ...hops] })),
    ];
  }
  const out: Array<Climb> = k.follows.flatMap((link) => {
    const ty = k.fields[link]?.ty;
    return ty?.t === "link" ? [{ to: ty.to, hops: [{ kind, link }] }] : [];
  });
  for (const { see } of [...roles].flatMap((role) => c.roles[role]?.[kind] ?? [])) {
    if (!see) continue;
    for (const read of allReads(c, see, kind)) {
      const hops: Array<Hop> = [];
      let at = kind;
      for (const step of read.steps) {
        if (!("up" in step)) break;
        hops.push({ kind: at, link: step.up });
        at = step.to;
        out.push({ to: at, hops: [...hops] });
      }
    }
  }
  return out;
};

/** For each kind, the links to load before anyone's sight of its records can be worked out. */
export const linksToLoad = (c: C): ReadonlyMap<string, ReadonlySet<string>> => {
  const out = new Map<string, Set<string>>();
  for (const kind of Object.keys(c.kinds))
    for (const { hops } of climbsFrom(c, kind))
      for (const hop of hops) {
        const links = out.get(hop.kind) ?? new Set();
        out.set(hop.kind, links.add(hop.link));
      }
  return out;
};

const asJson = (value: unknown) => JSON.stringify(value);

export type Below = { readonly rid: number; readonly id: string };

/** Standing records of `kind` whose sight hangs on one of these, in order, from after `after`. */
export const recordsBelow = Effect.fn("SpaceLive.recordsBelow")(function* (
  catalog: Catalog,
  kind: string,
  climbs: ReadonlyArray<Climb>,
  above: ReadonlyArray<number>,
  page?: { readonly after: number; readonly size: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const table = catalog.get(kind);
  if (!table) return [];
  const sets = new Set<string>();
  for (const { hops } of climbs) {
    const columns = hops.map((hop) => ({
      table: catalog.get(hop.kind),
      column: catalog.get(hop.kind)?.live.get(hop.link),
    }));
    const from = columns.reduceRight<string | undefined>(
      (rids, one) =>
        rids === undefined || !one.table || one.column?.holds !== "link"
          ? undefined
          : `SELECT rid FROM ${tableOf(one.table.kind)} WHERE ${columnOf(one.column.field)} IN (${rids})`,
      "SELECT value FROM above",
    );
    if (from !== undefined) sets.add(from);
  }
  if (sets.size === 0) return [];
  return yield* sql.unsafe<Below>(
    `WITH above AS MATERIALIZED (SELECT value FROM json_each(?))
     SELECT t.rid, i.id FROM ${tableOf(table.kind)} t JOIN avalon_engine_ids i ON i.rid = t.rid
     WHERE t.gone_at IS NULL AND t.rid > ? AND t.rid IN (${[...sets].join(" UNION ALL ")})
     ORDER BY t.rid LIMIT ?`,
    [asJson(above), page?.after ?? 0, page?.size ?? -1],
  );
});

export const reaches = (climbs: ReadonlyArray<Climb>, kind: string) =>
  climbs.filter(({ to }) => to === kind || to === ANY);
