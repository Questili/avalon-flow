// What one person sees: figures, lists, records and what waits. The checker compares this with the database's answer.
import { fieldNode, inside, type C, type CKind, type Node } from "./lang.ts";
import {
  bagOf,
  groupKey,
  inCurrency,
  placesOf,
  run,
  type Bag,
  type Cell,
  type Cx,
  type Rec,
  type State,
} from "./reader.ts";
import { canHave, eyes, fieldFor, grantsOf, listOpen, usualSort, type Eyes } from "./sight.ts";
import type { Who } from "./types.ts";

export const month = (d: string) => d.slice(0, 7);
export const nextMonth = (m: string) => {
  const [y, n] = m.split("-").map(Number) as [number, number];
  const [year, next] = n === 12 ? [y + 1, 1] : [y, n + 1];
  return `${String(year).padStart(4, "0")}-${String(next).padStart(2, "0")}`;
};
type Agg = Extract<Node, { op: "agg" }>;
const aggsOf = new WeakMap<Node, Agg[]>();
const outer = (n: Node, out: Agg[]): Agg[] => {
  if (n.op === "agg") out.push(n);
  else for (const m of inside(n)) outer(m, out);
  return out;
};
/** The outermost sums and counts of a formula: the ones a period cuts. */
export const topAggs = (n: Node): Agg[] => {
  let a = aggsOf.get(n);
  if (!a) aggsOf.set(n, (a = outer(n, [])));
  return a;
};
/** Whether a day falls in the period asked for; with none asked for, every record does. */
const inPeriod = (x: Cx, day: string | null) =>
  x.from === undefined ||
  (x.from === "" ? day === null : day !== null && day >= x.from && day < x.to!);
const dayOf = (x: Cx, on: Node, r: Rec) => (run(x, on, r) as string | null)?.slice(0, 10) ?? null;
/** What a record's own formulas are read with: the period is the figure's, not theirs. */
const unbound = (x: Cx): Cx => ({ ...x, from: undefined, to: undefined });
/** A part for each month, and with no period asked for `""`: the records with no date. */
export function byMonth(x: Cx, n: Node): Record<string, Cell> {
  const own = unbound(x);
  const months = new Set<string>();
  for (const a of topAggs(n))
    for (const r of x.s.by[a.kind]!) {
      const day = !r.undone && (!x.see || x.see(r)) ? dayOf(own, a.on!, r) : null;
      if (day !== null && inPeriod(x, day)) months.add(month(day));
    }
  const out: Record<string, Cell> = {};
  for (const m of [...months].sort()) {
    const [from, to] = [`${m}-01`, `${m}-32`]; // Every day of the month comes before a 32nd.
    out[m] = run(
      {
        ...x,
        from: x.from !== undefined && x.from > from ? x.from : from,
        to: x.to !== undefined && x.to < to ? x.to : to,
      },
      n,
    );
  }
  if (x.from === undefined) out[""] = run({ ...x, from: "" }, n);
  return out;
}
/** A part for each value of a field, and `""` for the records with none. */
export function byField(x: Cx, n: Node, field: string): Record<string, Cell> {
  const own = unbound(x);
  const keys = new Set<string>();
  for (const a of topAggs(n)) {
    if (!fieldNode(x.c, a.kind, field)) return {};
    for (const r of x.s.by[a.kind]!) {
      if (r.undone || (x.see && !x.see(r))) continue;
      if (a.on && !inPeriod(x, dayOf(own, a.on, r))) continue;
      const k = groupKey(own, a.kind, field, r);
      if (k !== null) keys.add(k);
    }
  }
  const out: Record<string, Cell> = {};
  for (const k of [...keys].sort()) out[k] = run({ ...x, split: { field, key: k } }, n);
  out[""] = run({ ...x, split: { field, key: null } }, n);
  return out;
}
/** `role` waits on everyone who holds it, which only the store knows. Its `while` was asked of the viewer. */
export type Waiting = {
  id: string;
  wait: string;
  who: Cell;
  role?: string;
  by: Cell;
  say?: string;
};
export type View = {
  figures: Record<string, Cell>;
  months: Record<string, Record<string, Cell>>;
  splits: Record<string, Record<string, Cell>>;
  lists: Record<string, { rows: Record<string, Cell>[]; count: number; total?: Cell }>;
  records: Record<string, Record<string, Cell>[]>;
  waits: Waiting[];
};
const order = (p: Cell | undefined, q: Cell | undefined, way: 1 | -1) => {
  if (p === q || (p == null && q == null)) return 0;
  if (p == null) return 1;
  if (q == null) return -1;
  return p < q ? -way : way;
};
function totalOf(c: C, s: State, kind: string, name: string, vs: [Rec, Cell][]): Cell {
  const k = c.kinds[kind]!;
  const ty = (k.values[name]?.node ?? k.fields[name]!).ty;
  const path = ty.t === "money" ? ty.cur : "home";
  const bag = bagOf(
    vs.map(([r, v]) =>
      v === null || path === "each"
        ? (v as Bag | null)
        : path === "home"
          ? { "": v as number }
          : inCurrency(s, r, path, v as number),
    ),
    placesOf(ty),
  );
  return bag && path === "home" ? (bag[""] ?? 0) : bag;
}
export function view(
  c: C,
  s: State,
  who: Who,
  page = Infinity,
  only?: { figures?: boolean },
): View {
  const e = eyes(c, s, who);
  const out: View = { figures: {}, months: {}, splits: {}, lists: {}, records: {}, waits: [] };
  for (const [f, { node, dated, splits }] of Object.entries(c.figures)) {
    const mine = e.mine(node, "");
    if (!mine) continue;
    out.figures[f] = run(mine, node);
    if (dated) out.months[f] = byMonth(mine, node);
    for (const split of splits) {
      const splitMine = e.mineSplit(node, split);
      if (splitMine) out.splits[`${f} by ${split}`] = byField(splitMine, node, split);
    }
  }
  if (only?.figures) return out;
  const cells = (r: Rec, names: ReadonlyArray<string>) => {
    const row: Record<string, Cell> = { id: r.id };
    for (const n of names) {
      const v = fieldFor(e, r, n);
      if (v !== undefined) row[n] = v;
    }
    return row;
  };
  for (const l of c.lists) {
    if (!listOpen(c, who, l)) continue;
    const mine = l.where ? e.mine(l.where, l.kind) : undefined;
    const inList = (r: Rec) => {
      if (r.undone || (e.see && !e.see(r))) return false;
      if (!l.where) return true;
      return !!mine && (!mine.see || mine.see(r)) && run(mine, l.where, r) === true;
    };
    let rows = s.by[l.kind]!.filter(inList);
    const sort = usualSort(c, who, l);
    if (sort !== undefined) {
      const v = new Map(rows.map((r) => [r, fieldFor(e, r, sort)]));
      rows = [...rows].sort((a, b) => order(v.get(a), v.get(b), l.down ? -1 : 1));
    }
    const list: View["lists"][string] = {
      count: rows.length,
      rows: rows.slice(0, page).map((r) => cells(r, l.show)),
    };
    if (l.total && canHave(c, who, l.kind, l.total)) {
      const vs = rows.map((r) => [r, fieldFor(e, r, l.total!)] as [Rec, Cell]);
      if (!vs.some(([, v]) => v === undefined)) list.total = totalOf(c, s, l.kind, l.total, vs);
    }
    out.lists[l.id] = list;
  }
  for (const k of Object.values(c.kinds)) {
    if (!who.owner && !grantsOf(c, who, k.name).length) continue;
    const names = [
      ...(k.stages.length ? ["stage"] : []),
      ...Object.keys(k.fields),
      ...Object.keys(k.values),
      ...Object.keys(k.facts),
    ];
    const seen = s.by[k.name]!.filter((r) => !r.undone && (!e.see || e.see(r)));
    out.records[k.name] = seen.map((r) => cells(r, names));
    for (const r of seen) out.waits.push(...visibleWaits(e, k, r));
  }
  return out;
}
const readInSight = (e: Eyes, kind: string, node: Node, r: Rec) => {
  const mine = e.mine(node, kind);
  if (!mine || (mine.see && !mine.see(r))) return undefined;
  return run(mine, node, r);
};
/** Everyone this record is waiting on, worked out only from what this viewer may know. */
export const visibleWaits = (e: Eyes, k: CKind, r: Rec): Waiting[] => {
  if (r.undone || !k.waits.length || !k.done || (e.see && !e.see(r))) return [];
  const done = readInSight(e, k.name, k.done, r);
  if (done === undefined || done === true) return [];
  const out: Waiting[] = [];
  for (const w of k.waits) {
    if (w.while) {
      const active = readInSight(e, k.name, w.while, r);
      if (active !== true) continue;
    }
    const who = w.who ? readInSight(e, k.name, w.who, r) : null;
    if (who === undefined) continue;
    const by = w.until ? readInSight(e, k.name, w.until, r) : null;
    out.push({
      id: r.id,
      wait: w.name,
      who,
      ...(w.who ? {} : { role: w.on }),
      by: by === undefined ? null : by,
      ...(w.say ? { say: w.say } : {}),
    });
  }
  return out;
};
export const isDone = (x: Cx, k: CKind, r: Rec): boolean =>
  !!r.undone || !k.done || run(x, k.done, r) === true;
/** Everyone this record is waiting on now, and until when. */
export const waitsFor = (x: Cx, k: CKind, r: Rec): Waiting[] =>
  !k.waits.length || isDone(x, k, r)
    ? []
    : k.waits
        .filter((w) => !w.while || run(x, w.while, r) === true)
        .map((w) => ({
          id: r.id,
          wait: w.name,
          who: w.who ? run(x, w.who, r) : null,
          ...(w.who ? {} : { role: w.on }),
          by: w.until ? run(x, w.until, r) : null,
          ...(w.say ? { say: w.say } : {}),
        }));
export const waiting = (x: Cx, k: CKind, r: Rec): boolean => waitsFor(x, k, r).length > 0;
