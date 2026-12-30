import type { C, T } from "../lang.ts";
import { back, placesOf } from "../reader.ts";
import { fromSql, type Query } from "../sql.ts";
import type { Raw, RawRow, Who } from "../types.ts";

export type Row = Readonly<Record<string, unknown>>;

/** One record from `Query.records`, with only the cells this asker's roles show on it. */
export const toRow = (
  c: C,
  who: Who,
  kind: string,
  asked: ReturnType<Query["records"]>,
  row: Row,
): { readonly rid: number; readonly row: RawRow } => {
  const cells: Record<string, Raw> = {};
  const currencies: Record<string, string> = {};
  for (const { name, ty, at } of asked.columns) {
    if (`g${at}` in row && row[`g${at}`] !== 1) continue;
    const value = fromSql(ty, row[`c${at}`]);
    const currency = row[`k${at}`];
    if (typeof currency === "string") currencies[name] = currency;
    cells[name] =
      typeof currency === "string" && typeof value === "number" ? { [currency]: value } : value;
  }
  const closed = c.kinds[kind]!.closings.flatMap((_, at) => (row[`x${at}`] === 1 ? [at] : []));
  return {
    rid: row.rid as number,
    row: {
      id: row.id as string,
      kind,
      rev: row.rev as number,
      stage: typeof cells.stage === "string" ? cells.stage : null,
      currency: c.kinds[kind]!.cur === "home" ? null : (row.cur as string),
      cells,
      ...(Object.keys(currencies).length > 0 ? { currencies } : {}),
      ...(closed.length > 0 ? { closed } : {}),
      ...(who.owner
        ? {}
        : {
            through: asked.grants.flatMap(({ at: place }, at) =>
              row[`r${at}`] === 1 ? [place] : [],
            ),
            asAdded: row.as_added === 1,
          }),
    },
  };
};

/** A list's own rows in order, and apart from them its counts and totals. */
export const pageAndSums = (
  rows: ReadonlyArray<Row>,
): readonly [ReadonlyArray<Row>, ReadonlyArray<Row>] => [
  rows
    .filter((row) => row.place !== null)
    .toSorted((a, b) => (a.place as number) - (b.place as number)),
  rows.filter((row) => row.place === null),
];

/** Counts and totals over every match, put together from one row for each group and currency. */
export const tallied = (rows: ReadonlyArray<Row>, ty: T | undefined) => {
  const sum = (name: string) => rows.reduce((all, row) => all + (row[name] as number), 0);
  const count = sum("n");
  // Some of these records don't show the asker the amount, so there is no total to give.
  if (ty === undefined || sum("open") < count) return { count };
  if (sum("filled") < count) return { count, total: null };
  const places = placesOf(ty);
  const path = ty.t === "money" ? ty.cur : "home";
  const totals = new Map<string, bigint>();
  for (const { k, v } of rows) {
    if (v === null || v === undefined) continue;
    // In several currencies the counting rows stand apart from the amounts and carry none.
    if (path === "each" && k === null) continue;
    if (path !== "home" && typeof k !== "string") return { count, total: null };
    const code = path === "home" ? "" : (k as string);
    const [up, low] = (v as string).split(" ") as [string, string];
    totals.set(code, (totals.get(code) ?? 0n) + BigInt(up) * 2n ** 32n + BigInt(low));
  }
  const out: Record<string, number> = {};
  for (const [code, whole] of totals) {
    const total = back(whole, places);
    if (total === null) return { count, total: null };
    out[code] = total;
  }
  return { count, total: path === "home" ? (out[""] ?? 0) : out };
};
