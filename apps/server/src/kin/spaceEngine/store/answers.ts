import type { C, T } from "../lang.ts";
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
  for (const { name, ty, at } of asked.columns) {
    if (`g${at}` in row && row[`g${at}`] !== 1) continue;
    const value = fromSql(ty, row[`c${at}`]);
    const currency = row[`k${at}`];
    cells[name] =
      typeof currency === "string" && typeof value === "number" ? { [currency]: value } : value;
  }
  return {
    rid: row.rid as number,
    row: {
      id: row.id as string,
      kind,
      rev: row.rev as number,
      stage: typeof cells.stage === "string" ? cells.stage : null,
      currency: c.kinds[kind]!.cur === "home" ? null : (row.cur as string),
      cells,
      ...(who.owner ? {} : { through: asked.roles.filter((_, at) => row[`r${at}`] === 1) }),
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
  if (sum("filled") < count || rows.some((row) => row.v === null && row.n !== 0))
    return { count, total: null };
  if (ty.t !== "money" || ty.cur === "home") return { count, total: fromSql(ty, sum("v")) };
  const bag: Record<string, number> = {};
  for (const row of rows)
    if (typeof row.k === "string") bag[row.k] = (bag[row.k] ?? 0) + (row.v as number);
  return {
    count,
    total: Object.fromEntries(
      Object.entries(bag).map(([code, v]) => [code, Number(fromSql({ ...ty, cur: "home" }, v))]),
    ),
  };
};
