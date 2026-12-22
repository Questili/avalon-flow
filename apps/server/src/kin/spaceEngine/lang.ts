// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// lang.ts: formulas become ONE typed tree. The in-memory reader (engine.ts) and the SQL writer (sql.ts) both walk it.
// It knows records, links, stages, posting, dates and currencies as types. It knows no business.
export type T =
  | { t: "num"; unit?: string; zero?: boolean }
  | { t: "money"; cur: string }
  | { t: "date"; time: boolean }
  | { t: "choice"; of: string[] }
  | { t: "text" }
  | { t: "person" }
  | { t: "people" }
  | { t: "link"; to: string }
  | { t: "file" }
  | { t: "bool" };
// A money type's currency: "home"; "@" this record's own; "@a.b" that of the record reached by those links; "each" a list, one amount per currency.
export type Node = { ty: T } & (
  | { op: "lit"; v: string | number }
  | { op: "today" }
  | { op: "me" }
  | { op: "stage"; kind: string }
  | { op: "field"; kind: string; name: string }
  | { op: "value"; kind: string; name: string }
  | { op: "via"; link: string; to: string; x: Node }
  | { op: "bin"; o: "+" | "-" | "*" | "/"; a: Node; b: Node }
  | { op: "cmp"; o: "=" | "!=" | "<" | "<=" | ">" | ">="; day: boolean; a: Node; b: Node }
  | { op: "in"; not: boolean; a: Node; of: string[] }
  | { op: "has"; a: Node; b: Node }
  | { op: "and" | "or"; a: Node; b: Node }
  | { op: "not"; a: Node }
  | { op: "if"; c: Node; a: Node; b: Node }
  | { op: "round"; a: Node }
  | { op: "blank"; a: Node }
  | {
      op: "agg";
      fn: "sum" | "count";
      kind: string;
      link?: string;
      item?: Node;
      on?: Node;
      where?: Node;
    }
);
export type Step = { up: string; to: string } | { down: string; link: string } | { all: string };
export type Read = { steps: Step[]; kind: string; name: string };
export class Problem extends Error {
  place: string;
  fits: string[];
  constructor(place: string, say: string, fits: string[] = []) {
    super(say);
    this.place = place;
    this.fits = fits;
  }
}

export type FieldDef = {
  type: string;
  need?: boolean;
  start?: string;
  of?: string[];
  to?: string;
  part?: boolean;
  many?: boolean;
  time?: boolean;
  unit?: string;
  signed?: boolean;
  lasts?: string;
  currency?: string;
  pattern?: string;
  at?: string;
};
export type KindDef = {
  title?: string;
  posted?: boolean;
  currency?: string;
  fields: Record<string, FieldDef>;
  stages?: Record<string, { locks?: boolean }>;
  moves?: Record<
    string,
    { from: string[]; to: string; asks?: string[]; tap?: boolean; on?: string }
  >;
  values?: Record<string, string>;
  rules?: Record<string, { say: string; is: string }>;
  unique?: string[] | { fields: string[]; where?: string; say?: string };
  same?: string[];
  apart?: { by: string[]; from: string; to: string; where?: string; say?: string };
  done?: string;
  waits?: { on: string; by?: string; while?: string };
  repeats?: string;
  prints?: string[];
};
export type Grant = { see: string; show?: string | string[]; do?: string[] };
export type ListDef = {
  list: string;
  where?: string;
  show?: string[];
  as?: string[];
  by?: string;
  on?: string;
  sort?: string;
  total?: string;
};
export type Def = {
  space: string;
  name: string;
  kinds: Record<string, KindDef>;
  figures?: Record<string, string>;
  roles?: Record<string, Record<string, Grant>>;
  screens?: Record<string, Record<string, unknown>>;
  examples?: { say: string; today: string; me?: string; steps: Record<string, any>[] }[];
};

// ---------- text to a plain tree ----------
type Raw = { op: string; [k: string]: any };
function parse(src: string, place: string): Raw {
  const toks: { k: string; v: string }[] = [];
  const re =
    /\s*(?:('(?:[^'])*')|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z_0-9]*)|(<=|>=|!=|[=<>+\-*/(),.]))/y;
  let at = 0;
  while (src.slice(at).trim()) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m)
      throw new Problem(place, `Can't read "${src.slice(at).trim().slice(0, 20)}" in: ${src}`);
    toks.push(
      m[1] !== undefined
        ? { k: "str", v: m[1].slice(1, -1) }
        : m[2] !== undefined
          ? { k: "num", v: m[2] }
          : m[3] !== undefined
            ? { k: "id", v: m[3] }
            : { k: "sym", v: m[4] },
    );
    at = re.lastIndex;
  }
  let i = 0;
  const is = (v: string) => toks[i] && toks[i].k !== "str" && toks[i].v === v;
  const take = (v: string) => {
    if (!is(v))
      throw new Problem(
        place,
        `Expected "${v}" ${toks[i] ? `before "${toks[i].v}"` : "at the end"} in: ${src}`,
      );
    i++;
  };
  const id = () => {
    if (toks[i]?.k !== "id") throw new Problem(place, `Expected a name in: ${src}`);
    return toks[i++].v;
  };
  const or = (): Raw => {
    let a = and();
    while (is("or")) {
      i++;
      a = { op: "or", a, b: and() };
    }
    return a;
  };
  const and = (): Raw => {
    let a = not();
    while (is("and")) {
      i++;
      a = { op: "and", a, b: not() };
    }
    return a;
  };
  const not = (): Raw => {
    if (is("not")) {
      i++;
      return { op: "not", a: not() };
    }
    return cmp();
  };
  const cmp = (): Raw => {
    const a = add();
    for (const o of ["<=", ">=", "!=", "=", "<", ">"])
      if (is(o)) {
        i++;
        return { op: "cmp", o, a, b: add() };
      }
    if (is("has")) {
      i++;
      return { op: "has", a, b: add() };
    }
    let neg = false;
    if (is("not") && toks[i + 1]?.v === "in") {
      neg = true;
      i++;
    }
    if (is("in")) {
      i++;
      take("(");
      const of: string[] = [];
      do {
        if (toks[i]?.k !== "str") throw new Problem(place, `"in" needs quoted choices in: ${src}`);
        of.push(toks[i++].v);
      } while (is(",") && ++i);
      take(")");
      return { op: "in", not: neg, a, of };
    }
    return a;
  };
  const add = (): Raw => {
    let a = mul();
    while (is("+") || is("-")) {
      const o = toks[i++].v;
      a = { op: "bin", o, a, b: mul() };
    }
    return a;
  };
  const mul = (): Raw => {
    let a = prim();
    while (is("*") || is("/")) {
      const o = toks[i++].v;
      a = { op: "bin", o, a, b: prim() };
    }
    return a;
  };
  const prim = (): Raw => {
    const t = toks[i];
    if (!t) throw new Problem(place, `The formula ends too soon: ${src}`);
    if (is("(")) {
      i++;
      const x = or();
      take(")");
      return x;
    }
    if (is("-")) {
      i++;
      return { op: "bin", o: "-", a: { op: "num", v: 0 }, b: prim() };
    }
    if (t.k === "num") {
      i++;
      return { op: "num", v: Number(t.v) };
    }
    if (t.k === "str") {
      i++;
      return { op: "str", v: t.v };
    }
    const name = id();
    if (is("(")) {
      i++;
      if (name === "sum" || name === "count") {
        const kind = id();
        let item: string | undefined, on: Raw | undefined, where: Raw | undefined;
        if (is(".")) {
          i++;
          item = id();
        }
        if (is("on")) {
          i++;
          on = prim();
        }
        if (is("where")) {
          i++;
          where = or();
        }
        take(")");
        return { op: "agg", fn: name, kind, item, on, where };
      }
      const args = [or()];
      while (is(",")) {
        i++;
        args.push(or());
      }
      take(")");
      return { op: "call", fn: name, args };
    }
    const parts = [name];
    while (is(".")) {
      i++;
      parts.push(id());
    }
    return { op: "name", parts };
  };
  const x = or();
  if (i < toks.length)
    throw new Problem(
      place,
      `Left over: "${toks
        .slice(i)
        .map((t) => t.v)
        .join(" ")}" in: ${src}`,
    );
  return x;
}

// ---------- the compiled definition ----------
export type Field = { name: string; ty: T; d: FieldDef; start?: Node };
export type Val = { name: string; node: Node; i: number };
export type Rule = { name: string; say: string; kind: string; node: Node; reads: Read[] };
export type Uniq = { fields: string[]; where?: Node; say: string; reads: Read[] };
export type Apart = {
  by: string[];
  from: Node;
  to: Node;
  where?: Node;
  say: string;
  reads: Read[];
};
export type CKind = {
  name: string;
  d: KindDef;
  fields: Record<string, Field>;
  values: Record<string, Val>;
  rules: Rule[];
  unique?: Uniq;
  apart?: Apart;
  same?: string[];
  done?: Node;
  waits?: { on: string; by?: string; while?: Node };
  part?: { field: string; to: string };
  stages: string[];
  cur: string;
};
export type CGrant = { see?: Node; show?: Set<string>; do: Set<string> };
export type CList = {
  id: string;
  kind: string;
  where?: Node;
  show: string[];
  sort?: string;
  total?: string;
};
export type C = {
  def: Def;
  kinds: Record<string, CKind>;
  figures: Record<string, { node: Node; dated: boolean }>;
  roles: Record<string, Record<string, CGrant>>;
  lists: CList[];
};

const near = (want: string, names: string[]) => {
  const d = (a: string, b: string) => {
    let p = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const c = [i];
      for (let j = 1; j <= b.length; j++)
        c[j] = Math.min(c[j - 1] + 1, p[j] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      p = c;
    }
    return p[b.length];
  };
  return [...names].sort((a, b) => d(want, a) - d(want, b)).slice(0, 6);
};
export const show = (t: T): string =>
  t.t === "money"
    ? `money (${t.cur === "home" ? "home currency" : t.cur === "each" ? "several currencies" : t.cur === "@" ? "this record's currency" : `currency of ${t.cur.slice(1)}`})`
    : t.t === "num"
      ? `a number${t.unit ? ` of ${t.unit}` : ""}`
      : t.t === "choice"
        ? `a choice of ${t.of.map((x) => `'${x}'`).join(", ")}`
        : t.t === "link"
          ? `a link to ${t.to}`
          : t.t === "date"
            ? t.time
              ? "a moment"
              : "a day"
            : t.t === "people"
              ? "a list of people"
              : `a ${t.t === "bool" ? "yes/no test" : t.t}`;

export function compile(def: Def): { c: C; problems: Problem[] } {
  const problems: Problem[] = [];
  const guard = <X>(f: () => X): X | undefined => {
    try {
      return f();
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      problems.push(e);
      return undefined;
    }
  };
  const kinds: Record<string, CKind> = {};
  const kindOf = (k: string, place: string) =>
    kinds[k] ??
    (() => {
      throw new Problem(place, `There is no kind "${k}".`, near(k, Object.keys(def.kinds)));
    })();
  const kindCur = (k: string, place: string, seen: string[] = []): string => {
    const cur = def.kinds[k].currency;
    if (!cur || cur === "home") return "home";
    if (cur === "own") return "@";
    const to = def.kinds[k].fields[cur]?.to;
    if (!to || !def.kinds[to])
      throw new Problem(place, `"${cur}" is not a link, so ${k} can't take its currency from it.`, [
        "home",
        "own",
        ...Object.keys(def.kinds[k].fields).filter((f) => def.kinds[k].fields[f].type === "link"),
      ]);
    if (seen.includes(k)) throw new Problem(place, `The currency of ${k} is defined by itself.`);
    return hop(cur, kindCur(to, place, [...seen, k]));
  };
  const hop = (link: string, cur: string) =>
    cur === "home" || cur === "each" ? cur : cur === "@" ? "@" + link : `@${link}.${cur.slice(1)}`;
  const fieldType = (k: string, f: string, d: FieldDef, place: string): T => {
    switch (d.type) {
      case "text":
      case "serial":
        return { t: "text" };
      case "number":
        return { t: "num", unit: d.unit };
      case "money":
        return { t: "money", cur: d.currency === "home" ? "home" : kindCur(k, place) };
      case "date":
        return { t: "date", time: !!d.time };
      case "choice":
        if (!d.of?.length) throw new Problem(place, "A choice needs its options in `of`.");
        return { t: "choice", of: d.of.map(String) };
      case "person":
        return { t: d.many ? "people" : "person" };
      case "file":
        return { t: "file" };
      case "link":
        if (!d.to || !def.kinds[d.to])
          throw new Problem(
            place,
            `This links to "${d.to}", which does not exist.`,
            near(d.to ?? "", Object.keys(def.kinds)),
          );
        if (d.many)
          throw new Problem(
            place,
            "A link holds one record here. Make a kind that links to both sides.",
          );
        return { t: "link", to: d.to };
      default:
        throw new Problem(place, `There is no field type "${d.type}".`, [
          "text",
          "number",
          "money",
          "date",
          "choice",
          "person",
          "link",
          "file",
          "serial",
        ]);
    }
  };
  type Scope = { kind?: string; place: string; stack: string[]; dates?: boolean };
  const names = (k: string) => [
    ...(kinds[k].stages.length ? ["stage"] : []),
    ...Object.keys(kinds[k].fields),
    ...Object.keys(def.kinds[k].values ?? {}),
  ];
  const valueNode = (k: string, v: string, stack: string[], place: string): Val => {
    const ck = kinds[k],
      have = ck.values[v];
    if (have) return have;
    const me = `${k}.${v}`;
    if (stack.includes(me))
      throw new Problem(
        place,
        `These formulas go round in a circle: ${[...stack.slice(stack.indexOf(me)), me].join(" → ")}.`,
      );
    const node = type(parse(def.kinds[k].values![v], `kinds.${k}.values.${v}`), {
      kind: k,
      place: `kinds.${k}.values.${v}`,
      stack: [...stack, me],
    });
    return (ck.values[v] = { name: v, node, i: Object.keys(def.kinds[k].values!).indexOf(v) });
  };
  const lookup = (k: string, n: string, s: Scope): Node => {
    if (n === "stage" && kinds[k].stages.length)
      return { op: "stage", kind: k, ty: { t: "choice", of: kinds[k].stages } };
    if (kinds[k].fields[n]) return { op: "field", kind: k, name: n, ty: kinds[k].fields[n].ty };
    if (def.kinds[k].values?.[n] !== undefined)
      return { op: "value", kind: k, name: n, ty: valueNode(k, n, s.stack, s.place).node.ty };
    throw new Problem(s.place, `${k} has no "${n}".`, near(n, names(k)));
  };
  const isZero = (t: T) => t.t === "num" && !!t.zero;
  const same = (a: T, b: T, s: Scope, doing: string): T => {
    if (isZero(a) && (b.t === "money" || b.t === "num"))
      return b.t === "num" && !b.zero ? b : isZero(b) ? a : b;
    if (isZero(b) && (a.t === "money" || a.t === "num")) return a;
    if (a.t === "money" && b.t === "money") {
      if (a.cur !== b.cur)
        throw new Problem(s.place, `Can't ${doing} ${show(a)} and ${show(b)}.`, [
          "amounts in one currency",
        ]);
      return a;
    }
    if (a.t === "num" && b.t === "num") {
      if (a.unit && b.unit && a.unit !== b.unit)
        throw new Problem(s.place, `Can't ${doing} ${a.unit} and ${b.unit}.`);
      return { t: "num", unit: a.unit ?? b.unit };
    }
    if (a.t === "date" && b.t === "date") return { t: "date", time: a.time && b.time };
    if (a.t === "choice" && b.t === "choice")
      return { t: "choice", of: [...new Set([...a.of, ...b.of])] };
    if ((a.t === "text" && b.t === "choice") || (a.t === "choice" && b.t === "text"))
      return { t: "text" };
    if (a.t === "link" && b.t === "link" && a.to !== b.to)
      throw new Problem(s.place, `Can't ${doing} ${show(a)} and ${show(b)}.`);
    if (a.t === b.t) return a;
    throw new Problem(
      s.place,
      `Can't ${doing} ${show(a)} and ${show(b)}.`,
      a.t === "money" || b.t === "money" ? ["0, or another amount in the same currency"] : [],
    );
  };
  const want = (n: Node, t: T["t"], s: Scope, what: string) => {
    if (n.ty.t !== t)
      throw new Problem(
        s.place,
        `${what} must be ${t === "bool" ? "a yes/no test" : t}, but this is ${show(n.ty)}.`,
      );
    return n;
  };
  const type = (r: Raw, s: Scope): Node => {
    switch (r.op) {
      case "num":
        return { op: "lit", v: r.v, ty: { t: "num", zero: r.v === 0 } };
      case "str":
        return { op: "lit", v: r.v, ty: { t: "choice", of: [r.v] } };
      case "and":
      case "or":
        return {
          op: r.op,
          a: want(type(r.a, s), "bool", s, `Each side of "${r.op}"`),
          b: want(type(r.b, s), "bool", s, `Each side of "${r.op}"`),
          ty: { t: "bool" },
        };
      case "not":
        return {
          op: "not",
          a: want(type(r.a, s), "bool", s, `What follows "not"`),
          ty: { t: "bool" },
        };
      case "name": {
        const [a, b, more] = r.parts as string[];
        if (more)
          throw new Problem(
            s.place,
            `"${r.parts.join(".")}" takes two steps. Add a value on the record in between.`,
          );
        if (!b && a === "today") return { op: "today", ty: { t: "date", time: false } };
        if (!b && a === "me") return { op: "me", ty: { t: "person" } };
        if (!s.kind)
          throw new Problem(
            s.place,
            `"${r.parts.join(".")}" stands alone. A figure reads records with sum or count.`,
            Object.keys(def.kinds).map((k) => `count(${k})`),
          );
        if (!b) return lookup(s.kind, a, s);
        const f = kinds[s.kind].fields[a];
        if (f?.ty.t !== "link")
          throw new Problem(
            s.place,
            def.kinds[a]
              ? `Many ${a} can point here, so read them with sum or count.`
              : `${s.kind} has no link "${a}".`,
            def.kinds[a]
              ? [`sum(${a}.${b})`, `count(${a})`]
              : near(
                  a,
                  Object.values(kinds[s.kind].fields)
                    .filter((x) => x.ty.t === "link")
                    .map((x) => x.name),
                ),
          );
        const x = lookup(f.ty.to, b, s);
        return {
          op: "via",
          link: a,
          to: f.ty.to,
          x,
          ty: x.ty.t === "money" ? { t: "money", cur: hop(a, x.ty.cur) } : x.ty,
        };
      }
      case "agg": {
        const ck = kindOf(r.kind, s.place);
        let link: string | undefined;
        if (s.kind) {
          const ways = Object.values(ck.fields)
            .filter((f) => f.ty.t === "link" && f.ty.to === s.kind)
            .map((f) => f.name);
          if (ways.length !== 1)
            throw new Problem(
              s.place,
              ways.length
                ? `${r.kind} links to ${s.kind} in ${ways.length} ways, so it isn't clear which to use.`
                : `${r.kind} has no link to ${s.kind}.`,
              ways,
            );
          link = ways[0];
        }
        const inner: Scope = { kind: r.kind, place: s.place, stack: s.stack };
        if (r.fn === "sum" && !r.item)
          throw new Problem(
            s.place,
            `Say what to add up: sum(${r.kind}.something).`,
            names(r.kind).filter((n) => ["money", "num"].includes(lookup(r.kind, n, inner).ty.t)),
          );
        const item = r.item ? lookup(r.kind, r.item, inner) : undefined;
        if (item && !["money", "num"].includes(item.ty.t))
          throw new Problem(s.place, `Can't add up ${r.kind}.${r.item}: it is ${show(item.ty)}.`);
        if (r.on && !s.dates)
          throw new Problem(
            s.place,
            "`on` belongs in a figure. A record's own value isn't split by date.",
          );
        const on = r.on ? want(type(r.on, inner), "date", s, "`on`") : undefined;
        const where = r.where ? want(type(r.where, inner), "bool", s, "`where`") : undefined;
        let ty: T = r.fn === "count" ? { t: "num" } : item!.ty;
        if (ty.t === "money" && ty.cur !== "home")
          ty = {
            t: "money",
            cur:
              ty.cur !== "each" && link && (ty.cur === "@" + link || ty.cur.startsWith(`@${link}.`))
                ? "@" + ty.cur.slice(link.length + 2)
                : "each",
          };
        return {
          op: "agg",
          fn: r.fn,
          kind: r.kind,
          link,
          item: r.fn === "sum" ? item : undefined,
          on,
          where,
          ty,
        };
      }
      case "call": {
        const n = { if: 3, round: 1, blank: 1 }[r.fn as "if"];
        if (!n)
          throw new Problem(s.place, `There is no function "${r.fn}".`, [
            "if",
            "round",
            "blank",
            "sum",
            "count",
          ]);
        if (r.args.length !== n)
          throw new Problem(
            s.place,
            `${r.fn} takes ${n} part${n > 1 ? "s" : ""}, not ${r.args.length}.`,
          );
        const a = r.args.map((x: Raw) => type(x, s)) as Node[];
        if (r.fn === "if")
          return {
            op: "if",
            c: want(a[0], "bool", s, "The first part of if"),
            a: a[1],
            b: a[2],
            ty: same(a[1].ty, a[2].ty, s, "choose between"),
          };
        if (r.fn === "blank") return { op: "blank", a: a[0], ty: { t: "bool" } };
        if (
          (a[0].ty.t !== "money" && a[0].ty.t !== "num") ||
          (a[0].ty.t === "money" && a[0].ty.cur === "each")
        )
          throw new Problem(s.place, `Can't round ${show(a[0].ty)}.`);
        return { op: "round", a: a[0], ty: a[0].ty };
      }
      case "bin": {
        const a = type(r.a, s),
          b = type(r.b, s),
          o = r.o as "+";
        if (o === "+" || o === "-") {
          if (a.ty.t === "date" && b.ty.t === "num") {
            const units = a.ty.time ? ["min", "hours", "days"] : ["days"];
            if (!units.includes(b.ty.unit ?? "days"))
              throw new Problem(s.place, `Can't add ${show(b.ty)} to ${show(a.ty)}.`, units);
            return { op: "bin", o, a, b, ty: a.ty };
          }
          const ty = same(a.ty, b.ty, s, o === "+" ? "add" : "subtract");
          if (ty.t !== "money" && ty.t !== "num")
            throw new Problem(s.place, `Can't ${o === "+" ? "add" : "subtract"} ${show(ty)}.`);
          return { op: "bin", o, a, b, ty: ty.t === "num" ? { t: "num", unit: ty.unit } : ty };
        }
        if ([a, b].some((x) => x.ty.t === "money" && x.ty.cur === "each"))
          throw new Problem(s.place, "Amounts in several currencies can only be listed or added.");
        if (a.ty.t === "money" && b.ty.t === "money") {
          if (o === "*") throw new Problem(s.place, "Can't multiply money by money.");
          same(a.ty, b.ty, s, "divide");
          return { op: "bin", o, a, b, ty: { t: "num" } };
        }
        if (a.ty.t === "money" && b.ty.t === "num") return { op: "bin", o, a, b, ty: a.ty };
        if (a.ty.t === "num" && b.ty.t === "money" && (o as string) === "*")
          return { op: "bin", o, a, b, ty: b.ty };
        if (a.ty.t === "num" && b.ty.t === "num") return { op: "bin", o, a, b, ty: { t: "num" } };
        throw new Problem(
          s.place,
          `Can't ${(o as string) === "*" ? "multiply" : "divide"} ${show(a.ty)} and ${show(b.ty)}.`,
        );
      }
      case "cmp": {
        const a = type(r.a, s),
          b = type(r.b, s),
          ty = same(a.ty, b.ty, s, "compare");
        if (ty.t === "money" && ty.cur === "each")
          throw new Problem(
            s.place,
            "Amounts in several currencies can't be compared with one amount.",
          );
        if (!["=", "!="].includes(r.o) && !["num", "money", "date"].includes(ty.t))
          throw new Problem(s.place, `"${r.o}" needs numbers, money or dates, not ${show(ty)}.`);
        if (ty.t === "people") throw new Problem(s.place, "Use `has` with a list of people.");
        if (a.ty.t === "choice" && b.ty.t === "choice")
          for (const [x, y] of [
            [a, b],
            [b, a],
          ] as const)
            if (
              x.op === "lit" &&
              !y.ty.t.startsWith("lit") &&
              !(y.ty as { of: string[] }).of.includes(String(x.v))
            )
              throw new Problem(
                s.place,
                `"${x.v}" is never one of its choices.`,
                (y.ty as { of: string[] }).of,
              );
        return {
          op: "cmp",
          o: r.o,
          a,
          b,
          day: a.ty.t === "date" && b.ty.t === "date" && !(a.ty.time && b.ty.time),
          ty: { t: "bool" },
        };
      }
      case "in": {
        const a = type(r.a, s);
        if (a.ty.t !== "choice")
          throw new Problem(s.place, `"in" needs a choice, not ${show(a.ty)}.`);
        const of = a.ty.of;
        for (const x of r.of)
          if (!of.includes(x))
            throw new Problem(s.place, `"${x}" is never one of its choices.`, of);
        return { op: "in", not: r.not, a, of: r.of, ty: { t: "bool" } };
      }
      case "has":
        return {
          op: "has",
          a: want(type(r.a, s), "people", s, "Before `has`"),
          b: want(type(r.b, s), "person", s, "After `has`"),
          ty: { t: "bool" },
        };
    }
    throw new Error(r.op);
  };
  const formula = (src: unknown, place: string, kind?: string, dates = false) =>
    type(parse(String(src), place), { kind, place, stack: [], dates });

  for (const [k, d] of Object.entries(def.kinds))
    kinds[k] = {
      name: k,
      d,
      fields: {},
      values: {},
      rules: [],
      stages: Object.keys(d.stages ?? {}),
      cur: "home",
    };
  for (const [k, d] of Object.entries(def.kinds)) {
    guard(() => {
      kinds[k].cur = kindCur(k, `kinds.${k}.currency`);
    });
    for (const [f, fd] of Object.entries(d.fields))
      guard(() => {
        kinds[k].fields[f] = { name: f, ty: fieldType(k, f, fd, `kinds.${k}.fields.${f}`), d: fd };
        if (fd.part) kinds[k].part = { field: f, to: fd.to! };
      });
  }
  for (const [k, d] of Object.entries(def.kinds)) {
    const ck = kinds[k],
      at = `kinds.${k}`;
    const needs = (list: string[], place: string) => {
      for (const f of list)
        if (!ck.fields[f])
          throw new Problem(place, `${k} has no field "${f}".`, near(f, Object.keys(ck.fields)));
      return list;
    };
    for (const f of Object.values(ck.fields))
      if (f.d.start !== undefined)
        guard(() => {
          const p = `${at}.fields.${f.name}.start`,
            n = formula(f.d.start, p, k);
          if (
            n.ty.t === "choice" &&
            f.ty.t === "choice" &&
            n.ty.of.some((x) => !(f.ty as { of: string[] }).of.includes(x))
          )
            throw new Problem(p, `Starts with something that isn't one of its choices.`, f.ty.of);
          same(f.ty, n.ty, { place: p, stack: [] }, "start");
          f.start = n;
        });
    for (const v of Object.keys(d.values ?? {}))
      guard(() => valueNode(k, v, [], `${at}.values.${v}`));
    for (const [r, x] of Object.entries(d.rules ?? {}))
      guard(() => {
        const p = `${at}.rules.${r}`,
          node = want(formula(x.is, p, k), "bool", { place: p, stack: [] }, "A rule");
        ck.rules.push({ name: r, say: x.say, kind: k, node, reads: [] });
      });
    if (d.unique)
      guard(() => {
        const u = Array.isArray(d.unique) ? { fields: d.unique } : d.unique!,
          p = `${at}.unique`;
        ck.unique = {
          fields: needs(u.fields, p),
          where:
            "where" in u && u.where
              ? want(formula(u.where, p, k), "bool", { place: p, stack: [] }, "`where`")
              : undefined,
          say: ("say" in u && u.say) || "This is already here.",
          reads: [],
        };
      });
    // `lasts` on a date turns `unique` into "no two overlap": the same check as `apart`.
    const span = ck.unique?.fields.find((f) => ck.fields[f].d.lasts);
    if (span)
      guard(() => {
        const p = `${at}.unique`,
          u = ck.unique!;
        ck.apart = {
          by: u.fields.filter((f) => f !== span),
          from: formula(span, p, k),
          to: formula(`${span} + ${ck.fields[span].d.lasts}`, p, k),
          where: u.where,
          say: u.say,
          reads: [],
        };
        ck.unique = undefined;
      });
    if (d.apart)
      guard(() => {
        const p = `${at}.apart`,
          u = d.apart!,
          s = { place: p, stack: [] };
        ck.apart = {
          by: needs(u.by, p),
          from: want(formula(u.from, p, k), "date", s, "`from`"),
          to: want(formula(u.to, p, k), "date", s, "`to`"),
          where: u.where ? want(formula(u.where, p, k), "bool", s, "`where`") : undefined,
          say: u.say ?? "These overlap.",
          reads: [],
        };
      });
    if (d.same)
      guard(() => {
        if (!d.posted)
          throw new Problem(`${at}.same`, "`same` belongs on a posted kind. Use `unique`.");
        ck.same = needs(d.same!, `${at}.same`);
      });
    if (d.done)
      guard(() => {
        ck.done = want(
          formula(d.done, `${at}.done`, k),
          "bool",
          { place: `${at}.done`, stack: [] },
          "`done`",
        );
      });
    if (d.waits)
      guard(() => {
        const p = `${at}.waits`;
        if (!d.done) throw new Problem(p, "Say when a record is done, or it waits for ever.");
        needs([d.waits!.on, ...(d.waits!.by ? [d.waits!.by] : [])], p);
        if (ck.fields[d.waits!.on].ty.t !== "person")
          throw new Problem(p, "`on` must be one person.");
        ck.waits = {
          on: d.waits!.on,
          by: d.waits!.by,
          while: d.waits!.while ? formula(d.waits!.while, p, k) : undefined,
        };
      });
    if (d.posted && (d.stages || d.moves))
      problems.push(new Problem(at, "A posted record has no stages. It is added or reversed."));
    for (const [m, x] of Object.entries(d.moves ?? {}))
      guard(() => {
        const p = `${at}.moves.${m}`;
        for (const st of [...x.from, x.to])
          if (!ck.stages.includes(st))
            throw new Problem(p, `There is no stage "${st}".`, near(st, ck.stages));
        needs(x.asks ?? [], p + ".asks");
      });
    for (const f of Object.values(ck.fields))
      if (f.d.type === "serial" && f.d.at && !d.moves?.[f.d.at])
        problems.push(
          new Problem(
            `${at}.fields.${f.name}.at`,
            `There is no move "${f.d.at}".`,
            near(f.d.at, Object.keys(d.moves ?? {})),
          ),
        );
  }
  const figures: C["figures"] = {};
  for (const [f, src] of Object.entries(def.figures ?? {}))
    guard(() => {
      const place = `figures.${f}`,
        node = formula(src, place, undefined, true);
      let dated = true;
      walk(node, (n) => {
        if (n.op !== "agg" || n.link) return;
        if (!n.on) dated = false;
        if (n.item?.op === "value" && onlyPosted(kinds, n.item))
          throw new Problem(
            place,
            `${n.kind}.${n.item.name} only adds up posted records. Add those records up here instead, so nothing that happens to ${n.kind} can hide them.`,
          );
      });
      figures[f] = { node, dated };
    });
  const roles: C["roles"] = {};
  for (const [r, grants] of Object.entries(def.roles ?? {})) {
    roles[r] = {};
    for (const [k, g] of Object.entries(grants))
      guard(() => {
        const p = `roles.${r}.${k}`,
          ck = kindOf(k, p),
          d = def.kinds[k];
        const can = [
          ...(d.posted ? ["add", "reverse"] : ["add", "edit"]),
          ...Object.keys(d.moves ?? {}),
        ];
        for (const x of g.do ?? [])
          if (!can.includes(x))
            throw new Problem(p + ".do", `${k} has nothing called "${x}".`, near(x, can));
        if (Array.isArray(g.show))
          for (const x of g.show)
            if (!names(k).includes(x))
              throw new Problem(p + ".show", `${k} has no "${x}".`, near(x, names(k)));
        if (ck.part) throw new Problem(p, `${k} are part of ${ck.part.to} and follow them.`);
        roles[r][k] = {
          see:
            g.see === "all"
              ? undefined
              : want(formula(g.see, p + ".see", k), "bool", { place: p, stack: [] }, "`see`"),
          show: Array.isArray(g.show) ? new Set(g.show) : undefined,
          do: new Set(g.do ?? []),
        };
      });
  }
  const lists: CList[] = [];
  for (const [scr, blocks] of Object.entries(def.screens ?? {}))
    for (const [b, x] of Object.entries(blocks as Record<string, any>))
      guard(() => {
        const p = `screens.${scr}.${b}`;
        if (typeof x !== "object") return;
        for (const f of x.figures ?? []) {
          const m = /^(\w+)(?: (in|by) (\w+))?$/.exec(f);
          if (!m || !(def.figures ?? {})[m[1]])
            throw new Problem(
              p,
              `There is no figure "${f}".`,
              near(f, Object.keys(def.figures ?? {})),
            );
          if (m[2] && figures[m[1]] && !figures[m[1]].dated)
            throw new Problem(
              p,
              `"${m[1]}" has a part with no date, so it can't be split by period.`,
              [`add "on" to each part of figures.${m[1]}`],
            );
        }
        if (!x.list) return;
        kindOf(x.list, p);
        const all = names(x.list);
        for (const n of [
          ...(x.show ?? []),
          ...["by", "on", "sort", "total"].flatMap((q) => (x[q] ? [x[q]] : [])),
        ])
          if (!all.includes(n)) throw new Problem(p, `${x.list} has no "${n}".`, near(n, all));
        lists.push({
          id: `${scr}.${b}`,
          kind: x.list,
          where: x.where
            ? want(
                formula(x.where, p + ".where", x.list),
                "bool",
                { place: p, stack: [] },
                "`where`",
              )
            : undefined,
          show: x.show ?? all,
          sort: x.sort,
          total: x.total,
        });
      });
  const c: C = { def, kinds, figures, roles, lists };
  if (!problems.length)
    for (const ck of Object.values(kinds)) {
      for (const r of ck.rules) r.reads = reads(c, r.node, ck.name);
      for (const u of [ck.unique, ck.apart])
        if (u)
          u.reads = [
            ...("fields" in u ? u.fields : u.by).map((name) => ({
              steps: [],
              kind: ck.name,
              name,
            })),
            ...["from", "to", "where"].flatMap((q) =>
              (u as any)[q] ? reads(c, (u as any)[q], ck.name) : [],
            ),
          ];
    }
  return { c, problems };
}

export function walk(n: Node, f: (n: Node) => void) {
  f(n);
  for (const k of ["a", "b", "c", "x", "item", "on", "where"] as const) {
    const m = (n as any)[k];
    if (m && typeof m === "object" && "op" in m) walk(m, f);
  }
}
/** True when every amount in it comes from posted records, however it is filtered. */
function onlyPosted(kinds: Record<string, CKind>, n: Node): boolean {
  switch (n.op) {
    case "agg":
      return n.fn === "sum" && !!kinds[n.kind].d.posted;
    case "value":
      return !!kinds[n.kind].values[n.name] && onlyPosted(kinds, kinds[n.kind].values[n.name].node);
    case "bin":
      return onlyPosted(kinds, n.a) && onlyPosted(kinds, n.b);
    case "round":
      return onlyPosted(kinds, n.a);
    case "if": {
      const z = (x: Node) => x.op === "lit" && x.v === 0;
      return (
        (z(n.a) || onlyPosted(kinds, n.a)) &&
        (z(n.b) || onlyPosted(kinds, n.b)) &&
        !(z(n.a) && z(n.b))
      );
    }
  }
  return false;
}
/** Everything a formula depends on, with the way there. This is how the records a write affects are found. */
export function reads(c: C, n: Node, kind: string, steps: Step[] = [], out: Read[] = []): Read[] {
  switch (n.op) {
    case "field":
      out.push({ steps, kind: n.kind, name: n.name });
      break;
    case "stage":
      out.push({ steps, kind: n.kind, name: "stage" });
      break;
    case "today":
      out.push({ steps, kind: "", name: "today" });
      break;
    case "value":
      reads(c, c.kinds[n.kind].values[n.name].node, n.kind, steps, out);
      break;
    case "via":
      out.push({ steps, kind, name: n.link });
      reads(c, n.x, n.to, [...steps, { up: n.link, to: n.to }], out);
      break;
    case "agg": {
      const s: Step[] = [...steps, n.link ? { down: n.kind, link: n.link } : { all: n.kind }];
      out.push({ steps: s, kind: n.kind, name: n.link ?? "#" });
      for (const x of [n.item, n.on, n.where]) if (x) reads(c, x, n.kind, s, out);
      break;
    }
    default:
      for (const k of ["a", "b", "c"] as const) {
        const m = (n as any)[k];
        if (m && typeof m === "object") reads(c, m, kind, steps, out);
      }
  }
  return out;
}
