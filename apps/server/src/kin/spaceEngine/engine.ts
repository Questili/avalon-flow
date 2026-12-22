// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// engine.ts: decide() and view(), pure and in memory. They read any compiled definition and know no business.
import type { C, CGrant, CKind, CList, Node, Read, Step } from "./lang.ts";
export type Rec = {
  id: string;
  kind: string;
  stage: string;
  cur: string;
  f: Record<string, any>;
  req?: string;
  undone?: string;
};
export type State = { today: string; by: Record<string, Rec[]>; n: Record<string, number> };
export type Person = { name: string; role: string }; // role "owner" sees and does everything
export type Cmd =
  | { do: "add"; kind: string; with: Record<string, any>; req: string; notSameAs?: string[] }
  | { do: "edit"; id: string; with: Record<string, any> }
  | { do: "move"; id: string; by: string; with?: Record<string, any> }
  | { do: "reverse"; id: string; req: string };
export type Answer =
  | { ok: true; state: State; wrote: Rec[] }
  | { ask: string[] }
  | { no: string; rule: string; at?: string };
export type Bag = Record<string, number>;
export const HOME = "INR",
  DECIMALS: Record<string, number> = { INR: 2, USD: 2, JPY: 0, KWD: 3 };
export const PLAIN = "A rule in this Space doesn't allow this.",
  NONE = "Not found.";
export const empty = (c: C, today: string): State => ({
  today,
  by: Object.fromEntries(Object.keys(c.kinds).map((k) => [k, []])),
  n: {},
});
export const kindOfId = (id: string) => id.slice(0, id.lastIndexOf(":"));
export const find = (s: State, id: string | null | undefined): Rec | undefined => {
  if (!id) return;
  for (const r of s.by[kindOfId(id)] ?? []) if (r.id === id) return r;
};

// ---------- the in-memory reader of the formula tree ----------
export type Cx = {
  c: C;
  s: State;
  me: string;
  see?: (r: Rec) => boolean;
  from?: string;
  to?: string;
  memo: Map<Rec, any[]>;
};
type Fn = (x: Cx, r: Rec) => any;
export const cx = (c: C, s: State, me = "", see?: Cx["see"]): Cx => ({
  c,
  s,
  me,
  see,
  memo: new Map(),
});
const fns = new WeakMap<Node, Fn>();
export const run = (x: Cx, n: Node, r?: Rec): any => fn(n)(x, r!);
const fn = (n: Node): Fn => {
  let f = fns.get(n);
  if (!f) fns.set(n, (f = build(n)));
  return f;
};
const half = (v: number) => (v < 0 ? -1 : 1) * Math.floor(Math.abs(v) + 0.5) || 0; // half away from zero
export const addDate = (d: string, n: number, unit: string) => {
  const t = new Date((d.length > 10 ? d : d + "T00:00") + ":00Z");
  t.setTime(t.getTime() + Math.round(n * { min: 60e3, hours: 3600e3, days: 86400e3 }[unit]!));
  return t.toISOString().slice(0, d.length > 10 ? 16 : 10);
};
/** The currency a record's money is in, following the path the type names. */
export const curAt = (s: State, r: Rec | undefined, path: string): string | null => {
  for (const l of path.slice(1).split(".").filter(Boolean)) {
    if (!r) return null;
    r = find(s, r.f[l]);
  }
  return r ? r.cur : null;
};
const merge = (a: Bag, b: Bag, sign = 1) => {
  const o = { ...a };
  for (const [k, v] of Object.entries(b)) o[k] = (o[k] ?? 0) + sign * v;
  return o;
};
function build(n: Node): Fn {
  switch (n.op) {
    case "lit": {
      const v = n.v;
      return () => v;
    }
    case "today":
      return (x) => x.s.today;
    case "me":
      return (x) => x.me;
    case "stage":
      return (_, r) => r.stage;
    case "field": {
      const f = n.name;
      return (_, r) => r.f[f] ?? null;
    }
    case "value": {
      const { kind, name } = n;
      let v: any, f: Fn;
      return (x, r) => {
        if (!f) {
          v = x.c.kinds[kind].values[name];
          f = fn(v.node);
        }
        let m = x.memo.get(r);
        if (!m) x.memo.set(r, (m = []));
        return m[v.i] === undefined ? (m[v.i] = f(x, r)) : m[v.i];
      };
    }
    case "via": {
      const { link } = n,
        f = fn(n.x);
      return (x, r) => {
        const t = find(x.s, r.f[link]);
        return t && !t.undone && (!x.see || x.see(t)) ? f(x, t) : null;
      };
    }
    case "and": {
      const a = fn(n.a),
        b = fn(n.b);
      return (x, r) => {
        const p = a(x, r);
        if (p === false) return false;
        const q = b(x, r);
        return q === false ? false : p === null || q === null ? null : true;
      };
    }
    case "or": {
      const a = fn(n.a),
        b = fn(n.b);
      return (x, r) => {
        const p = a(x, r);
        if (p === true) return true;
        const q = b(x, r);
        return q === true ? true : p === null || q === null ? null : false;
      };
    }
    case "not": {
      const a = fn(n.a);
      return (x, r) => {
        const p = a(x, r);
        return p === null ? null : !p;
      };
    }
    case "if": {
      const c = fn(n.c),
        a = fn(n.a),
        b = fn(n.b),
        bag = n.ty.t === "money" && n.ty.cur === "each";
      return (x, r) => {
        const p = c(x, r);
        if (p === null) return null;
        const v = p ? a(x, r) : b(x, r);
        return bag && v === 0 ? {} : v;
      };
    }
    case "round": {
      const a = fn(n.a);
      return (x, r) => {
        const p = a(x, r);
        return p === null ? null : half(p);
      };
    }
    case "blank": {
      const a = fn(n.a);
      return (x, r) => a(x, r) === null;
    }
    case "in": {
      const a = fn(n.a),
        of = new Set(n.of),
        no = n.not;
      return (x, r) => {
        const p = a(x, r);
        return p === null ? null : of.has(p) !== no;
      };
    }
    case "has": {
      const a = fn(n.a),
        b = fn(n.b);
      return (x, r) => {
        const p = a(x, r);
        return p === null ? false : p.includes(b(x, r));
      };
    }
    case "cmp": {
      const a = fn(n.a),
        b = fn(n.b),
        day = n.day,
        o = n.o;
      return (x, r) => {
        let p = a(x, r),
          q = b(x, r);
        if (p === null || q === null) return null;
        if (day) {
          p = p.slice(0, 10);
          q = q.slice(0, 10);
        }
        return o === "="
          ? p === q
          : o === "!="
            ? p !== q
            : o === "<"
              ? p < q
              : o === "<="
                ? p <= q
                : o === ">"
                  ? p > q
                  : p >= q;
      };
    }
    case "bin": {
      const a = fn(n.a),
        b = fn(n.b),
        o = n.o;
      if (n.ty.t === "date") {
        const u = (n.b.ty as { unit?: string }).unit ?? "days";
        return (x, r) => {
          const p = a(x, r),
            q = b(x, r);
          return p === null || q === null ? null : addDate(p, o === "+" ? q : -q, u);
        };
      }
      if (n.ty.t === "money" && n.ty.cur === "each")
        return (x, r) => {
          const p = a(x, r),
            q = b(x, r);
          return p === null || q === null ? null : merge(p || {}, q || {}, o === "+" ? 1 : -1);
        };
      return (x, r) => {
        const p = a(x, r),
          q = b(x, r);
        return p === null || q === null
          ? null
          : o === "+"
            ? p + q
            : o === "-"
              ? p - q
              : o === "*"
                ? p * q
                : q === 0
                  ? null
                  : p / q;
      };
    }
    case "agg": {
      const { kind, link, fn: f } = n,
        w = n.where && fn(n.where),
        it = n.item && fn(n.item),
        on = n.on && fn(n.on);
      const ty = n.item?.ty,
        each = n.ty.t === "money" && n.ty.cur === "each",
        path = ty?.t === "money" ? ty.cur : "";
      return (x, r) => {
        let t = 0,
          bag: Bag = {},
          blank = false;
        for (const c of x.s.by[kind]) {
          if (
            c.undone ||
            (link && c.f[link] !== r.id) ||
            (x.see && !x.see(c)) ||
            (w && w(x, c) !== true)
          )
            continue;
          if (on && x.from !== undefined) {
            const d = on(x, c)?.slice(0, 10);
            if (x.from === "" ? d != null : d == null || d < x.from || d >= x.to!) continue;
          }
          if (f === "count") {
            t++;
            continue;
          }
          const v = it!(x, c);
          if (v === null) {
            blank = true;
            continue;
          }
          if (!each) t += v;
          else if (path === "each") bag = merge(bag, v);
          else bag = merge(bag, { [curAt(x.s, c, path) ?? "?"]: v });
        }
        return blank ? null : each ? bag : t;
      };
    }
  }
}

// ---------- who may see what ----------
export const grantOf = (c: C, role: string, kind: string): CGrant | undefined => {
  const k = c.kinds[kind];
  return k.part ? grantOf(c, role, k.part.to) : c.roles[role]?.[kind];
};
export const seer = (c: C, s: State, p: Person): ((r: Rec) => boolean) | undefined => {
  if (p.role === "owner") return undefined;
  const x = cx(c, s, p.name),
    memo = new Map<string, boolean>();
  const see = (r: Rec): boolean => {
    let v = memo.get(r.id);
    if (v === undefined) {
      const k = c.kinds[r.kind];
      if (k.part) {
        const up = find(s, r.f[k.part.field]);
        v = !!up && see(up);
      } else {
        const g = c.roles[p.role]?.[r.kind];
        v = !!g && (!g.see || run(x, g.see, r) === true);
      }
      memo.set(r.id, v);
    }
    return v;
  };
  return see;
};
const shown = (c: C, role: string, kind: string, name: string) => {
  const g = grantOf(c, role, kind);
  return !!g && (!g.show || !!c.kinds[kind].part || g.show.has(name));
};
import { reads } from "./lang.ts";
const readsOf = new WeakMap<Node, Read[]>();
export const allReads = (c: C, n: Node, kind: string) => {
  let r = readsOf.get(n);
  if (!r) readsOf.set(n, (r = reads(c, n, kind)));
  return r;
};
/** May this role be shown a formula's answer at all? Every record kind and field it reads must be open to the role. */
export const mayRead = (c: C, role: string, rs: Read[]) =>
  role === "owner" ||
  rs.every(
    (r) =>
      r.name === "today" ||
      (isLinkOf(r) ? !!grantOf(c, role, r.kind) : shown(c, role, r.kind, r.name)),
  );
const isLinkOf = (r: Read) => {
  const l = r.steps.at(-1);
  return r.name === "#" || (!!l && "down" in l && l.link === r.name);
};
const rowsAllOpen = (c: C, role: string, rs: Read[]) =>
  rs.every((r) => r.name === "today" || !grantOf(c, role, r.kind)?.see);

// ---------- decide ----------
type Check = {
  kind: string;
  name: string;
  reads: Read[];
  bad: (x: Cx, r: Rec) => boolean;
  say: string;
  compares: boolean;
};
const checks = new WeakMap<
  C,
  { all: Check[]; when: Map<string, { check: Check; steps: Step[]; from: string }[]> }
>();
export function checksOf(c: C) {
  let v = checks.get(c);
  if (v) return v;
  const all: Check[] = [];
  for (const k of Object.values(c.kinds)) {
    for (const r of k.rules)
      all.push({
        kind: k.name,
        name: r.name,
        reads: r.reads,
        say: r.say,
        compares: false,
        bad: (x, e) => run(x, r.node, e) !== true,
      });
    const others = (x: Cx, r: Rec, w: Node | undefined, f: string[], also: (o: Rec) => boolean) =>
      !(w && run(x, w, r) !== true) &&
      f.every((q) => r.f[q] != null) &&
      x.s.by[k.name].some(
        (o) =>
          o.id !== r.id &&
          !o.undone &&
          f.every((q) => o.f[q] === r.f[q]) &&
          !(w && run(x, w, o) !== true) &&
          also(o),
      );
    const u = k.unique,
      a = k.apart;
    if (u)
      all.push({
        kind: k.name,
        name: "unique",
        reads: u.reads,
        say: u.say,
        compares: true,
        bad: (x, r) => others(x, r, u.where, u.fields, () => true),
      });
    if (a)
      all.push({
        kind: k.name,
        name: "apart",
        reads: a.reads,
        say: a.say,
        compares: true,
        bad: (x, r) => {
          const f = run(x, a.from, r),
            t = run(x, a.to, r);
          return (
            f !== null &&
            t !== null &&
            others(x, r, a.where, a.by, (o) => {
              const of = run(x, a.from, o),
                ot = run(x, a.to, o);
              return of !== null && ot !== null && f < ot && of < t;
            })
          );
        },
      });
  }
  const when = new Map<string, { check: Check; steps: Step[]; from: string }[]>();
  for (const check of all)
    for (const r of check.reads) {
      const key = `${r.kind}.${r.name}`;
      if (!when.has(key)) when.set(key, []);
      const l = when.get(key)!;
      if (!l.some((e) => e.check === check && JSON.stringify(e.steps) === JSON.stringify(r.steps)))
        l.push({ check, steps: r.steps, from: check.kind });
    }
  checks.set(c, (v = { all, when }));
  return v;
}
/** Every record met while following a read's steps from this one. */
export function follow(s: State, r: Rec, steps: Step[], out: Set<string>) {
  let now = [r];
  for (const st of steps) {
    now =
      "up" in st
        ? now.flatMap((t) => {
            const p = find(s, t.f[st.up]);
            return p ? [p] : [];
          })
        : "down" in st
          ? now.flatMap((t) => s.by[st.down].filter((p) => p.f[st.link] === t.id))
          : s.by[st.all];
    for (const p of now) out.add(p.id);
  }
}
/** Walks a dependency path backwards: which records read this one through these steps? */
export function readers(s: State, r: Rec, steps: Step[], from: string): Rec[] {
  let now = [r];
  for (let i = steps.length - 1; i >= 0 && now.length; i--) {
    const st = steps[i],
      before = i ? ((p) => ("up" in p ? p.to : "down" in p ? p.down : p.all))(steps[i - 1]) : from;
    if ("up" in st) now = now.flatMap((t) => s.by[before].filter((p) => p.f[st.up] === t.id));
    else if ("down" in st)
      now = now.flatMap((t) => {
        const p = find(s, t.f[st.link]);
        return p ? [p] : [];
      });
    else now = s.by[before];
  }
  return now;
}
export function affected(
  c: C,
  s0: State,
  s1: State,
  was: Rec | undefined,
  now: Rec,
): { check: Check; rec: Rec }[] {
  const { all, when } = checksOf(c),
    hit = new Map<string, { check: Check; rec: Rec }>();
  const add = (check: Check, id: string) => {
    const rec = find(s1, id);
    if (rec && !rec.undone) hit.set(`${all.indexOf(check)}/${id}`, { check, rec });
  };
  const whole = !was || was.undone !== now.undone,
    k = c.kinds[now.kind];
  if (!was) for (const ch of all) if (ch.kind === now.kind) add(ch, now.id);
  for (const name of [...(k.stages.length ? ["stage"] : []), ...Object.keys(k.fields)]) {
    if (
      !whole &&
      (name === "stage"
        ? was!.stage === now.stage
        : JSON.stringify(was!.f[name] ?? null) === JSON.stringify(now.f[name] ?? null))
    )
      continue;
    for (const { check, steps, from } of when.get(`${now.kind}.${name}`) ?? []) {
      for (const r of readers(s1, now, steps, from)) add(check, r.id);
      if (was) for (const r of readers(s0, was, steps, from)) add(check, r.id);
    }
  }
  return [...hit.values()];
}
export const put = (s: State, r: Rec, fresh: boolean): State => ({
  ...s,
  by: {
    ...s.by,
    [r.kind]: fresh ? [...s.by[r.kind], r] : s.by[r.kind].map((o) => (o.id === r.id ? r : o)),
  },
  n: fresh ? { ...s.n, [r.kind]: (s.n[r.kind] ?? 0) + 1 } : s.n,
});
const serials = (k: CKind, s: State, r: Rec, at: string | undefined): [State, Rec] => {
  for (const f of Object.values(k.fields))
    if (f.d.type === "serial" && f.d.at === at && r.f[f.name] == null) {
      const key = `${k.name}.${f.name}`,
        n = (s.n[key] ?? 0) + 1;
      s = { ...s, n: { ...s.n, [key]: n } };
      r = {
        ...r,
        f: {
          ...r.f,
          [f.name]: f.d
            .pattern!.replace("{year}", s.today.slice(0, 4))
            .replace(/\{(0+)\}/, (_, z) => String(n).padStart(z.length, "0")),
        },
      };
    }
  return [s, r];
};
const fits = (
  c: C,
  k: CKind,
  s: State,
  name: string,
  v: any,
  see?: (r: Rec) => boolean,
): string | undefined => {
  const f = k.fields[name];
  if (!f) return `There is no "${name}" here.`;
  if (v == null) return;
  switch (f.ty.t) {
    case "num":
      return typeof v !== "number" || !Number.isFinite(v)
        ? "This needs a number."
        : v < 0 && !f.d.signed
          ? "This can't be below zero."
          : undefined;
    case "money":
      return !Number.isSafeInteger(v)
        ? "This needs an amount in the smallest unit."
        : v < 0 && !f.d.signed
          ? "This can't be below zero."
          : undefined;
    case "choice":
      return f.ty.of.includes(v) ? undefined : `Choose one of ${f.ty.of.join(", ")}.`;
    case "date":
      return /^\d{4}-\d\d-\d\d$/.test(v) || (f.ty.time && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v))
        ? undefined
        : "This needs a date.";
    case "link": {
      const t = find(s, v);
      return t && t.kind === f.ty.to && !t.undone && (!see || see(t)) ? undefined : NONE;
    }
    case "people":
      return Array.isArray(v) ? undefined : "This needs a list of people.";
    default:
      return typeof v === "string" ? undefined : "This needs words.";
  }
};
type Draft = { s1: State; was?: Rec; now: Rec; see?: (r: Rec) => boolean };
/** The write a command asks for, before any rule has looked at it. */
export function draft(
  c: C,
  s: State,
  who: Person,
  cmd: Cmd,
): Draft | Exclude<Answer, { ask: string[] }> {
  const no = (text: string, rule: string) => ({ no: text, rule }),
    see = seer(c, s, who),
    owner = who.role === "owner";
  const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id),
    k = c.kinds[kind],
    was = cmd.do === "add" ? undefined : find(s, cmd.id);
  if (!k || (cmd.do !== "add" && (!was || (see && !see(was))))) return no(NONE, "not found");
  if ("req" in cmd && s.by[kind].some((r) => r.req === cmd.req || r.undone === cmd.req))
    return { ok: true, state: s, wrote: [] };
  const act = cmd.do === "move" ? cmd.by : cmd.do;
  if (!owner) {
    const g = grantOf(c, who.role, kind);
    if (!g || !(k.part ? g.do.has("add") || g.do.has("edit") : g.do.has(act)))
      return no("You can't do this here.", "role");
    if (g.show && !k.part)
      for (const f of Object.keys(cmd.do === "reverse" ? {} : (cmd.with ?? {})))
        if (!g.show.has(f) && !(cmd.do === "move" && k.d.moves![cmd.by]?.asks?.includes(f)))
          return no("You can't change that here.", "role");
  }
  const given = cmd.do === "reverse" ? {} : (cmd.with ?? {});
  const { currency, ...vals } = given;
  for (const [f, v] of Object.entries(vals)) {
    const bad = fits(c, k, s, f, v, see);
    if (bad) return no(bad, bad === NONE ? "not found" : "type");
    if (k.fields[f].d.type === "serial") return no("The app gives this number.", "serial");
  }
  const lockedBy = (r: Rec | undefined): boolean => {
    if (!r) return false;
    const kk = c.kinds[r.kind];
    return !!kk.d.stages?.[r.stage]?.locks || (!!kk.part && lockedBy(find(s, r.f[kk.part.field])));
  };
  let s1 = s,
    now: Rec;
  if (cmd.do === "add") {
    if (currency !== undefined && k.cur !== "@")
      return no("This takes its currency from elsewhere.", "type");
    now = {
      id: `${kind}:${(s.n[kind] ?? 0) + 1}`,
      kind,
      stage: k.stages[0] ?? "",
      cur: currency ?? HOME,
      f: { ...vals },
      req: cmd.req,
    };
    const x = cx(c, s, who.name);
    for (const f of Object.values(k.fields))
      if (f.start && !(f.name in vals)) now.f[f.name] = run(x, f.start, now);
    if (k.part && lockedBy(find(s, now.f[k.part.field]))) return no("This is locked.", "locked");
    [s1, now] = serials(k, s1, now, undefined);
  } else if (cmd.do === "reverse") {
    if (!k.d.posted) return no("Only posted records are reversed.", "posted");
    if (was!.undone) return no("This is already reversed.", "reversed");
    now = { ...was!, undone: cmd.req };
  } else {
    if (currency !== undefined) return no("The currency can't change.", "type");
    if (k.d.posted) return no("A posted record is never changed. Reverse it.", "posted");
    if (cmd.do === "edit") {
      if (lockedBy(was)) return no("This is locked.", "locked");
      if (k.part && k.part.field in vals && vals[k.part.field] !== was!.f[k.part.field])
        return no("A part stays with its parent.", "locked");
      now = { ...was!, f: { ...was!.f, ...vals } };
    } else {
      const m = k.d.moves?.[cmd.by];
      if (!m) return no("There is no such move.", "type");
      if (!m.from.includes(was!.stage))
        return no("It isn't at a step where that can happen.", "from");
      for (const f of Object.keys(vals))
        if (!m.asks?.includes(f)) return no("That move doesn't take this.", "type");
      now = { ...was!, stage: m.to, f: { ...was!.f, ...vals } };
      for (const f of m.asks ?? []) if (now.f[f] == null) return no(`Fill in ${f} first.`, "needs");
      [s1, now] = serials(k, s1, now, cmd.by);
    }
  }
  for (const f of Object.values(k.fields))
    if (f.d.need && now.f[f.name] == null) return no(`Fill in ${f.name} first.`, "needs");
  return { s1, was, now, see };
}
export function decide(c: C, s: State, who: Person, cmd: Cmd): Answer {
  const d = draft(c, s, who, cmd);
  if (!("now" in d)) return d;
  const { was, now, see } = d,
    kind = now.kind,
    k = c.kinds[kind],
    owner = who.role === "owner";
  if (cmd.do === "add" && k.same) {
    const like = s.by[kind].filter(
      (r) =>
        !r.undone &&
        (!see || see(r)) &&
        k.same!.every((f) => (r.f[f] ?? null) === (now.f[f] ?? null)) &&
        !cmd.notSameAs?.includes(r.id),
    );
    if (like.length) return { ask: like.map((r) => r.id) };
  }
  const s1 = put(d.s1, now, !was);
  const x = cx(c, s1, who.name);
  // A posted record is a fact: its rules gate adding and reversing its own kind. Nothing that happens later can make the fact wrong.
  for (const { check, rec } of affected(c, s, s1, was, now))
    if ((!c.kinds[check.kind].d.posted || check.kind === kind) && check.bad(x, rec)) {
      const open =
        owner ||
        (mayRead(c, who.role, check.reads) &&
          rowsAllOpen(c, who.role, check.reads) &&
          !!grantOf(c, who.role, check.kind) &&
          !grantOf(c, who.role, check.kind)!.see);
      return { no: open ? check.say : PLAIN, rule: check.name, at: check.kind };
    }
  return { ok: true, state: s1, wrote: [now] };
}

// ---------- view ----------
export const month = (d: string) => d.slice(0, 7);
export const nextMonth = (m: string) => {
  const [y, n] = m.split("-").map(Number);
  return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, "0")}`;
};
const aggsOf = new WeakMap<Node, Extract<Node, { op: "agg" }>[]>();
import { walk } from "./lang.ts";
export const topAggs = (n: Node) => {
  let a = aggsOf.get(n);
  if (!a) {
    a = [];
    walkTop(n, a);
    aggsOf.set(n, a);
  }
  return a;
};
const walkTop = (n: Node, out: any[]) => {
  if (n.op === "agg") {
    out.push(n);
    return;
  }
  for (const k of ["a", "b", "c", "x"] as const) {
    const m = (n as any)[k];
    if (m && typeof m === "object") walkTop(m, out);
  }
};
export function byMonth(x: Cx, n: Node): Record<string, any> {
  const ms = new Set<string>();
  for (const a of topAggs(n))
    for (const r of x.s.by[a.kind]) {
      const d = !r.undone && (!x.see || x.see(r)) && run(x, a.on!, r);
      if (d) ms.add(month(d));
    }
  const out: Record<string, any> = {};
  for (const m of [...ms].sort())
    out[m] = run({ ...x, from: m + "-01", to: nextMonth(m) + "-01" }, n);
  out[""] = run({ ...x, from: "" }, n); // records with no date: a period never shows these
  return out;
}
export type View = {
  figures: Record<string, any>;
  months: Record<string, any>;
  lists: Record<string, { rows: any[]; count: number; total?: any }>;
  records: Record<string, Record<string, any>[]>;
  waits: any[];
};
/** Undefined when this reader may not have it. */
export const fieldFor = (
  c: C,
  open: Cx,
  mine: Cx,
  who: Person,
  kind: string,
  name: string,
  r: Rec,
) => {
  if (who.role !== "owner" && !shown(c, who.role, kind, name)) return undefined;
  if (name === "stage") return r.stage;
  const v = c.kinds[kind].values[name];
  if (!v) return r.f[name] ?? null;
  if (who.role === "owner" || (grantOf(c, who.role, kind)!.show && !c.kinds[kind].part))
    return run(open, node(kind, name, v.node), r); // named by the owner, on the card
  return mayRead(c, who.role, allReads(c, v.node, kind))
    ? run(mine, node(kind, name, v.node), r)
    : undefined;
};
const vnodes = new WeakMap<Node, Node>();
const node = (kind: string, name: string, n: Node): Node => {
  let v = vnodes.get(n);
  if (!v) vnodes.set(n, (v = { op: "value", kind, name, ty: n.ty }));
  return v;
};
/** Can this role be given this field or answer at all: shown, and either plain, named by the owner, or worked out only from what it may read? */
export const canHave = (c: C, role: string, kind: string, name: string): boolean => {
  if (role === "owner") return true;
  const v = c.kinds[kind].values[name];
  return (
    shown(c, role, kind, name) &&
    (!v ||
      (!!grantOf(c, role, kind)!.show && !c.kinds[kind].part) ||
      mayRead(c, role, allReads(c, v.node, kind)))
  );
};
export const listOpen = (c: C, role: string, l: CList) =>
  role === "owner" ||
  (!!grantOf(c, role, l.kind) &&
    (!l.where || mayRead(c, role, allReads(c, l.where, l.kind)) || namedOnly(c, role, l)) &&
    (!l.sort || canHave(c, role, l.kind, l.sort)));
// A filter may also stand on values the owner named for this role.
const namedOnly = (c: C, role: string, l: CList) => {
  let ok = true;
  walk(l.where!, (n) => {
    if (n.op === "agg" || n.op === "via") ok = false;
    if ((n.op === "value" || n.op === "field") && !canHave(c, role, n.kind, n.name)) ok = false;
    if (n.op === "stage" && !shown(c, role, n.kind, "stage")) ok = false;
  });
  return ok;
};
export function view(
  c: C,
  s: State,
  who: Person,
  page = Infinity,
  only?: { figures?: boolean },
): View {
  const see = seer(c, s, who),
    open = cx(c, s, who.name),
    mine = see ? cx(c, s, who.name, see) : open,
    out: View = { figures: {}, months: {}, lists: {}, records: {}, waits: [] };
  for (const [f, { node: n, dated }] of Object.entries(c.figures))
    if (mayRead(c, who.role, allReads(c, n, ""))) {
      out.figures[f] = run(mine, n);
      if (dated) out.months[f] = byMonth(mine, n);
    }
  if (only?.figures) return out;
  for (const l of c.lists) {
    if (!listOpen(c, who.role, l)) continue;
    let rs = s.by[l.kind].filter(
      (r) =>
        !r.undone &&
        (!see || see(r)) &&
        (!l.where ||
          run(
            who.role !== "owner" && !mayRead(c, who.role, allReads(c, l.where, l.kind))
              ? open
              : mine,
            l.where,
            r,
          ) === true),
    );
    const get = (r: Rec, n: string) => fieldFor(c, open, mine, who, l.kind, n, r);
    if (l.sort) {
      const v = new Map(rs.map((r) => [r, get(r, l.sort!)]));
      rs = [...rs].sort((a, b) => {
        const p = v.get(a),
          q = v.get(b);
        return p === q ? 0 : p == null ? -1 : q == null ? 1 : p < q ? -1 : 1;
      });
    }
    out.lists[l.id] = {
      count: rs.length,
      rows: rs.slice(0, page).map((r) => ({
        id: r.id,
        ...Object.fromEntries(l.show.map((n) => [n, get(r, n)]).filter(([, v]) => v !== undefined)),
      })),
    };
    if (l.total) {
      const vs = rs.map((r) => [r, get(r, l.total!)] as const);
      if (!vs.some(([, v]) => v === undefined)) {
        const ty = (c.kinds[l.kind].values[l.total]?.node ?? c.kinds[l.kind].fields[l.total]).ty,
          path = ty.t === "money" ? ty.cur : "home";
        out.lists[l.id].total = vs.some(([, v]) => v === null)
          ? null
          : path === "home"
            ? vs.reduce((n, [, v]) => n + v, 0)
            : vs.reduce(
                (b, [r, v]) => merge(b, path === "each" ? v : { [curAt(s, r, path) ?? "?"]: v }),
                {} as Bag,
              );
      }
    }
  }
  for (const k of Object.values(c.kinds)) {
    if (who.role !== "owner" && !grantOf(c, who.role, k.name)) continue;
    const ns = [
      ...(k.stages.length ? ["stage"] : []),
      ...Object.keys(k.fields),
      ...Object.keys(k.values),
    ];
    out.records[k.name] = s.by[k.name]
      .filter((r) => !r.undone && (!see || see(r)))
      .map((r) => ({
        id: r.id,
        ...Object.fromEntries(
          ns
            .map((n) => [n, fieldFor(c, open, mine, who, k.name, n, r)])
            .filter(([, v]) => v !== undefined),
        ),
      }));
    if (k.waits)
      for (const r of s.by[k.name])
        if ((!see || see(r)) && waiting(open, k, r))
          out.waits.push({
            id: r.id,
            who: r.f[k.waits.on] ?? null,
            by: k.waits.by ? (r.f[k.waits.by] ?? null) : null,
          });
  }
  return out;
}
export const isDone = (x: Cx, k: CKind, r: Rec) =>
  !!r.undone || !k.done || run(x, k.done, r) === true;
export const waiting = (x: Cx, k: CKind, r: Rec) =>
  !!k.waits && !isDone(x, k, r) && (!k.waits.while || run(x, k.waits.while, r) === true);
