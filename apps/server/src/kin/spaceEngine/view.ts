// What one person sees: figures, lists, records and what waits. The checker compares this with the database's answer.
import { fieldNode, inside, type C, type CKind, type Node } from "./lang.ts";
import {
  curAt,
  groupKey,
  merge,
  placesOf,
  run,
  type Bag,
  type Cell,
  type Cx,
  type Rec,
  type State,
} from "./reader.ts";
import { canHave, eyes, fieldFor, grantsOf, listOpen, type Eyes } from "./sight.ts";
import type { Who } from "./types.ts";

export const month = (d: string) => d.slice(0, 7);
export const nextMonth = (m: string) => {
  const [y, n] = m.split("-").map(Number) as [number, number];
  return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, "0")}`;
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
export function byMonth(x: Cx, n: Node): Record<string, Cell> {
  const months = new Set<string>();
  for (const a of topAggs(n))
    for (const r of x.s.by[a.kind]!) {
      const d = !r.undone && (!x.see || x.see(r)) ? run(x, a.on!, r) : null;
      if (typeof d === "string") months.add(month(d));
    }
  const out: Record<string, Cell> = {};
  for (const m of [...months].sort())
    out[m] = run({ ...x, from: `${m}-01`, to: `${nextMonth(m)}-01` }, n);
  out[""] = run({ ...x, from: "" }, n); // Records with no date: a period never shows these.
  return out;
}
export function byField(x: Cx, n: Node, field: string): Record<string, Cell> {
  const keys = new Set<string>();
  for (const a of topAggs(n)) {
    if (!fieldNode(x.c, a.kind, field)) return {};
    for (const r of x.s.by[a.kind]!) {
      if (r.undone || (x.see && !x.see(r))) continue;
      if (a.on && x.from !== undefined) {
        const d = (run(x, a.on, r) as string | null)?.slice(0, 10);
        if (x.from === "" ? d !== undefined : d === undefined || d < x.from || d >= x.to!) continue;
      }
      const k = groupKey(x, a.kind, field, r);
      if (k !== null) keys.add(k);
    }
  }
  const out: Record<string, Cell> = {};
  for (const k of [...keys].sort()) out[k] = run({ ...x, split: { field, key: k } }, n);
  out[""] = run({ ...x, split: { field, key: null } }, n);
  return out;
}
export type Waiting = { id: string; wait: string; who: Cell; by: Cell; say?: string };
export type View = {
  figures: Record<string, Cell>;
  months: Record<string, Record<string, Cell>>;
  splits: Record<string, Record<string, Cell>>;
  lists: Record<string, { rows: Record<string, Cell>[]; count: number; total?: Cell }>;
  records: Record<string, Record<string, Cell>[]>;
  waits: Waiting[];
};
const order = (p: Cell | undefined, q: Cell | undefined) => {
  if (p === q) return 0;
  if (p == null) return -1;
  if (q == null) return 1;
  return p < q ? -1 : 1;
};
function totalOf(c: C, s: State, kind: string, name: string, vs: [Rec, Cell][]): Cell {
  if (vs.some(([, v]) => v === null)) return null;
  const k = c.kinds[kind]!;
  const ty = (k.values[name]?.node ?? k.fields[name]!).ty;
  const path = ty.t === "money" ? ty.cur : "home";
  const bag = vs.reduce<Bag | null>((b, [r, v]) => {
    if (!b) return null;
    const more =
      path === "home" || path === "each"
        ? path === "each"
          ? (v as Bag)
          : { "": v as number }
        : { [curAt(s, r, path) ?? "?"]: v as number };
    return merge(b, more, 1, placesOf(ty));
  }, {});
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
    if (l.sort) {
      const v = new Map(rows.map((r) => [r, fieldFor(e, r, l.sort!)]));
      rows = [...rows].sort((a, b) => order(v.get(a), v.get(b)));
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
    const who = readInSight(e, k.name, w.who, r);
    if (who === undefined) continue;
    const by = w.until ? readInSight(e, k.name, w.until, r) : null;
    out.push({
      id: r.id,
      wait: w.name,
      who,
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
          who: run(x, w.who, r),
          by: w.until ? run(x, w.until, r) : null,
          ...(w.say ? { say: w.say } : {}),
        }));
export const waiting = (x: Cx, k: CKind, r: Rec): boolean => waitsFor(x, k, r).length > 0;
