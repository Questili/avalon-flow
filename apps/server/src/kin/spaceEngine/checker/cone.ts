// cone.ts: what one question about a company can depend on, and the company cut down to that.
//
// Leaving a rule out only lets more happen, so whatever never goes wrong in the cut never goes wrong in the whole.
// What does go wrong in the cut is played again in the whole company; the rule that refuses it there is then put in.
import { checksOf, kindOfId, topKind, type Check, type Cmd } from "../engine.ts";
import {
  inside,
  reads,
  type C,
  type CKind,
  type Field,
  type Node,
  type Read,
  type Rule,
} from "../lang.ts";

/** `add`, a move's name, or `edit:` and the field, after the kind and a dot. */
export type Act = string;
export type Cone = {
  /** `kind.field`, `kind.stage`, `kind.#` for how many there are, and `today`. */
  readonly vars: Set<string>;
  /** The rules that must be in it, by `kind.name`; `kind.step?` stands for what is asked only at that step. */
  readonly checks: Set<string>;
  /** Steps that are taken as possible only if the whole company would allow them too. */
  readonly acts: Set<Act>;
  /** Whether a record is done has to be known for these. */
  readonly done: Set<string>;
};
export type Asked = {
  readonly vars?: Iterable<string>;
  readonly checks?: Iterable<string>;
  readonly acts?: Iterable<Act>;
  readonly done?: Iterable<string>;
};
export const varOf = (r: Pick<Read, "kind" | "name">) =>
  r.name === "today" ? "today" : `${r.kind}.${r.name}`;
export const kindOfVar = (v: string) => v.slice(0, v.indexOf("."));
export const nameOfVar = (v: string) => v.slice(v.indexOf(".") + 1);
export const varsOf = (c: C, n: Node, kind: string): string[] => reads(c, n, kind).map(varOf);
export const checkName = (ch: Pick<Check, "kind" | "name">) => `${ch.kind}.${ch.name}`;
const onlyName = (kind: string, step: string) => `${kind}.${step}?`;

type Known = { readonly stage: string; readonly isNew: boolean };
const UNKNOWN = Symbol("unknown");
/** What a formula comes to when only the stage is known, or that the record is new and nothing links to it yet. */
function settle(c: C, n: Node, at: Known): unknown {
  switch (n.op) {
    case "lit":
      return n.v;
    case "stage":
      return at.stage;
    case "value":
      return settle(c, c.kinds[n.kind]!.values[n.name]!.node, at);
    case "not": {
      const a = settle(c, n.a, at);
      return a === UNKNOWN || a === null ? a : !a;
    }
    case "and":
    case "or": {
      const settles = n.op === "or";
      const a = settle(c, n.a, at);
      const b = settle(c, n.b, at);
      if (a === settles || b === settles) return settles;
      if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
      return a === null || b === null ? null : !settles;
    }
    case "if": {
      const test = settle(c, n.c, at);
      if (test === UNKNOWN) return UNKNOWN;
      return test === null ? null : settle(c, test ? n.a : n.b, at);
    }
    case "in": {
      const a = settle(c, n.a, at);
      return a === UNKNOWN || a === null ? a : n.of.includes(a as string) !== n.not;
    }
    case "cmp": {
      const a = settle(c, n.a, at);
      const b = settle(c, n.b, at);
      if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
      if (a === null || b === null) return null;
      if (n.o === "=") return a === b;
      if (n.o === "!=") return a !== b;
      return UNKNOWN;
    }
    case "bin": {
      const a = settle(c, n.a, at);
      const b = settle(c, n.b, at);
      return n.o === "+" && a === 0 && b === 0 ? 0 : UNKNOWN;
    }
    case "agg":
      return at.isNew && n.link && !n.from && n.fn === "count" ? 0 : UNKNOWN;
    default:
      return UNKNOWN;
  }
}
const holdsAnyway = (c: C, ch: Check, at: Known) => !!ch.node && settle(c, ch.node, at) === true;

const locks = (k: CKind) => Object.values(k.d.stages ?? {}).some((s) => s?.locks);
/** The stages that can lock this kind: its own and those of what it is part of. */
export const lockVars = (c: C, kind: string): string[] => {
  const k = c.kinds[kind]!;
  return [...(locks(k) ? [`${kind}.stage`] : []), ...(k.part ? lockVars(c, k.part.to) : [])];
};
const facts = ["changed_at", "stage_since"];

/** Every rule the whole company asks when this step is taken, and what else decides whether it may be. */
function askedAt(
  c: C,
  act: Act,
  vars: ReadonlySet<string>,
): { checks: Check[]; vars: string[]; only: string[] } {
  const kind = kindOfVar(act);
  const step = nameOfVar(act);
  const k = c.kinds[kind]!;
  const { all, when } = checksOf(c);
  const hit = new Set<Check>();
  const more: string[] = [];
  // Nothing that comes later can make a posted record wrong, so its rules are asked of its own kind alone.
  const counts = (ch: Check) => !c.kinds[ch.kind]!.d.posted || ch.kind === kind;
  const watch = (name: string, skip: (ch: Check, steps: ReadonlyArray<object>) => boolean) => {
    for (const w of when.get(`${kind}.${name}`) ?? [])
      if (counts(w.check) && !skip(w.check, w.steps)) hit.add(w.check);
  };
  if (step === "add") {
    const at = { stage: k.stages[0] ?? "", isNew: true };
    for (const ch of all) if (ch.kind === kind && !holdsAnyway(c, ch, at)) hit.add(ch);
    const given = Object.values(k.fields).filter((f) => f.d.need || vars.has(`${kind}.${f.name}`));
    // Another record meets a new one only through a link the new one has, or by looking at all of them.
    const meets = (steps: ReadonlyArray<object>) => {
      const last = steps.at(-1) as { down?: string; link?: string; all?: string } | undefined;
      return !!last && (last.all !== undefined || given.some((f) => f.name === last.link));
    };
    for (const name of ["#", "stage", ...facts, ...Object.keys(k.fields)])
      watch(name, (ch, steps) => (ch.kind === kind && !steps.length) || !meets(steps));
    more.push(...lockVars(c, kind).filter((v) => v !== `${kind}.stage`));
  } else if (step.startsWith("edit:")) {
    const f = step.slice(5);
    for (const name of [f, "changed_at"]) watch(name, () => false);
    more.push(...lockVars(c, kind));
    if (k.fields[f]?.d.need_at?.length) more.push(`${kind}.stage`);
  } else if (step === "reverse") {
    // A reversed record is gone from every sum it was in; its own rules are not asked again.
    for (const name of ["#", ...facts, ...Object.keys(k.fields)])
      watch(name, (ch, steps) => ch.kind === kind && !steps.length);
  } else {
    const move = k.d.moves![step]!;
    const at = move.to === "previous" ? undefined : { stage: move.to, isNew: false };
    const filled = (k.sets[step] ?? []).map((one) => one.name);
    for (const name of ["stage", ...facts, ...(move.asks ?? []), ...(move.clears ?? []), ...filled])
      watch(
        name,
        (ch, steps) => ch.kind === kind && !steps.length && !!at && holdsAnyway(c, ch, at),
      );
    more.push(`${kind}.stage`);
    for (const f of Object.values(k.fields))
      if (
        (move.to === "previous" ? !!f.d.need_at?.length : f.d.need_at?.includes(move.to)) &&
        !move.asks?.includes(f.name)
      )
        more.push(`${kind}.${f.name}`);
    const mk = k.makes[step];
    if (mk) {
      for (const { node } of mk.with) more.push(...varsOf(c, node, kind));
      if (mk.link) more.push(`${mk.kind}.${mk.link}`, `${mk.kind}.#`);
      const sub = askedAt(c, `${mk.kind}.add`, vars);
      for (const ch of sub.checks) hit.add(ch);
      more.push(...sub.vars);
      if (mk.parts) {
        more.push(`${mk.parts.from}.${mk.parts.fromField}`, `${mk.parts.from}.#`);
        for (const { node } of mk.parts.with) more.push(...varsOf(c, node, mk.parts.from));
        const psub = askedAt(c, `${mk.parts.to}.add`, vars);
        for (const ch of psub.checks) hit.add(ch);
        more.push(...psub.vars);
      }
    }
  }
  const only = k.only[step]?.length ? [onlyName(kind, step)] : [];
  return { checks: [...hit], vars: more, only };
}

/** Adds everything the asked-for parts lean on, until nothing is missing. */
export function coneOf(c: C, asked: Asked, from?: Cone): Cone {
  const vars = new Set([...(from?.vars ?? []), ...(asked.vars ?? [])]);
  const checks = new Set([...(from?.checks ?? []), ...(asked.checks ?? [])]);
  const acts = new Set([...(from?.acts ?? []), ...(asked.acts ?? [])]);
  const done = new Set([...(from?.done ?? []), ...(asked.done ?? [])]);
  const byName = new Map(checksOf(c).all.map((ch) => [checkName(ch), ch]));
  const onlyReads = (name: string): Read[] => {
    const kind = kindOfVar(name);
    const step = nameOfVar(name).slice(0, -1);
    return (c.kinds[kind]!.only[step] ?? []).flatMap((r) => r.reads);
  };
  for (const kind of done) for (const v of varsOf(c, c.kinds[kind]!.done!, kind)) vars.add(v);
  for (let had = -1; had !== vars.size + checks.size;) {
    had = vars.size + checks.size;
    for (const act of acts) {
      const more = askedAt(c, act, vars);
      for (const ch of more.checks) checks.add(checkName(ch));
      for (const v of more.vars) vars.add(v);
      for (const name of more.only) checks.add(name);
    }
    for (const name of checks)
      for (const r of name.endsWith("?") ? onlyReads(name) : byName.get(name)!.reads)
        vars.add(varOf(r));
    for (const v of vars) {
      if (v === "today") continue;
      const k = c.kinds[kindOfVar(v)]!;
      const field = k.fields[nameOfVar(v)];
      if (field?.d.type === "serial" && field.d.at) vars.add(`${k.name}.stage`);
      // What a move fills in is as the move says, as long as there are moves in it at all.
      if (vars.has(`${k.name}.stage`))
        for (const set of Object.values(k.sets).flat())
          if (set.name === nameOfVar(v)) for (const w of varsOf(c, set.node, k.name)) vars.add(w);
      // An amount in the currency of what it links to is read through that link.
      const cur = field?.ty.t === "money" ? field.ty.cur : "";
      let at: CKind | undefined = k;
      for (const link of cur.startsWith("@") ? cur.slice(1).split(".").filter(Boolean) : []) {
        const ty: Field["ty"] | undefined = at?.fields[link]?.ty;
        if (!at || ty?.t !== "link") break;
        vars.add(`${at.name}.${link}`);
        at = c.kinds[ty.to];
      }
    }
  }
  return { vars, checks, acts, done };
}
export const isWithin = (a: Cone, b: Cone) =>
  [...a.vars].every((x) => b.vars.has(x)) &&
  [...a.checks].every((x) => b.checks.has(x)) &&
  [...a.acts].every((x) => b.acts.has(x)) &&
  [...a.done].every((x) => b.done.has(x));

/** The record kinds in a cone, with whatever those can't exist without. */
export function kindsOf(c: C, cone: Cone, also: Iterable<string> = []): string[] {
  const out = new Set<string>(also);
  for (const v of cone.vars) {
    if (v === "today") continue;
    out.add(kindOfVar(v));
    const ty = c.kinds[kindOfVar(v)]!.fields[nameOfVar(v)]?.ty;
    if (ty?.t === "link" && c.kinds[ty.to]) out.add(ty.to);
  }
  for (const name of cone.checks) out.add(kindOfVar(name));
  for (const kind of cone.done) out.add(kind);
  for (const kind of out)
    for (const f of Object.values(c.kinds[kind]!.fields))
      if (f.ty.t === "link" && (f.d.need || f.d.part) && c.kinds[f.ty.to]) out.add(f.ty.to);
  return Object.keys(c.kinds).filter((k) => out.has(k));
}

/** Formulas asked of one record of a kind, in what this cut has to work out. A formula inside a sum is asked of the records summed. */
export type Root = { readonly kind: string; readonly node: Node };
export function rootsIn(c: C, from: ReadonlyArray<Root>): Root[] {
  const out: Root[] = [];
  const seen = new Set<Node>();
  const visit = (kind: string, node: Node) => {
    if (seen.has(node)) return;
    seen.add(node);
    out.push({ kind, node });
    into(node, kind);
  };
  const into = (n: Node, kind: string): void => {
    if (n.op === "agg") {
      for (const m of [n.from, n.to]) if (m) visit(kind, m);
      for (const m of [n.item, n.on, n.where, n.by]) if (m) visit(n.kind, m);
      if (n.each) into(n.each, "");
      return;
    }
    if (n.op === "via") return visit(n.to, n.x);
    if (n.op === "this") return visit(n.kind, n.x);
    if (n.op === "value") return into(c.kinds[n.kind]!.values[n.name]!.node, n.kind);
    for (const m of inside(n)) into(m, kind);
  };
  for (const r of from) visit(r.kind, r.node);
  return out;
}

/** A formula with one field's value filled in and simplified, as text: two values that leave the same text are one to it. */
function residue(c: C, n: Node, name: string, v: string | null): string {
  type Left = { readonly v: unknown } | { readonly text: string };
  const say = (l: Left) => ("text" in l ? l.text : JSON.stringify(l.v));
  const go = (m: Node): Left => {
    switch (m.op) {
      case "lit":
        return { v: m.v };
      case "stage":
        return name === "stage" ? { v } : { text: "stage" };
      case "field":
        return m.name === name ? { v } : { text: `.${m.name}` };
      case "value":
        return go(c.kinds[m.kind]!.values[m.name]!.node);
      case "blank": {
        const a = go(m.a);
        return "v" in a ? { v: a.v === null } : { text: `blank(${a.text})` };
      }
      case "not": {
        const a = go(m.a);
        return "v" in a ? { v: a.v === null ? null : !a.v } : { text: `not(${a.text})` };
      }
      case "and":
      case "or": {
        const settles = m.op === "or";
        const a = go(m.a);
        const b = go(m.b);
        if (("v" in a && a.v === settles) || ("v" in b && b.v === settles)) return { v: settles };
        if ("v" in a && "v" in b) return { v: a.v === null || b.v === null ? null : !settles };
        if ("v" in a && a.v === !settles) return b;
        if ("v" in b && b.v === !settles) return a;
        return { text: `${m.op}(${say(a)},${say(b)})` };
      }
      case "if": {
        const test = go(m.c);
        if ("v" in test) return test.v === null ? { v: null } : go(test.v ? m.a : m.b);
        return { text: `if(${test.text},${say(go(m.a))},${say(go(m.b))})` };
      }
      case "in": {
        const a = go(m.a);
        if ("v" in a) return { v: a.v === null ? null : m.of.includes(a.v as string) !== m.not };
        return { text: `in(${a.text},${m.not},${m.of.join()})` };
      }
      case "cmp": {
        const a = go(m.a);
        const b = go(m.b);
        if (("v" in a && a.v === null) || ("v" in b && b.v === null)) return { v: null };
        if ("v" in a && "v" in b && (m.o === "=" || m.o === "!="))
          return { v: (a.v === b.v) === (m.o === "=") };
        return { text: `(${say(a)}${m.o}${say(b)})` };
      }
      case "agg":
      case "via":
      case "this":
      case "currency":
      case "group":
        return { text: JSON.stringify(m) };
      default: {
        const own = m as Node & { o?: string; name?: string };
        return {
          text: `${m.op}${own.o ?? ""}${own.name ?? ""}(${inside(m)
            .map((x) => say(go(x)))
            .join()})`,
        };
      }
    }
  };
  return say(go(n));
}
const grouped = <X>(xs: ReadonlyArray<X>, by: (x: X) => string): Map<X, X> => {
  const first = new Map<string, X>();
  const out = new Map<X, X>();
  for (const x of xs) {
    const key = by(x);
    if (!first.has(key)) first.set(key, x);
    out.set(x, first.get(key)!);
  }
  return out;
};

const standIns = new WeakMap<C, Map<string, string[]>>();
/** For each choice, one answer for every group of answers no formula in the company can tell apart. */
export function choicesThatDiffer(c: C): Map<string, string[]> {
  const had = standIns.get(c);
  if (had) return had;
  const roots: Root[] = Object.values(c.figures).map((f) => ({ kind: "", node: f.node }));
  for (const k of Object.values(c.kinds)) {
    const nodes = [
      ...Object.values(k.values).map((v) => v.node),
      ...[...k.rules, ...Object.values(k.only).flat()].map((r) => r.node),
      ...k.waits.flatMap((w) => [w.who, w.until, w.while]),
      ...Object.values(k.fields).map((f) => f.start),
      ...Object.values(k.sets)
        .flat()
        .map((one) => one.node),
      k.done,
      k.unique?.where,
      k.apart?.from,
      k.apart?.to,
      k.apart?.where,
    ];
    for (const node of nodes) if (node) roots.push({ kind: k.name, node });
  }
  const all = rootsIn(c, roots);
  const out = new Map<string, string[]>();
  for (const k of Object.values(c.kinds)) {
    const own = all.filter((r) => r.kind === k.name).map((r) => r.node);
    for (const f of Object.values(k.fields)) {
      if (f.ty.t !== "choice") continue;
      if (k.unique?.fields.includes(f.name) || k.apart?.by.includes(f.name)) continue;
      const by = grouped(f.ty.of, (v) => own.map((n) => residue(c, n, f.name, v)).join("|"));
      out.set(`${k.name}.${f.name}`, [...new Set(by.values())]);
    }
  }
  standIns.set(c, out);
  return out;
}

/** What finishing a record can depend on: every step that could help, with every rule the whole company asks at each. */
export function finishCone(c: C, kind: string): Cone {
  let cone = coneOf(c, { done: [kind] });
  // Fields of the record itself are not changed by adding another of its kind.
  const fromOthers = new Set<string>();
  const note = (rs: ReadonlyArray<Read>, isOwn: boolean) => {
    for (const r of rs)
      if (r.name !== "today" && (!isOwn || r.steps.length)) fromOthers.add(r.kind);
  };
  note(reads(c, c.kinds[kind]!.done!, kind), true);
  const byName = new Map(checksOf(c).all.map((ch) => [checkName(ch), ch]));
  for (let had = -1; had !== cone.acts.size + cone.vars.size + fromOthers.size;) {
    had = cone.acts.size + cone.vars.size + fromOthers.size;
    const acts = new Set<Act>();
    for (const v of cone.vars) {
      if (v === "today") continue;
      const k = c.kinds[kindOfVar(v)]!;
      const name = nameOfVar(v);
      if (!k.d.posted && k.fields[name] && !k.fields[name].d.part)
        acts.add(`${k.name}.edit:${name}`);
      for (const [step, move] of Object.entries(k.d.moves ?? {})) {
        const isSet = k.sets[step]?.some((one) => one.name === name);
        if (name === "stage" || isSet || move.asks?.includes(name)) acts.add(`${k.name}.${step}`);
      }
      if (k.name !== kind || fromOthers.has(kind)) acts.add(`${k.name}.add`);
    }
    for (const act of acts)
      if (act.endsWith(".add"))
        for (const f of Object.values(c.kinds[kindOfVar(act)]!.fields))
          if (f.ty.t === "link" && f.d.need && c.kinds[f.ty.to] && f.ty.to !== kind)
            acts.add(`${f.ty.to}.add`);
    cone = coneOf(c, { acts }, cone);
    for (const name of cone.checks)
      if (!name.endsWith("?")) {
        const check = byName.get(name)!;
        note(check.reads, check.kind === kind && !check.compares);
        if (check.kind !== kind)
          note(
            check.reads.filter((r) => r.kind === kind && r.steps.some((s) => !("up" in s))),
            false,
          );
      }
  }
  return cone;
}

export type Cut = {
  readonly c: C;
  readonly cone: Cone;
  readonly kinds: string[];
  readonly live: Record<string, Set<string>>;
  readonly roots: Root[];
  /** The choice, or the step, that stands for each one no formula or move here can tell from it. */
  readonly same: Map<string, Map<string, string>>;
};
export type Wanted = {
  /** Formulas the question itself works out. */
  readonly roots?: ReadonlyArray<Root>;
  /** Choices and steps that must stay apart, as `kind.field`. */
  readonly apart?: ReadonlySet<string>;
  readonly kinds?: Iterable<string>;
  readonly figures?: ReadonlySet<string>;
  readonly lists?: ReadonlySet<string>;
  readonly roles?: ReadonlySet<string>;
  readonly waits?: ReadonlySet<string>;
  /** Asks "is it the same one?" of these. */
  readonly alike?: ReadonlySet<string>;
  /** Merges nothing, to compare with the search that does. */
  readonly whole?: boolean;
};

/** The company with only what the cone holds. Everything it still says, it says as the whole company does. */
export function cutTo(c: C, cone: Cone, wanted: Wanted): Cut {
  const kinds = kindsOf(c, cone, wanted.kinds);
  const live: Record<string, Set<string>> = Object.fromEntries(kinds.map((k) => [k, new Set()]));
  for (const v of cone.vars) if (v !== "today") live[kindOfVar(v)]?.add(nameOfVar(v));
  const within = (rs: ReadonlyArray<Read>) =>
    rs.every((r) => {
      // Without days passing, a rule about today would refuse what the whole company allows tomorrow.
      if (r.name === "today") return cone.vars.has("today");
      return r.name === "#" ? !!live[r.kind] : !!live[r.kind]?.has(r.name);
    });
  const roots: Root[] = [...(wanted.roots ?? [])];
  const cut: Record<string, CKind> = {};
  for (const name of kinds) {
    const k = c.kinds[name]!;
    const has = live[name]!;
    const isIn = (rule: string, rs: ReadonlyArray<Read>) =>
      cone.checks.has(`${name}.${rule}`) || within(rs);
    const rules = k.rules.filter((r) => isIn(r.name, r.reads));
    const only: Record<string, Rule[]> = {};
    for (const [step, rs] of Object.entries(k.only)) {
      const kept = rs.filter((r) => isIn(`${step}?`, r.reads));
      if (kept.length) only[step] = kept;
    }
    const unique = k.unique && isIn("unique", k.unique.reads) ? k.unique : undefined;
    const apart = k.apart && isIn("apart", k.apart.reads) ? k.apart : undefined;
    const sameKeep =
      k.same && (wanted.alike?.has(name) || isIn("same", k.same.reads)) && within(k.same.reads)
        ? k.same
        : undefined;
    const done = cone.done.has(name) ? k.done : undefined;
    const waits = wanted.waits?.has(name) ? k.waits : [];
    for (const r of [...rules, ...Object.values(only).flat()])
      roots.push({ kind: name, node: r.node });
    if (done) roots.push({ kind: name, node: done });
    if (unique?.where) roots.push({ kind: name, node: unique.where });
    for (const one of unique?.takesOver ?? []) roots.push({ kind: name, node: one.node });
    if (sameKeep?.where) roots.push({ kind: name, node: sameKeep.where });
    if (apart) {
      for (const n of [apart.from, apart.to, apart.where])
        if (n) roots.push({ kind: name, node: n });
    }
    const steps = has.has("stage");
    const fields = Object.fromEntries(
      Object.values(k.fields)
        .filter((f) => f.d.need || f.d.part || has.has(f.name))
        .map((f) => {
          const { need_at, ...d } = f.d;
          const start =
            f.start && has.has(f.name) && within(reads(c, f.start, name)) ? f.start : undefined;
          if (start) roots.push({ kind: name, node: start });
          const { start: _start, ...rest } = f;
          return [
            f.name,
            {
              ...rest,
              d: steps && need_at ? { ...d, need_at } : d,
              ...(start ? { start } : {}),
            },
          ];
        }),
    );
    const sets: CKind["sets"] = {};
    for (const [step, all] of Object.entries(steps ? k.sets : {})) {
      const kept = all.filter((one) => has.has(one.name));
      if (!kept.length) continue;
      sets[step] = kept;
      for (const one of kept) roots.push({ kind: name, node: one.node });
    }
    const makes: CKind["makes"] = {};
    for (const [step, mk] of Object.entries(steps ? k.makes : {})) {
      if (!kinds.includes(mk.kind)) continue;
      if (mk.parts && (!kinds.includes(mk.parts.from) || !kinds.includes(mk.parts.to))) continue;
      if (!mk.with.every((one) => within(reads(c, one.node, name)))) continue;
      makes[step] = mk;
      for (const one of mk.with) roots.push({ kind: name, node: one.node });
    }
    const moves = Object.fromEntries(
      Object.entries(k.d.moves ?? {}).map(([step, { asks, ...move }]) => {
        const kept = asks?.filter((f) => fields[f]);
        return [step, kept?.length ? { ...move, asks: kept } : move];
      }),
    );
    const { unique: _u, apart: _a, same: _s, repeat: _r, done: _d, ...rest } = k;
    const repeat =
      k.repeat?.every &&
      has.has(k.repeat.on) &&
      has.has(k.repeat.every) &&
      (!k.repeat.when || within(reads(c, k.repeat.when, name)))
        ? k.repeat
        : undefined;
    if (repeat?.when) roots.push({ kind: name, node: repeat.when });
    cut[name] = {
      ...rest,
      // Without its stage, a kind keeps its first one and nothing about it is ever locked.
      d: steps ? { ...k.d, moves } : { ...k.d, stages: {}, moves: {} },
      fields,
      sets,
      makes,
      // A value that reads something cut away can't be worked out here.
      values: Object.fromEntries(
        Object.entries(k.values).filter(([, v]) => within(reads(c, v.node, name))),
      ),
      rules,
      only,
      waits,
      facts: Object.fromEntries(Object.entries(k.facts).filter(([f]) => has.has(f))),
      ...(unique ? { unique } : {}),
      ...(apart ? { apart } : {}),
      ...(sameKeep ? { same: sameKeep } : {}),
      ...(repeat ? { repeat } : {}),
      ...(done ? { done } : {}),
    };
  }
  const all = rootsIn(c, roots);
  const small: C = {
    ...c,
    kinds: cut,
    figures: Object.fromEntries(Object.entries(c.figures).filter(([f]) => wanted.figures?.has(f))),
    lists: c.lists.filter((l) => wanted.lists?.has(l.id)),
    roles: Object.fromEntries(
      Object.entries(c.roles)
        .filter(([r]) => wanted.roles?.has(r))
        .map(([r, gs]) => [
          r,
          Object.fromEntries(Object.entries(gs).filter(([k]) => kinds.includes(topKind(c, k)))),
        ]),
    ),
  };
  const same: Cut["same"] = wanted.whole
    ? new Map()
    : sameOnes(c, small, cone, live, all, wanted.apart);
  for (const [v, by] of same) {
    if (nameOfVar(v) === "stage") continue;
    const k = cut[kindOfVar(v)]!;
    const f = k.fields[nameOfVar(v)]!;
    k.fields[nameOfVar(v)] = {
      ...f,
      ty: { t: "choice", of: [...new Set(by.values())] },
    };
  }
  return { c: small, cone, kinds, live, roots: all, same };
}

/**
 * Two choices are one here when every formula reads the same after either is filled in: then no answer can differ.
 * Two steps are one when that holds, the same things are locked and needed there, and each move out of one has a
 * match out of the other that leads to steps that are again one (a bisimulation, found by splitting until stable).
 */
function sameOnes(
  c: C,
  small: C,
  cone: Cone,
  live: Cut["live"],
  roots: ReadonlyArray<Root>,
  apart: ReadonlySet<string> = new Set(),
): Cut["same"] {
  const out: Cut["same"] = new Map();
  for (const [kind, names] of Object.entries(live)) {
    const k = small.kinds[kind]!;
    const own = roots.filter((r) => r.kind === kind).map((r) => r.node);
    const left = (name: string, v: string | null) =>
      own.map((n) => residue(c, n, name, v)).join("|");
    for (const name of names) {
      const f = k.fields[name];
      if (f?.ty.t !== "choice" || apart.has(`${kind}.${name}`)) continue;
      if (
        k.unique?.fields.includes(name) ||
        k.same?.fields.includes(name) ||
        k.apart?.by.includes(name)
      )
        continue;
      const first = f.start?.op === "lit" ? String(f.start.v) : undefined;
      const of = [...f.ty.of].sort((a, b) => Number(b === first) - Number(a === first));
      out.set(
        `${kind}.${name}`,
        grouped(of, (v) => left(name, v)),
      );
    }
    if (!names.has("stage") || apart.has(`${kind}.stage`) || names.has("stage_since")) continue;
    const { stages = {}, moves = {} } = k.d;
    if (Object.values(moves).some((m) => m.to === "previous") || k.repeat?.every) continue;
    let by = grouped(
      k.stages,
      (s) =>
        `${left("stage", s)}/${stages[s]?.locks ?? false}/${Object.values(k.fields)
          .filter((f) => names.has(f.name) && f.d.need_at?.includes(s))
          .map((f) => f.name)
          .join()}/${k.d.done ? String(settle(c, c.kinds[kind]!.done!, { stage: s, isNew: false })) : ""}`,
    );
    for (let had = 0; had !== new Set(by.values()).size;) {
      had = new Set(by.values()).size;
      const was = by;
      by = grouped(k.stages, (s) => {
        const ways = Object.entries(moves)
          .filter(([, m]) => m.from.includes(s))
          .map(([name, m]) => {
            const asks = (m.asks ?? []).filter((f) => names.has(f)).join();
            const stays = was.get(m.to) === was.get(s) && !asks && !k.makes[name];
            return stays
              ? ""
              : `${was.get(m.to)}/${asks}/${k.only[name] ? name : ""}/${k.makes[name] ? name : ""}/${cone.acts.has(`${kind}.${name}`)}`;
          });
        return `${was.get(s)}:${[...new Set(ways)].filter(Boolean).toSorted().join(";")}`;
      });
    }
    out.set(`${kind}.stage`, by);
  }
  return out;
}

/** What a request does: it adds, it moves, or it changes these fields. */
export function actsOf(cmd: Cmd): Act[] {
  if (cmd.do === "add") return [`${cmd.kind}.add`];
  const kind = kindOfId(cmd.id);
  if (cmd.do === "move") return [`${kind}.${cmd.by}`];
  if (cmd.do === "reverse") return [`${kind}.reverse`];
  return Object.keys(cmd.with).map((f) => `${kind}.edit:${f}`);
}
