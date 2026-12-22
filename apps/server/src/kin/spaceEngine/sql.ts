// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// sql.ts: writes SQL from the same typed tree engine.ts reads. No definition supplies SQL of its own.
import { DatabaseSync } from "node:sqlite";
import type { C, Node } from "./lang.ts";
import {
  allReads,
  DECIMALS,
  grantOf,
  listOpen,
  mayRead,
  nextMonth,
  topAggs,
  type Person,
  type State,
  type View,
} from "./engine.ts";
const q = (s: string) => `"${s.replaceAll('"', '""')}"`,
  str = (s: string) => `'${s.replaceAll("'", "''")}'`,
  tab = (k: string) => q("t_" + k);
type O = { role?: string; cur?: string; period?: "in" | "none" }; // role: only records this role may open
let n0 = 0;
const alias = () => `x${++n0}`;
export function seeSql(c: C, role: string, kind: string, a: string): string {
  const k = c.kinds[kind];
  if (k.part) {
    const p = alias();
    return `EXISTS (SELECT 1 FROM ${tab(k.part.to)} ${p} WHERE ${p}.id = ${a}.${q(k.part.field)} AND ${seeSql(c, role, k.part.to, p)})`;
  }
  const g = c.roles[role]?.[kind];
  return !g ? "0" : g.see ? `COALESCE(${sql(c, g.see, a, {})}, 0)` : "1";
}
const curSql = (c: C, kind: string, a: string, path: string): string => {
  const [l, ...rest] = path.slice(1).split(".").filter(Boolean);
  if (!l) return `${a}.cur`;
  const to = (c.kinds[kind].fields[l].ty as { to: string }).to,
    p = alias();
  return `(SELECT ${curSql(c, to, p, "@" + rest.join("."))} FROM ${tab(to)} ${p} WHERE ${p}.id = ${a}.${q(l)})`;
};
export function sql(c: C, n: Node, a: string, o: O): string {
  const s = (m: Node) => sql(c, m, a, o);
  switch (n.op) {
    case "lit":
      return typeof n.v === "number"
        ? n.ty.t === "num" && n.v !== 0 && !Number.isInteger(n.v)
          ? String(n.v)
          : String(n.v)
        : str(n.v);
    case "today":
      return ":today";
    case "me":
      return ":me";
    case "stage":
      return `${a}.stage`;
    case "field":
      return `${a}.${q(n.name)}`;
    case "value":
      return sql(c, c.kinds[n.kind].values[n.name].node, a, { ...o, period: undefined });
    case "via": {
      const p = alias();
      return `(SELECT ${sql(c, n.x, p, o)} FROM ${tab(n.to)} ${p} WHERE ${p}.id = ${a}.${q(n.link)} AND ${p}.undone IS NULL${o.role ? ` AND ${seeSql(c, o.role, n.to, p)}` : ""})`;
    }
    case "and":
    case "or":
      return `(${s(n.a)} ${n.op.toUpperCase()} ${s(n.b)})`;
    case "not":
      return `(NOT ${s(n.a)})`;
    case "if":
      return `(CASE ${s(n.c)} WHEN 1 THEN ${s(n.a)} WHEN 0 THEN ${s(n.b)} END)`;
    case "round":
      return `CAST(round(${s(n.a)}) AS INTEGER)`;
    case "blank":
      return `(${s(n.a)} IS NULL)`;
    case "in":
      return `(${s(n.a)} ${n.not ? "NOT " : ""}IN (${n.of.map(str).join(", ")}))`;
    case "has": {
      const p = alias();
      return `EXISTS (SELECT 1 FROM json_each(COALESCE(${s(n.a)}, '[]')) ${p} WHERE ${p}.value = ${s(n.b)})`;
    }
    case "cmp": {
      const d = (x: string) => (n.day ? `substr(${x}, 1, 10)` : x);
      return `(${d(s(n.a))} ${n.o === "!=" ? "<>" : n.o} ${d(s(n.b))})`;
    }
    case "bin": {
      if (n.ty.t === "date") {
        const u = (n.b.ty as { unit?: string }).unit ?? "days",
          m = `(${n.o === "-" ? "-" : ""}(${s(n.b)})) || ' ${{ min: "minutes", hours: "hours", days: "days" }[u]}'`;
        const d = s(n.a);
        return `(CASE WHEN length(${d}) > 10 THEN strftime('%Y-%m-%dT%H:%M', ${d}, ${m}) ELSE date(${d}, ${m}) END)`;
      }
      return n.o === "/" ? `(${s(n.a)} * 1.0 / ${s(n.b)})` : `(${s(n.a)} ${n.o} ${s(n.b)})`;
    }
    case "agg": {
      const p = alias(),
        on = n.on && o.period ? `substr(${sql(c, n.on, p, o)}, 1, 10)` : "";
      const w = [
        `${p}.undone IS NULL`,
        n.link && `${p}.${q(n.link)} = ${a}.id`,
        o.role && seeSql(c, o.role, n.kind, p),
        n.where && sql(c, n.where, p, { ...o, period: undefined }),
        on && (o.period === "in" ? `${on} >= :from AND ${on} < :to` : `${on} IS NULL`),
      ]
        .filter(Boolean)
        .join(" AND ");
      const from = `FROM ${tab(n.kind)} ${p} WHERE ${w}`;
      if (n.fn === "count") return `(SELECT COUNT(*) ${from})`;
      const item = sql(c, n.item!, p, { ...o, period: undefined }),
        ty = n.item!.ty,
        z = alias();
      const mixed =
        n.ty.t === "money" && n.ty.cur === "each" && ty.t === "money" && ty.cur !== "each";
      const row = mixed
        ? `SELECT ${item} AS v, ${curSql(c, n.kind, p, (ty as { cur: string }).cur)} AS k ${from}`
        : `SELECT ${item} AS v ${from}`;
      return `(SELECT CASE WHEN COUNT(*) = COUNT(v) THEN COALESCE(SUM(${mixed ? `CASE WHEN k = ${o.cur} THEN v ELSE 0 END` : "v"}), 0) END FROM (${row}) ${z})`;
    }
  }
}
/** An amount in several currencies comes back as one JSON object, currency to amount. */
export const column = (c: C, n: Node, a: string, o: O): string => {
  if (n.ty.t !== "money" || n.ty.cur !== "each") return sql(c, n, a, o);
  const v = alias();
  return `(SELECT json_group_object(column1, ${sql(c, n, a, { ...o, cur: `${v}.column1` })}) FROM (VALUES ${Object.keys(
    DECIMALS,
  )
    .map((x) => `(${str(x)})`)
    .join(", ")}) ${v})`;
};
export function openStore(c: C, path = ":memory:") {
  const db = new DatabaseSync(path);
  for (const k of Object.values(c.kinds)) {
    db.exec(
      `CREATE TABLE ${tab(k.name)} (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, stage TEXT, cur TEXT NOT NULL, undone TEXT${Object.values(
        k.fields,
      )
        .map(
          (f) =>
            `, ${q(f.name)} ${f.ty.t === "money" ? "INTEGER" : f.ty.t === "num" ? "REAL" : "TEXT"}`,
        )
        .join("")}) STRICT`,
    );
    for (const f of Object.values(k.fields))
      if (f.ty.t === "link")
        db.exec(`CREATE INDEX ${q(`i_${k.name}_${f.name}`)} ON ${tab(k.name)} (${q(f.name)})`);
  }
  const st = new Map<string, ReturnType<typeof db.prepare>>();
  const all = (text: string, p: Record<string, any>) => {
    let x = st.get(text);
    if (!x) st.set(text, (x = db.prepare(text)));
    return x.all(
      Object.fromEntries(Object.entries(p).filter(([k]) => new RegExp(`:${k}\\b`).test(text))),
    ) as any[];
  };
  const load = (s: State) => {
    for (const k of Object.values(c.kinds)) {
      const fs = Object.keys(k.fields),
        text = `INSERT INTO ${tab(k.name)} (id, stage, cur, undone${fs.map((f) => ", " + q(f)).join("")}) VALUES (${"?, ".repeat(3 + fs.length)}?)`;
      let x = st.get(text);
      if (!x) st.set(text, (x = db.prepare(text)));
      for (const r of s.by[k.name])
        x.run(
          r.id,
          r.stage || null,
          r.cur,
          r.undone ?? null,
          ...fs.map((f) => (Array.isArray(r.f[f]) ? JSON.stringify(r.f[f]) : (r.f[f] ?? null))),
        );
    }
  };
  return { db, all, load };
}
type Q = { text: string; node?: Node };
export type Plan = {
  figures: Record<string, { all: Q; month?: Q; none?: Q; dates: string }>;
  lists: Record<
    string,
    { page: string; count: string; total?: Q & { path: string }; cols: string[] }
  >;
  records: Record<string, { text: string; cols: string[] }>;
};
/** Every query one role's screens need. Built once per definition. */
export function plan(c: C, role: string): Plan {
  const r = role === "owner" ? undefined : role,
    out: Plan = { figures: {}, lists: {}, records: {} };
  for (const [f, { node, dated }] of Object.entries(c.figures))
    if (mayRead(c, role, allReads(c, node, ""))) {
      const one = (period?: O["period"]) => ({
        text: `SELECT ${column(c, node, "", { role: r, period })} AS v`,
        node,
      });
      out.figures[f] = {
        all: one(),
        ...(dated ? { month: one("in"), none: one("none") } : {}),
        dates: dated
          ? topAggs(node)
              .map((g) => {
                const p = alias();
                return `SELECT DISTINCT substr(${sql(c, g.on!, p, { role: r })}, 1, 7) AS m FROM ${tab(g.kind)} ${p} WHERE ${p}.undone IS NULL${r ? ` AND ${seeSql(c, r, g.kind, p)}` : ""}`;
              })
              .join(" UNION ")
          : "",
      };
    }
  const col = (kind: string, name: string, a: string): string | undefined => {
    const k = c.kinds[kind],
      g = r ? grantOf(c, r, kind)! : undefined,
      named = !!g?.show && !k.part;
    if (named && !g!.show!.has(name)) return;
    if (name === "stage") return `${a}.stage`;
    const v = k.values[name];
    if (!v) return `${a}.${q(name)}`;
    if (!r || named) return column(c, v.node, a, {});
    return mayRead(c, role, allReads(c, v.node, kind))
      ? column(c, v.node, a, { role: r })
      : undefined;
  };
  for (const l of c.lists)
    if (listOpen(c, role, l)) {
      const a = "l",
        cols = l.show.filter((x) => col(l.kind, x, a)),
        named = r && l.where && !mayRead(c, role, allReads(c, l.where, l.kind));
      const w = [
          `${a}.undone IS NULL`,
          r && seeSql(c, r, l.kind, a),
          l.where && sql(c, l.where, a, named ? {} : { role: r }),
        ]
          .filter(Boolean)
          .join(" AND "),
        from = `FROM ${tab(l.kind)} ${a} WHERE ${w}`;
      const tn =
          l.total && (c.kinds[l.kind].values[l.total]?.node ?? c.kinds[l.kind].fields[l.total]),
        path = tn && tn.ty.t === "money" ? tn.ty.cur : "home";
      const t = l.total ? col(l.kind, l.total, a) : undefined;
      out.lists[l.id] = {
        cols,
        page: `SELECT ${a}.id${cols.map((x) => `, ${col(l.kind, x, a)} AS ${q(x)}`).join("")} ${from} ORDER BY ${l.sort ? `${col(l.kind, l.sort, a)}, ` : ""}${a}.n LIMIT :size OFFSET :skip`,
        count: `SELECT COUNT(*) AS v ${from}`,
        total:
          t && l.total
            ? {
                path,
                text:
                  path === "home"
                    ? `SELECT CASE WHEN COUNT(*) = COUNT(v) THEN COALESCE(SUM(v), 0) END AS v FROM (SELECT ${t} AS v ${from})`
                    : path === "each"
                      ? `SELECT v FROM (SELECT ${t} AS v ${from})`
                      : `SELECT k, CASE WHEN COUNT(*) = COUNT(v) THEN SUM(v) END AS v FROM (SELECT ${t} AS v, ${curSql(c, l.kind, a, path)} AS k ${from}) GROUP BY k`,
              }
            : undefined,
      };
    }
  for (const k of Object.values(c.kinds)) {
    if (r && !grantOf(c, r, k.name)) continue;
    const cols = [
      ...(k.stages.length ? ["stage"] : []),
      ...Object.keys(k.fields),
      ...Object.keys(k.values),
    ].filter((x) => col(k.name, x, "l"));
    out.records[k.name] = {
      cols,
      text: `SELECT l.id${cols.map((x) => `, ${col(k.name, x, "l")} AS ${q(x)}`).join("")} FROM ${tab(k.name)} l WHERE l.undone IS NULL${r ? ` AND ${seeSql(c, r, k.name, "l")}` : ""} ORDER BY l.n`,
    };
  }
  return out;
}
const num = (v: any) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 || 0 : v);
/** One shape for both sides: empty currencies dropped, yes/no as 0/1, floats to six places. */
export const plainly = (v: any): any => {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v !== "object" || v === null) return num(v);
  if (Array.isArray(v)) return v.map(plainly);
  if (Object.keys(v).length && Object.keys(v).every((k) => k in DECIMALS)) {
    if (Object.values(v).some((x) => x === null)) return null;
    const e = Object.entries(v)
      .filter(([, x]) => x !== 0)
      .sort();
    return Object.fromEntries(e.map(([k, x]) => [k, num(x)]));
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainly(x)]));
};
export function sqlView(
  c: C,
  st: ReturnType<typeof openStore>,
  pl: Plan,
  who: Person,
  today: string,
  page = 1e9,
): Omit<View, "waits"> {
  const p = { today, me: who.name },
    out: Omit<View, "waits"> = { figures: {}, months: {}, lists: {}, records: {} };
  const un = (ty: Node["ty"] | undefined, v: any) =>
    v !== null && ty && (ty.t === "people" || (ty.t === "money" && ty.cur === "each"))
      ? JSON.parse(v)
      : v;
  const tyOf = (kind: string, x: string) =>
    x === "stage" ? undefined : (c.kinds[kind].values[x]?.node ?? c.kinds[kind].fields[x])?.ty;
  for (const [f, g] of Object.entries(pl.figures)) {
    const get = (x: Q, more = {}) => un(x.node!.ty, st.all(x.text, { ...p, ...more })[0].v);
    out.figures[f] = get(g.all);
    if (g.month) {
      out.months[f] = {};
      for (const { m } of st.all(g.dates, p))
        if (m) out.months[f][m] = get(g.month, { from: m + "-01", to: nextMonth(m) + "-01" });
      out.months[f][""] = get(g.none!);
    }
  }
  for (const [id, l] of Object.entries(pl.lists)) {
    const kind = c.lists.find((x) => x.id === id)!.kind;
    out.lists[id] = {
      count: st.all(l.count, p)[0].v,
      rows: st.all(l.page, { ...p, size: page, skip: 0 }).map((r) => ({
        id: r.id,
        ...Object.fromEntries(l.cols.map((x) => [x, un(tyOf(kind, x), r[x])])),
      })),
    };
    if (l.total) {
      const rs = st.all(l.total.text, p);
      out.lists[id].total =
        l.total.path === "home"
          ? rs[0].v
          : l.total.path === "each"
            ? rs
                .map((r) => plainly(JSON.parse(r.v)))
                .reduce((b, v) => {
                  for (const [k, x] of Object.entries(v ?? {})) b[k] = (b[k] ?? 0) + (x as number);
                  return b;
                }, {})
            : rs.some((r) => r.v === null)
              ? null
              : Object.fromEntries(rs.map((r) => [r.k, r.v]));
    }
  }
  for (const [k, r] of Object.entries(pl.records))
    out.records[k] = st.all(r.text, p).map((x) => ({
      id: x.id,
      ...Object.fromEntries(r.cols.map((y) => [y, un(tyOf(k, y), x[y])])),
    }));
  return out;
}
