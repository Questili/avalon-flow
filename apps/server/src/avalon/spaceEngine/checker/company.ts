// company.ts: any company at all, known only by what has been asked about it. A question the facts so far don't
// answer is answered both ways, one after the other, so what holds every time holds in every company.
import {
  BIGGEST,
  largest,
  inside,
  type C,
  type CKind,
  type Field,
  type Node,
  type T,
} from "../lang.ts";
import { DATE_ZERO, feasible, negative, tight, times, plus, UNIT, type Lin } from "./linear.ts";
import { allReads } from "../sight.ts";

export type Num = { readonly lin: Lin; readonly timed?: boolean };
export type Sym = { readonly sym: string; readonly of?: ReadonlyArray<string> };
export type Val = null | boolean | Num | Sym;
/** One write, and what it touches as "kind.field". `born` is a record that wasn't there before it. */
export type Write = {
  readonly id: number;
  readonly obj: string;
  readonly kind: string;
  readonly born?: boolean;
  /** Written to every record that names `obj` in this field, or to any of them and not the others. */
  readonly each?: { readonly by: string; readonly isAll: boolean };
  readonly set: ReadonlyMap<string, Val>;
  readonly touch: ReadonlySet<string>;
};
type Agg = Extract<Node, { op: "agg" }>;
export type Law = { readonly key: string; readonly holds: (p: Company) => boolean };
/** What is taken as true of every company: the rules its records were saved under. */
export type Given = {
  readonly c: C;
  /** Kinds whose records have all been finished first. */
  readonly settled: ReadonlySet<string>;
  /** The version whose records are there already, saved while other fields were asked for. */
  readonly before?: C | undefined;
  /** What was worked out once about a field or a sum, whatever the company. */
  readonly known: Map<string, { blank: boolean; below: boolean }>;
  readonly fuel: { left: number };
  /** What is left for everything that is asked together. */
  readonly work?: { left: number };
};

/** The answers so far on one way through. One of one is an answer that had to be so, kept so it isn't worked out again. */
type Script = Array<{ i: number; readonly n: number; readonly of?: unknown }>;

const IMPOSSIBLE = new Error("no such company");
export const TOO_MUCH = new Error("too much to go through");
const NOTHING: Lin = { c: 0, t: new Map() };
export const count = (n: number): Num => ({ lin: { c: Math.round(n * UNIT), t: new Map() } });
export const word = (v: string): Sym => ({ sym: `'${v}` });
const isWord = (key: string) => key.startsWith("'");
/** Made up on the spot, so it is like nothing that is there. */
const isNew = (key: string) => key.startsWith("!");
export const isNum = (v: Val): v is Num => typeof v === "object" && v !== null && "lin" in v;
export const isSym = (v: Val): v is Sym => typeof v === "object" && v !== null && "sym" in v;
const places = (ty: T) => (ty.t === "num" || ty.t === "money" ? (ty.places ?? 0) : 0);
const isBag = (ty: T) => ty.t === "money" && ty.cur === "each";
const names = new WeakMap<Node, string>();
const texts = new Map<string, string>();
/** A short name that two formulas share only when they say the same. */
const nameOf = (n: Node): string => {
  let had = names.get(n);
  if (!had) {
    const text = JSON.stringify(n, (key, v) => (key === "ty" ? undefined : v));
    had = texts.get(text) ?? `${n.op}${texts.size}`;
    texts.set(text, had);
    names.set(n, had);
  }
  return had;
};
const readsThis = (n: Node): boolean => n.op === "this" || inside(n).some(readsThis);
const feet = new WeakMap<Node, { all: Set<string>; far: Set<string> }>();
/** What a formula reads, and "kind.*" for records it adds up. For a sum, `far` is what those don't say themselves. */
export const footOf = (c: C, n: Node, kind: string) => {
  let had = feet.get(n);
  if (!had) {
    const all = allReads(c, n, kind);
    const isFar = (depth: number) => (n.op === "agg" ? depth !== 1 : depth > 0);
    const names = (of: typeof all) => new Set(of.map((r) => `${r.kind}.${r.name}`));
    const summed = all.flatMap(({ kind: of, steps }) => {
      const last = steps.at(-1);
      return last && !("up" in last) ? [`${of}.*`] : [];
    });
    feet.set(
      n,
      (had = {
        all: names(all).union(new Set(summed)),
        far: names(all.filter((r) => isFar(r.steps.length))),
      }),
    );
  }
  return had;
};
export const meets = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  for (const x of a) if (b.has(x)) return true;
  return false;
};
const ownLaws = new WeakMap<CKind, ReadonlyArray<CKind["rules"][number]>>();
/** Whether a live record is sure to have this field filled in: always, or at some steps. */
export const isKept = ({ c, before }: Given, kind: string, name: string): boolean => {
  const f = c.kinds[kind]!.fields[name]!;
  if (before?.kinds[kind] && !before.kinds[kind]!.fields[name]?.d.need) return false;
  return !!f.d.need || (f.d.type === "serial" && !f.d.at);
};
const stagesKept = ({ c, before }: Given, kind: string, name: string): ReadonlyArray<string> => {
  const now = c.kinds[kind]!.fields[name]!.d.need_at ?? [];
  if (!before?.kinds[kind]) return now;
  const was = before.kinds[kind]!.fields[name]?.d;
  return was?.need ? now : now.filter((stage) => was?.need_at?.includes(stage));
};
/** Rules true of a record at any moment. A posted record's are asked only as its own kind is added to or reversed. */
const lawsOf = (c: C, k: CKind) => {
  let had = ownLaws.get(k);
  if (!had) {
    const isOwn = (r: string) => r.startsWith(`${k.name}.`);
    had = k.d.posted
      ? k.rules.filter((r) => [...footOf(c, r.node, k.name).all].every(isOwn))
      : k.rules;
    ownLaws.set(k, had);
  }
  return had;
};

export class Company {
  readonly given: Given;
  private script: Script;
  private at = 0;
  private lins: ReadonlyArray<Lin> = [];
  private places = new Map<string, number>();
  private truths = new Map<string, boolean>();
  private choices = new Map<string, ReadonlyArray<string>>();
  private same = new Map<string, string>();
  private unlike = new Set<string>();
  private sums = new Map<string, Val>();
  private leaves = new Map<string, { n: Agg; o: string; env: string }>();
  /** Amounts that say how many records there are, under every name they had before two records proved one. */
  private counts = new Set<string>();
  private products = new Map<string, readonly [Lin, Lin]>();
  private asked = new Set<string>();
  private made = 0;
  private guests = new Set<string>();
  /** Every record spoken of, and its kind. */
  readonly records = new Map<string, string>();
  writes: ReadonlyArray<Write> = [];
  /** What is so of this one besides the facts, asked only once something looks wrong. */
  doubts: ReadonlyArray<Law> = [];
  /** Collects every amount that was compared with nothing, for whoever looks for one that fits. */
  seen: Array<{ readonly lin: Lin; readonly p: Company }> | undefined;

  constructor(given: Given, script: Script = []) {
    this.given = given;
    this.script = script;
  }
  take(from: Company) {
    this.lins = from.lins;
    this.places = new Map(from.places);
    this.truths = new Map(from.truths);
    this.choices = new Map(from.choices);
    this.same = new Map(from.same);
    this.unlike = new Set(from.unlike);
    this.sums = new Map(from.sums);
    this.leaves = new Map(from.leaves);
    this.counts = new Set(from.counts);
    this.products = new Map(from.products);
    this.asked = new Set(from.asked);
    this.made = from.made;
    this.guests = new Set(from.guests);
    this.records.clear();
    for (const [id, kind] of from.records) this.records.set(id, kind);
    this.writes = from.writes;
    this.doubts = from.doubts;
    this.seen = from.seen;
  }
  copy(script: Script = []) {
    const out = new Company(this.given, script);
    out.take(this);
    return out;
  }
  /** Works something out the first time through and remembers it for the times after. */
  private once<R>(work: () => R): R {
    const had = this.script[this.at];
    if (!had) {
      const script = this.script;
      const of = work();
      script.push({ i: 0, n: 1, of });
      this.at = script.length;
      return of;
    }
    this.at++;
    return had.of as R;
  }
  /** Which of `n` answers this time. */
  fork(n: number): number {
    const had = this.script[this.at++];
    if (had) return had.i;
    this.script.push({ i: 0, n });
    return 0;
  }
  impossible(): never {
    throw IMPOSSIBLE;
  }
  /** Goes through `run` once for every way its questions can be answered. */
  every<R>(run: (p: Company) => R): Array<{ readonly p: Company; readonly r: R }> {
    const out: Array<{ p: Company; r: R }> = [];
    const script: Script = [];
    do {
      const { fuel, work } = this.given;
      // The more is known, the longer each way takes.
      if (work) work.left -= 1 + (this.lins.length + this.places.size) / HEAVY;
      if (--fuel.left < 0 || (work && work.left < 0)) throw TOO_MUCH;
      const p = this.copy(script);
      try {
        out.push({ p, r: run(p) });
      } catch (e) {
        if (e !== IMPOSSIBLE) throw e;
      }
      while (script.length && script.at(-1)!.i >= script.at(-1)!.n - 1) script.pop();
      if (script.length) script.at(-1)!.i++;
    } while (script.length);
    return out;
  }

  // Yes or no, words and links.
  truth(key: string): boolean {
    let had = this.truths.get(key);
    if (had === undefined) this.truths.set(key, (had = this.fork(2) === 0));
    return had;
  }
  rep(key: string): string {
    let at = key;
    for (let next = this.same.get(at); next !== undefined; next = this.same.get(at)) at = next;
    return at;
  }
  private domain(s: Sym): ReadonlyArray<string> | undefined {
    const key = this.rep(s.sym);
    return isWord(key) ? [key.slice(1)] : (this.choices.get(key) ?? s.of);
  }
  pin(id: string, stage: string) {
    this.choices.set(`${id}.stage`, [stage]);
  }
  isOneOf(s: Sym, of: ReadonlyArray<string>): boolean {
    const all = this.domain(s);
    if (!all) return of.some((v) => this.isSame(s, word(v)));
    const inside = all.filter((v) => of.includes(v));
    if (!inside.length || inside.length === all.length) return inside.length > 0;
    const yes = this.fork(2) === 0;
    this.choices.set(this.rep(s.sym), yes ? inside : all.filter((v) => !of.includes(v)));
    return yes;
  }
  isSame(a: Sym, b: Sym): boolean {
    const [ka, kb] = [this.rep(a.sym), this.rep(b.sym)];
    if (ka === kb) return true;
    if (isNew(ka) || isNew(kb) || (isWord(ka) && isWord(kb))) return false;
    const [da, db] = [this.domain(a), this.domain(b)];
    if (da && db) {
      const [few, other] = da.length <= db.length ? [da, b] : [db, a];
      const v = few[few.length === 1 ? 0 : this.fork(few.length)]!;
      if (few.length > 1) this.choices.set(few === da ? ka : kb, [v]);
      return this.isOneOf(other, [v]);
    }
    const key = [ka, kb].sort().join(" = ");
    if (this.unlike.has(key)) return false;
    if (this.fork(2) === 0) {
      this.join(ka, kb);
      return true;
    }
    this.unlike.add(key);
    return false;
  }
  /** From now on these are one, and so is all that was known of either. */
  join(a: string, b: string) {
    const [ka, kb] = [this.rep(a), this.rep(b)];
    if (ka === kb) return;
    const order = [...this.records.keys()];
    const isFirst = isWord(ka) || (!isWord(kb) && order.indexOf(ka) < order.indexOf(kb));
    const [now, old] = isFirst ? [ka, kb] : [kb, ka];
    this.same.set(old, now);
    if (!this.records.has(old)) return;
    const spoken = new RegExp(
      `(^|[[|·])${old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[.\\]|~]|$)`,
      "g",
    );
    const both = <V>(
      known: ReadonlyMap<string, V>,
      meet: (key: string, had: V, to: string) => void,
    ) => {
      const before = Array.from(known);
      for (const [key, had] of before) {
        const to = key.replace(spoken, `$1${now}`);
        if (to !== key) meet(key, had, to);
      }
    };
    both(this.truths, (_, had, to) => {
      if ((this.truths.get(to) ?? had) !== had) this.impossible();
      this.truths.set(to, had);
    });
    both(this.choices, (_, had, to) => {
      const left = (this.choices.get(to) ?? had).filter((v) => had.includes(v));
      if (!left.length) this.impossible();
      this.choices.set(to, left);
    });
    both(this.places, (key, had, to) => {
      if (this.counts.has(key)) this.counts.add(to);
      const d = plus(this.amount(to, had, false), this.amount(key, had, false), -1);
      this.learn(d);
      this.learn(times(d, -1)!);
    });
    both(this.sums, (_, had, to) => this.sums.set(to, this.sums.get(to) ?? had));
    both(this.leaves, (key, had, to) => {
      this.leaves.delete(key);
      this.leaves.set(to, { ...had, o: this.rep(had.o) });
    });
    both(this.records, (key, _, to) => {
      if (this.records.has(to)) this.join(key, to);
    });
  }
  isRecord(a: string, b: string): boolean {
    return this.isSame({ sym: a }, { sym: b });
  }

  // Amounts and days.
  amount(key: string, scale: number, isUnsigned: boolean): Lin {
    const lin: Lin = { c: 0, t: new Map([[key, UNIT]]) };
    if (!this.places.has(key)) {
      this.places.set(key, scale);
      if (isUnsigned) this.lins = [...this.lins, lin];
    }
    return lin;
  }
  learn(lin: Lin) {
    const line = tight(lin, this.places);
    if (this.at === this.script.length && !feasible(this.lins, line, this.given.work))
      this.impossible();
    if (line.t.size) this.lins = [...this.lins, line];
  }
  /** Whether this is nothing or more. */
  isLeast(lin: Lin): boolean {
    if (!lin.t.size) return lin.c >= 0;
    this.seen?.push({ lin, p: this });
    const far = lin.t.get("far");
    // That day is picked last, later than anything that was there before it.
    if (far && ![...lin.t.keys()].some((key) => key.includes("@"))) return far > 0;
    const yes = tight(lin, this.places);
    const no = negative(lin, this.places);
    let had = this.script[this.at];
    if (!had) {
      const can = [yes, no].map((line) => feasible(this.lins, line, this.given.work));
      this.script.push((had = { i: can[0] ? 0 : 1, n: can[0] && can[1] ? 2 : 1 }));
    }
    this.at++;
    const is = had.i === 0;
    if (had.n === 1) return is;
    this.lins = [...this.lins, is ? yes : no];
    return is;
  }
  private compare(o: string, d: Lin): boolean {
    if (o === ">=") return this.isLeast(d);
    if (o === "<") return !this.isLeast(d);
    if (o === "<=") return this.isLeast(times(d, -1)!);
    if (o === ">") return !this.isLeast(times(d, -1)!);
    const is = this.isLeast(d) && this.isLeast(times(d, -1)!);
    return o === "=" ? is : !is;
  }

  /** The least this amount is known to be, or undefined when it may be below nothing. */
  private leastOf(key: string): number | undefined {
    let least: number | undefined;
    for (const { c, t } of this.lins)
      if (c <= 0 && t.size === 1 && t.get(key) === UNIT) least = Math.max(least ?? 0, -c / UNIT);
    return least;
  }

  // Records, as they are after the first `v` writes.
  record(kind: string): string {
    const id = `${kind}#${++this.made}`;
    this.records.set(id, kind);
    return id;
  }
  newborn(kind: string): string {
    const id = `!${kind}${++this.made}`;
    this.records.set(id, kind);
    return id;
  }
  something(): Sym {
    return { sym: `!${++this.made}` };
  }
  /** A value the app fills in that nothing here works out. */
  anything(ty: T, isUnsigned: boolean): Val {
    const key = `any@${++this.made}`;
    return this.truth(`${key}?`) ? null : this.typed(key, ty, isUnsigned);
  }
  /** Takes over what `from` knows of the amounts in `lin`. */
  meet(lin: Lin, from: Company) {
    for (const key of lin.t.keys()) {
      if (this.places.has(key)) continue;
      const isUnsigned = from.lins.some((l) => l.t.size === 1 && !l.c && l.t.get(key) === UNIT);
      this.amount(key, from.places.get(key) ?? 0, isUnsigned);
    }
  }
  knows(key: string) {
    return this.places.has(key);
  }
  nextWrite() {
    return ++this.made;
  }
  private isWritten(o: string, { obj, each, id }: Write, before: number): boolean {
    if (!each) return this.isRecord(o, obj);
    const to = this.read(o, each.by, before);
    if (!isSym(to) || !this.isRecord(to.sym, obj)) return false;
    return each.isAll || this.truth(`${this.rep(o)} by ${id}`);
  }
  read(o: string, name: string, v: number): Val {
    const kind = this.records.get(this.rep(o))!;
    for (let i = v; i > 0; i--) {
      const w = this.writes[i - 1]!;
      if (w.kind === kind && w.set.has(name) && this.isWritten(o, w, i - 1))
        return w.set.get(name)!;
    }
    const id = this.rep(o);
    if (isNew(id)) return null;
    const k = this.given.c.kinds[kind]!;
    const key = `${id}.${name}`;
    if (name === "stage") return { sym: key, of: k.stages };
    const f = k.fields[name]!;
    if (!isKept(this.given, kind, name) && this.truth(`${key}?`)) return null;
    return this.typed(key, f.ty, !this.isBelow(k, f));
  }
  /** Whether it can hold less than nothing. What the app fills in isn't checked, so its formulas are asked. */
  private isBelow(k: CKind, f: Field): boolean {
    const { c, before, known } = this.given;
    if ((f.ty.t !== "num" && f.ty.t !== "money") || f.d.signed) return true;
    const key = `${k.name}.${f.name}`;
    const had = known.get(key);
    if (had) return had.below;
    const out = { blank: false, below: true };
    known.set(key, out);
    const worked = Object.values(c.kinds).flatMap(
      (
        from,
      ): {
        readonly from: CKind;
        readonly node: Node;
        readonly step?: CKind;
      }[] => [
        ...(from === k && f.start ? [{ from, node: f.start }] : []),
        ...(from === k ? Object.values(from.sets).flat() : [])
          .filter(({ name }) => name === f.name)
          .map(({ node }) => ({ from, node })),
        ...Object.values(from.makes)
          .filter((mk) => mk.kind === k.name)
          .flatMap((mk) =>
            mk.with.map((one) => ({
              ...one,
              ...(mk.each ? { from: c.kinds[mk.each.kind]!, step: from } : { from }),
            })),
          )
          .filter(({ name }) => name === f.name),
      ],
    );
    const isUnder = ({ from, node, step }: (typeof worked)[number]) => {
      const any = new Company({ ...this.given, settled: new Set() });
      any.records.set(DRAFT, from.name);
      if (step) any.records.set(STEP, step.name);
      return any
        .every((q) => {
          const val = q.ev(node, DRAFT, 0, step && STEP);
          return val === null || (isNum(val) && q.isLeast(val.lin));
        })
        .some(({ p, r }) => !r && !p.isRuledOut());
    };
    out.below = !!before?.kinds[k.name]?.fields[f.name]?.d.signed || worked.some(isUnder);
    return out.below;
  }
  private typed(key: string, ty: T, isUnsigned: boolean): Val {
    switch (ty.t) {
      case "num":
      case "money":
        return isBag(ty) ? { sym: key } : { lin: this.amount(key, places(ty), isUnsigned) };
      case "date":
        return { lin: this.amount(key, 0, false), timed: !!ty.time };
      case "choice":
        return { sym: key, of: ty.of };
      case "bool":
        return this.truth(key);
      case "link":
        if (!this.records.has(key)) this.records.set(key, ty.to);
        return { sym: key };
      default:
        return { sym: key };
    }
  }
  /** The last write, of the first `v`, that one of these reads. */
  private lastOf(foot: ReadonlySet<string>, v: number): number {
    let j = v;
    while (j > 0 && !meets(this.writes[j - 1]!.touch, foot)) j--;
    return j;
  }
  /** An answer nothing is known of, except that it is the same one until something it reads changes. */
  private unknown(n: Node, o: string, v: number, env: string, isThere = n.op === "fact"): Val {
    const j = this.lastOf(footOf(this.given.c, n, this.records.get(this.rep(o)) ?? "").all, v);
    const when = j ? `@${this.writes[j - 1]!.id}` : "";
    const key = `${nameOf(n)}[${this.rep(o)}|${env}]${when}`;
    return !isThere && this.truth(`${key}?`) ? null : this.typed(key, n.ty, false);
  }
  ev(n: Node, o: string, v: number, env = ""): Val {
    switch (n.op) {
      case "lit":
        if (typeof n.v === "number")
          return Math.abs(n.v) > 1e9 ? this.unknown(n, o, v, env) : count(n.v);
        if (n.ty.t === "date") return count(Date.parse(`${n.v.slice(0, 10)}Z`) / 864e5 - DATE_ZERO);
        return word(n.v);
      case "today":
      case "now": {
        const timed = n.op === "now";
        for (let i = v; i > 0; i--) {
          const day = this.writes[i - 1]!.set.get("today");
          if (day && isNum(day)) return { lin: day.lin, timed };
        }
        return { lin: this.amount("today", 0, false), timed };
      }
      case "company": {
        if (n.name !== "last_month_end") return this.unknown(n, o, v, env);
        const day = this.ev({ op: "today", ty: n.ty }, o, v, env) as Num;
        const out = this.amount(`last_month_end(${keyOf(day.lin)})`, 0, false);
        this.learn(plus(plus(day.lin, out, -1), count(1).lin, -1));
        return { lin: out };
      }
      case "me":
        return { sym: "me" };
      case "stage":
      case "field":
        return this.read(o, n.op === "stage" ? "stage" : n.name, v);
      case "value":
        return this.ev(this.given.c.kinds[n.kind]!.values[n.name]!.node, o, v, env);
      case "via": {
        const at = this.read(o, n.link, v);
        if (!isSym(at)) return null;
        const to = this.rep(at.sym);
        const isGone = !!this.given.c.kinds[n.to]!.d.posted && !isNew(to) && this.truth(`${to}~`);
        return isGone ? null : this.ev(n.x, to, v, env);
      }
      case "this":
        return env ? this.ev(n.x, env, v) : null;
      case "and":
      case "or": {
        const settles = n.op === "or";
        const a = this.ev(n.a, o, v, env);
        if (a === settles) return settles;
        const b = this.ev(n.b, o, v, env);
        return b === settles ? settles : a === null || b === null ? null : !settles;
      }
      case "not": {
        const a = this.ev(n.a, o, v, env);
        return a === null ? null : !a;
      }
      case "if": {
        const is = this.ev(n.c, o, v, env);
        return is === null ? null : this.ev(is ? n.a : n.b, o, v, env);
      }
      case "blank":
        return this.ev(n.a, o, v, env) === null;
      case "state_of":
      case "days_in":
        return this.ev(n.a, o, v, env) === null ? null : this.unknown(n, o, v, env);
      case "in": {
        const a = this.ev(n.a, o, v, env);
        return isSym(a) ? this.isOneOf(a, n.of) !== n.not : null;
      }
      case "has": {
        const [a, b] = [this.ev(n.a, o, v, env), this.ev(n.b, o, v, env)];
        if (!isSym(a) || !isSym(b)) return false;
        return this.truth(`${this.rep(a.sym)} has ${this.rep(b.sym)}`);
      }
      case "days": {
        const a = this.ev(n.a, o, v, env);
        const b = a === null ? null : this.ev(n.b, o, v, env);
        return isNum(a) && isNum(b) ? { lin: plus(b.lin, a.lin, -1) } : null;
      }
      case "workdays": {
        const a = this.ev(n.a, o, v, env);
        const b = a === null ? null : this.ev(n.b, o, v, env);
        if (!isNum(a) || !isNum(b)) return null;
        const span = plus(b.lin, a.lin, -1);
        if (!this.isLeast(span)) return count(0);
        // Which days are off isn't known: anything from none of them to every one.
        const out = this.amount(`workdays(${keyOf(a.lin)}, ${keyOf(b.lin)})`, 0, true);
        this.learn(plus(plus(span, count(1).lin), out, -1));
        return { lin: out };
      }
      case "add_workdays": {
        const a = this.ev(n.a, o, v, env);
        const b = a === null ? null : this.ev(n.b, o, v, env);
        if (!isNum(a) || !isNum(b)) return null;
        if (!b.lin.t.size && !b.lin.c) return a;
        const out = this.amount(`add_workdays(${keyOf(a.lin)}, ${keyOf(b.lin)})`, 0, false);
        const further = plus(plus(out, a.lin, -1), b.lin, -1);
        this.learn(this.isLeast(b.lin) ? further : times(further, -1)!);
        return { lin: out, timed: !!a.timed };
      }
      case "workhours": {
        const a = this.ev(n.a, o, v, env);
        const b = a === null ? null : this.ev(n.b, o, v, env);
        if (!isNum(a) || !isNum(b)) return null;
        const span = plus(b.lin, a.lin, -1);
        if (!this.isLeast(span)) return count(0);
        // When it is open isn't known: anything from not at all to every hour of those days.
        const out = this.amount(`workhours(${keyOf(a.lin)}, ${keyOf(b.lin)})`, 2, true);
        this.learn(plus(times(plus(span, count(1).lin), 24)!, out, -1));
        return { lin: out };
      }
      case "add_workhours": {
        const a = this.ev(n.a, o, v, env);
        const b = a === null ? null : this.ev(n.b, o, v, env);
        if (!isNum(a) || !isNum(b)) return null;
        if (!b.lin.t.size && !b.lin.c) return a;
        const out = this.amount(`add_workhours(${keyOf(a.lin)}, ${keyOf(b.lin)})`, 0, false);
        const further = plus(out, a.lin, -1);
        this.learn(this.isLeast(b.lin) ? further : times(further, -1)!);
        return { lin: out, timed: true };
      }
      case "cmp": {
        const a = this.ev(n.a, o, v, env);
        return a === null ? null : this.compared(n, a, this.ev(n.b, o, v, env));
      }
      case "round": {
        const a = this.ev(n.a, o, v, env);
        return isNum(a) ? this.rounded(a.lin) : a === null ? null : this.unknown(n, o, v, env);
      }
      case "bin": {
        const a = this.ev(n.a, o, v, env);
        const b = a === null ? null : this.ev(n.b, o, v, env);
        if (a === null || b === null) return null;
        const is = isNum(a) && isNum(b) ? this.worked(n, a, b) : undefined;
        if (is !== undefined && isNum(is) && (n.ty.t === "num" || n.ty.t === "money")) {
          // The linear proof works over unbounded amounts. A real intermediate outside its
          // fixed precision is blank, so that branch must also have a way to finish.
          let low = is.lin.c;
          let high = is.lin.c;
          for (const [key, factor] of is.lin.t) {
            const p = this.places.get(key) ?? 0;
            // Counts are lengths of record arrays. Subtracting them from an unsigned
            // quantity cannot overflow at its upper end, even for the largest quantity.
            const counted = this.counts.has(key);
            const least = this.leastOf(key) ?? (counted ? 0 : undefined);
            const size =
              n.o === "*" && this.products.has(key)
                ? Infinity
                : counted
                  ? 0xffff_ffff
                  : Math.min(BIGGEST, largest(p) / 10 ** p);
            low += factor * (factor < 0 ? size : (least ?? -size));
            high += factor * (factor > 0 ? size : (least ?? -size));
          }
          const scale = places(n.ty);
          if (
            Math.max(high, -low) > (largest(scale) / 10 ** scale) * UNIT &&
            this.truth(`overflow:${keyOf(is.lin)}:${scale}`)
          )
            return null;
        }
        return is === undefined ? this.unknown(n, o, v, env) : is;
      }
      case "agg":
        return this.sum(n, o, v, env);
      default:
        return this.unknown(n, o, v, env);
    }
  }
  private compared(n: Extract<Node, { op: "cmp" }>, a: Val, b: Val): boolean | null {
    if (a === null || b === null) return null;
    if (isNum(a) && isNum(b)) {
      const d = plus(a.lin, b.lin, -1);
      if (n.day || !a.timed || !b.timed) return this.compare(n.o, d);
      const [least, most] = [this.isLeast(d), this.isLeast(times(d, -1)!)];
      if (least && most) return this.truth(`${nameOf(n)} ${[...a.lin.t, ...b.lin.t].join()}`);
      return n.o === "!=" || (n.o !== "=" && n.o.startsWith(least ? ">" : "<"));
    }
    if (isSym(a) && isSym(b)) return this.isSame(a, b) === (n.o === "=");
    if (typeof a === "boolean" && typeof b === "boolean") return (a === b) === (n.o === "=");
    return this.truth(`${nameOf(n)} ${JSON.stringify([a, b])}`);
  }
  /** Whether it never has more than this many decimals. */
  isWhole(lin: Lin, places = 0) {
    const step = UNIT / 10 ** places;
    const isEven = ([key, by]: [string, number]) =>
      (by / 10 ** (this.places.get(key) ?? 0)) % step === 0;
    return [...lin.t].every(isEven) && lin.c % step === 0;
  }
  private rounded(lin: Lin): Num {
    if (this.isWhole(lin)) return { lin };
    const out = this.amount(`round(${keyOf(lin)})`, 0, false);
    const off = plus(out, lin, -1);
    this.learn(plus(off, count(0.5).lin));
    this.learn(plus(times(off, -1)!, count(0.5).lin));
    return { lin: out };
  }
  private worked(n: Extract<Node, { op: "bin" }>, a: Num, b: Num): Val | undefined {
    if (n.ty.t === "date") {
      const unit = n.b.ty.t === "num" ? (n.b.ty.unit ?? "days") : "days";
      if (unit !== "days" || !this.isWhole(b.lin)) return undefined;
      return { lin: plus(a.lin, b.lin, n.o === "-" ? -1 : 1), timed: !!a.timed };
    }
    if (isBag(n.ty)) return undefined;
    if (n.o === "+" || n.o === "-") return { lin: plus(a.lin, b.lin, n.o === "-" ? -1 : 1) };
    if (n.o === "/") {
      if (this.isLeast(b.lin) && this.isLeast(times(b.lin, -1)!)) return null;
      return a.lin.t.size || a.lin.c ? undefined : count(0);
    }
    const [by, of] = a.lin.t.size ? [b.lin, a.lin] : [a.lin, b.lin];
    if (!by.t.size) {
      const lin = times(of, by.c / UNIT);
      return lin && { lin };
    }
    const key = [keyOf(a.lin), keyOf(b.lin)].sort().join(" * ");
    this.products.set(key, [a.lin, b.lin]);
    return { lin: this.amount(key, places(n.a.ty) + places(n.b.ty), false) };
  }

  // Sums. A write moves a sum by what the written record brings, and by what the others change because of it.
  private brings(n: Agg, q: string, o: string, v: number): Lin | null {
    if (n.link) {
      const to = this.read(q, n.link, v);
      if (!isSym(to) || !this.isRecord(to.sym, o)) return NOTHING;
    }
    if (n.where && this.ev(n.where, q, v, o) !== true) return NOTHING;
    if (n.from) {
      const [from, to, on] = [this.ev(n.from, o, v), this.ev(n.to!, o, v), this.ev(n.on!, q, v, o)];
      if (!isNum(from) || !isNum(to) || !isNum(on)) return NOTHING;
      if (!this.isLeast(plus(on.lin, from.lin, -1)) || !this.isLeast(plus(to.lin, on.lin, -1)))
        return NOTHING;
    }
    if (n.fn === "count") return count(1).lin;
    const it = this.ev(n.item!, q, v, o);
    return isNum(it) ? it.lin : null;
  }
  /** Some record it may add up, linked as it has to be. */
  private one(n: Agg, o: string): string {
    const q = this.record(n.kind);
    if (n.link) {
      const to = this.read(q, n.link, 0);
      if (!isSym(to) || isNew(this.rep(o))) this.impossible();
      this.join(o, to.sym);
    }
    if (this.given.settled.has(n.kind)) this.assume(this.isDone(q, 0));
    return q;
  }
  assume(is: boolean) {
    if (!is) this.impossible();
  }
  isDone(o: string, v: number) {
    return this.ev(this.given.c.kinds[this.records.get(this.rep(o))!]!.done!, o, v) === true;
  }
  /** Whether what it adds up can be empty or below nothing, for any record there may be. */
  private nature(n: Agg, o: string) {
    const kind = this.records.get(this.rep(o)) ?? "";
    const { known } = this.given;
    const key = `${kind} ${nameOf(n)}`;
    const had = known.get(key);
    if (had) return had;
    const out = { blank: false, below: false };
    if (n.fn === "count") return out;
    known.set(key, { blank: true, below: true });
    const any = new Company({ ...this.given, settled: new Set() });
    if (kind) any.records.set("any", kind);
    for (const { p, r } of any.every((q) => {
      const lin = q.brings(n, q.one(n, kind ? "any" : ""), kind ? "any" : "", 0);
      return lin === null ? "blank" : q.isLeast(lin) ? undefined : "below";
    }))
      if (r && !out[r] && !p.isRuledOut()) out[r] = true;
    known.set(key, out);
    return out;
  }
  /** Whether records that are all finished bring nothing to it, in any company. */
  private isNothing(n: Agg, o: string): boolean {
    const { known, settled } = this.given;
    const kind = this.records.get(o) ?? "";
    const key = `${kind} ${nameOf(n)} ${[...settled].sort().join()}`;
    const had = known.get(key);
    if (had) return !had.below;
    const out = { blank: false, below: true };
    known.set(key, out);
    const any = new Company(this.given);
    if (kind) any.records.set("any", kind);
    out.below = any
      .every((q) => q.brings(n, q.one(n, kind ? "any" : ""), kind ? "any" : "", 0))
      .some(({ p, r }) => !(r && !r.t.size && !r.c) && !p.isRuledOut());
    return !out.below;
  }
  /** Whether one of the records added since is among those the earliest or the latest is taken of. */
  private isAnyNew(n: Agg, o: string, v: number): boolean {
    if (n.by || (n.fn !== "earliest" && n.fn !== "latest")) return false;
    return this.writes.slice(0, v).some((w) => {
      const it = w.born && w.kind === n.kind ? this.brings(n, w.obj, o, v) : NOTHING;
      return it !== null && it !== NOTHING;
    });
  }
  private sum(n: Agg, o: string, v: number, env: string): Val {
    const c = this.given.c;
    const isNested = !!n.from && (readsThis(n.from) || readsThis(n.to!));
    if (n.by || isNested || isBag(n.ty) || (n.fn !== "sum" && n.fn !== "count"))
      return this.unknown(n, o, v, env, this.isAnyNew(n, o, v));
    const id = this.rep(o);
    const foot = footOf(c, n, this.records.get(id) ?? "");
    const j = this.lastOf(foot.all, v);
    const bornAt = this.writes.findIndex((w) => w.born && w.obj === id) + 1;
    if (n.link && bornAt && j <= bornAt) return count(0);
    if (!j) return this.start(n, id);
    const w = this.writes[j - 1]!;
    const key = `${nameOf(n)}[${id}]@${w.id}`;
    const had = this.sums.get(key);
    if (had !== undefined) return had;
    const answer = (val: Val) => {
      this.sums.set(key, val);
      return val;
    };
    const before = this.sum(n, o, j - 1, env);
    if (!isNum(before)) return answer(this.unknown(n, o, v, env));
    const isFar = meets(w.touch, foot.far) || (!!w.each && w.kind === n.kind);
    let now = before.lin;
    let all = NOTHING;
    const known = [
      ...(w.kind === n.kind && !w.each ? [w.obj] : []),
      ...(isFar
        ? this.writes.slice(0, j - 1).flatMap((x) => (x.born && x.kind === n.kind ? [x.obj] : []))
        : []),
    ];
    for (const q of new Set(known)) {
      const was = w.born && q === w.obj ? NOTHING : this.brings(n, q, id, j - 1);
      const is = this.brings(n, q, id, j);
      if (was === null) return answer(this.unknown(n, o, v, env));
      if (is === null) return answer(null);
      now = plus(plus(now, was, -1), is);
      all = plus(all, is);
    }
    // However many left, there are never fewer than none.
    if (n.fn === "count" && now.c < 0) this.learn(now);
    if (!isFar) return answer({ lin: now });
    const { isUp, isDown, isNone } = this.once(() => this.others(n, id, w, j));
    if (isNone) return answer({ lin: all });
    if (isUp && isDown) return answer({ lin: now });
    const nature = this.nature(n, id);
    if (nature.blank && this.truth(`${key}?`)) return answer(null);
    const after = this.amount(key, places(n.ty), !nature.below);
    if (n.fn === "count") this.counts.add(key);
    if (isUp) this.learn(plus(after, now, -1));
    if (isDown) this.learn(plus(now, after, -1));
    return answer({ lin: after });
  }
  /** Which way the `j`th write can move what the records nobody spoke of bring to a sum. */
  private others(n: Agg, id: string, w: Write, j: number) {
    let [isUp, isDown, isNone] = [true, true, true];
    for (const { p, r } of this.every((x) => {
      // They may ask about this very sum, and so on without end.
      x.doubts = [];
      const q = x.one(n, id);
      if (w.kind === n.kind && !w.each) x.assume(!x.isRecord(q, w.obj));
      const [was, is] = [x.brings(n, q, id, j - 1), x.brings(n, q, id, j)];
      if (was === null || is === null) return { up: false, down: false, none: false };
      const d = plus(is, was, -1);
      return {
        up: x.isLeast(d),
        down: x.isLeast(times(d, -1)!),
        none: !is.t.size && !is.c,
      };
    })) {
      const isTold = (r.up || !isUp) && (r.down || !isDown);
      if (isTold && (r.none || !isNone)) continue;
      if (!isTold && p.isRuledOut()) continue;
      isUp &&= r.up;
      isDown &&= r.down;
      isNone &&= r.none;
    }
    return { isUp, isDown, isNone };
  }
  /** What it comes to before anything is written. */
  private start(n: Agg, id: string): Val {
    const key = `${nameOf(n)}[${id}]`;
    const had = this.sums.get(key);
    if (had !== undefined) return had;
    const isNone = this.given.settled.has(n.kind) && this.isNothing(n, id);
    const nature = this.nature(n, id);
    const val: Val = isNone
      ? count(0)
      : nature.blank && this.truth(`${key}?`)
        ? null
        : { lin: this.amount(key, places(n.ty), !nature.below) };
    this.sums.set(key, val);
    if (isNum(val) && val.lin.t.size) {
      this.leaves.set(key, { n, o: id, env: "" });
      if (n.fn === "count") this.counts.add(key);
    }
    return val;
  }

  /** What all of these have in common, which is true whichever of them it is. */
  static common(ways: ReadonlyArray<Company>): Company {
    const out = ways[0]!.copy();
    const others = ways.slice(1);
    if (!others.length) return out;
    const lines = others.map((p) => new Set(p.lins.map(keyOf)));
    out.lins = out.lins.filter((lin) => lines.every((has) => has.has(keyOf(lin))));
    const keep = (of: (p: Company) => Map<string, unknown>, isLike = Object.is) => {
      for (const [key, had] of of(out))
        if (!others.every((p) => of(p).has(key) && isLike(of(p).get(key), had)))
          of(out).delete(key);
    };
    keep((p) => p.truths);
    keep((p) => p.same);
    keep((p) => p.places);
    keep(
      (p) => p.sums,
      (a, b) => JSON.stringify(told(a as Val)) === JSON.stringify(told(b as Val)),
    );
    keep((p) => p.records);
    for (const key of out.leaves.keys()) if (!out.sums.has(key)) out.leaves.delete(key);
    for (const key of out.products.keys()) if (!out.places.has(key)) out.products.delete(key);
    for (const key of out.unlike)
      if (!others.every((p) => p.unlike.has(key))) out.unlike.delete(key);
    for (const [key, had] of out.choices) {
      const all = others.map((p) => p.choices.get(key));
      if (all.some((of) => !of)) out.choices.delete(key);
      else out.choices.set(key, [...new Set([...had, ...all.flatMap((of) => of!)])]);
    }
    out.doubts = out.doubts.filter((law) => others.every((p) => p.doubts.includes(law)));
    // What they were asked may have been answered differently, so it is asked again.
    out.asked.clear();
    out.made = Math.max(...ways.map((p) => p.made));
    return out;
  }

  // What is true of every company, asked only once something looks wrong.
  private laws(): Law[] {
    const { c, settled } = this.given;
    const out = [...this.doubts];
    for (const [id, kind] of this.records) {
      if (id === DRAFT || this.rep(id) !== id || isNew(id) || id.split(".").length > 3) continue;
      const k = c.kinds[kind];
      if (!k) continue;
      if (settled.has(kind) && id !== "r")
        out.push({ key: `${id} done`, holds: (p) => p.isDone(id, 0) });
      for (const f of Object.values(k.fields)) {
        const at = stagesKept(this.given, kind, f.name);
        if (at.length && this.truths.get(`${id}.${f.name}?`))
          out.push({
            key: `${id}.${f.name} needed`,
            holds: (p) => !p.isOneOf(p.read(id, "stage", 0) as Sym, at),
          });
      }
      for (const r of lawsOf(c, k))
        out.push({ key: `${id} ${r.name}`, holds: (p) => p.ev(r.node, id, 0) === true });
    }
    for (const [key, [a, b]] of this.products)
      out.push({
        key,
        holds: (p) => {
          const [la, lb] = [p.isLeast(a), p.isLeast(b)];
          const [za, zb] = [la && p.isLeast(times(a, -1)!), lb && p.isLeast(times(b, -1)!)];
          const is = p.amount(key, 0, false);
          if (za || zb) {
            p.learn(is);
            p.learn(times(is, -1)!);
          } else {
            const by = la === lb ? 1 : -1;
            p.learn(
              plus(times(is, by)!, { c: (p.places.get(key) ?? 0) > 6 ? 0 : -1, t: new Map() }),
            );
          }
          return true;
        },
      });
    for (const [key, { n, o }] of this.leaves) {
      if (this.nature(n, o).below) continue;
      const isOf = (q: string) => !n.link || this.rep(`${q}.${n.link}`) === this.rep(o);
      for (const [q, kind] of this.records)
        if (kind === n.kind && this.rep(q) === q && !isNew(q) && isOf(q))
          out.push({
            key: `${key} has ${q}`,
            holds: (p) => {
              const it = p.brings(n, q, o, 0);
              if (it) p.learn(plus(p.amount(key, 0, false), it, -1));
              return it !== null;
            },
          });
    }
    // Last, since each speaks of a record nobody asked about: a sum that isn't nothing has something in it.
    for (const [key, { n, o }] of this.leaves)
      if (!this.guests.has(o.split(".")[0]!))
        out.push({
          key: `${key} is made of something`,
          holds: (p) => {
            const lin = p.amount(key, 0, false);
            if (p.isLeast(lin) && p.isLeast(times(lin, -1)!)) return true;
            const guest = p.one(n, o);
            p.guests.add(guest);
            const it = p.brings(n, guest, o, 0);
            return it !== null && !(p.isLeast(it) && p.isLeast(times(it, -1)!));
          },
        });
    return out;
  }
  /** True when no company can be like this. Not finding out in time says that one may be. `isBrief` asks less. */
  isRuledOut(also: ReadonlyArray<Law> = [], isBrief = false): boolean {
    const most = Math.min(MOST_DOUBTS, this.given.fuel.left);
    const fuel = { left: most };
    const p = new Company({ ...this.given, fuel });
    p.take(this);
    p.seen = undefined;
    try {
      return p.isContradiction(also, isBrief);
    } catch (e) {
      if (e !== TOO_MUCH) throw e;
      return false;
    } finally {
      this.given.fuel.left -= most - Math.max(0, fuel.left);
    }
  }
  private isContradiction(also: ReadonlyArray<Law>, isBrief: boolean): boolean {
    let best: { key: string; ways: Company[] } | undefined;
    let isFurther: boolean;
    do {
      best = undefined;
      isFurther = false;
      for (const law of [...also, ...this.laws()]) {
        if (this.asked.has(law.key)) continue;
        const ways = this.every((p) => p.assume(law.holds(p))).map(({ p }) => p);
        if (!ways.length) return true;
        if (ways.length === 1) {
          this.take(ways[0]!);
          this.asked.add(law.key);
          isFurther = true;
        } else if (!best || ways.length < best.ways.length) best = { key: law.key, ways };
      }
    } while (isFurther);
    if (!best || isBrief) return false;
    const { key, ways } = best;
    return ways.every((p) => {
      p.asked.add(key);
      return p.isContradiction(also, isBrief);
    });
  }
}
/** A record still being filled in, which no rule has been asked about. */
const DRAFT = "draft";
/** The record a step is on, while what it makes for others is worked out. */
const STEP = "step";
const MOST_DOUBTS = 1_500;
const HEAVY = 50;
const told = (v: Val) => (isNum(v) ? keyOf(v.lin) : v);
export const keyOf = (lin: Lin) =>
  [...lin.t]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, by]) => `${by}·${key}`)
    .concat(String(lin.c))
    .join("+");
