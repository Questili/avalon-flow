// The in-memory reader of the formula tree. The database reads the same tree through sql.ts.
import {
  AVALON_CURRENCY_CODES,
  AVALON_DEFAULT_HOME_CURRENCY,
  avalonCurrency,
} from "@t3tools/contracts/avalonCurrency";
import * as DateTime from "effect/DateTime";

import { everyName } from "./asleep.ts";
import { companyDetailValue, type CompanyDetails } from "./companyDetails.ts";
import {
  fieldNode,
  fusedProduct,
  inside,
  largest,
  placesOf,
  type C,
  type CKind,
  type Node,
  type T,
} from "./lang.ts";
import { holding, recIn } from "./recList.ts";
import { daysIn, stateOf } from "./textShapes.ts";
import type { Raw } from "./types.ts";
import {
  FROM_1970,
  minuteOf,
  minutesOpen,
  momentAfter,
  workdayAfter,
  workdaysIn,
  workWeekOf,
} from "./workdays.ts";

export { largest, placesOf } from "./lang.ts";

export type Bag = Record<string, number>;
export type Cell = Raw;
export type Rec = {
  id: string;
  kind: string;
  rev: number;
  stage: string;
  cur: string;
  f: Record<string, Cell>;
  /** Who added it, and the moments it was added, last changed and reached its stage. */
  by: string;
  at: string;
  changed: string;
  since: string;
  /** The stage before its most recent stage change, for moves with `to: previous`. */
  prevStage?: string | undefined;
  /** Original day of the month (1..31) kept across repeating occurrences. */
  anchorDay?: number | undefined;
  /** True once this occurrence has spawned its next repeat. */
  repeated?: boolean | undefined;
  /** The occurrence that made this one, or claimed it when it was entered by hand. */
  repeatOf?: string;
  undone?: string;
};
/** `now` is the moment a write is stamped with; without it, midnight today. */
export type State = {
  today: string;
  now?: string;
  home?: string;
  company?: CompanyDetails;
  by: Record<string, Rec[]>;
  n: Record<string, number>;
  /** Told how much each reading takes, and throws once that is too much. */
  spend?: ((steps: number) => void) | undefined;
};
export const momentOf = (s: State) => s.now ?? `${s.today}T00:00`;
/** The currency the company keeps its books in. */
export const homeOf = (s: State) => s.home ?? AVALON_DEFAULT_HOME_CURRENCY;
export const DECIMALS: Readonly<Record<string, number>> = Object.fromEntries(
  [...AVALON_CURRENCY_CODES].map((code) => [code, avalonCurrency(code).decimals]),
);

export const empty = (c: C, today: string): State => ({
  today,
  by: Object.fromEntries(everyName(c.kinds).map((k) => [k, []])),
  n: {},
});
export const kindOfId = (id: string) => id.slice(0, id.lastIndexOf(":"));
export const find = (s: State, id: Cell | undefined): Rec | undefined => {
  if (typeof id !== "string" || !id) return undefined;
  const all: unknown = s.by[kindOfId(id)];
  // A made-up kind can be a name every object has, such as "constructor".
  if (!Array.isArray(all)) return undefined;
  return recIn(all as Rec[], id);
};

export type Cx = {
  c: C;
  s: State;
  me: string;
  see?: ((r: Rec) => boolean) | undefined;
  /** Where a value of this record is worked out, for someone who may not see everything. */
  at?: (r: Rec, name: string) => Cx | undefined;
  /** A period: from a day, up to but not including another. `from: ""` means records with no date. */
  from?: string | undefined;
  to?: string | undefined;
  /** The one part of a figure being worked out, while it is split by a field. */
  split?: { readonly field: string; readonly key: string | null } | undefined;
  /** The enclosing record while an aggregate runs `where` or `on` on another kind. */
  outer?: Rec | undefined;
  /** The summed item and group key while `by ... as ...` runs once per group. */
  group?: { item: Cell; by: Cell; alsoBy: Cell } | undefined;
  memo: Map<Rec, Cell[]>;
};
type Fn = (x: Cx, r: Rec) => Cell;
export const cx = (c: C, s: State, me = "", see?: Cx["see"]): Cx => ({
  c,
  s,
  me,
  see,
  memo: new Map(),
});

// Every number has a fixed count of decimal places. Sums are done on whole numbers at that scale,
// so 0.1 + 0.2 is 0.3. What no longer fits is blank, never nearly right.
const scale = (places: number) => 10 ** places;
/**
 * A text as `unique` and `apart` compare it: capitals, accents and stray spaces don't count. Only the
 * marks put over Latin, Greek and Cyrillic letters go, since in other scripts a mark is a letter.
 */
export const alikeText = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const alikes = new WeakMap<Rec["f"], Map<string, string>>();
/** A field as it is compared with another record's. */
export const compared = (k: CKind, f: Rec["f"], name: string): Cell | undefined => {
  const value = f[name];
  if (typeof value !== "string" || k.fields[name]?.ty.t !== "text") return value;
  let had = alikes.get(f);
  if (had === undefined) alikes.set(f, (had = new Map()));
  let alike = had.get(name);
  if (alike === undefined) had.set(name, (alike = alikeText(value)));
  return alike;
};
export const whole = (v: number, places: number): number => {
  if (!places) return v;
  const unit = scale(places);
  const n = Math.round(v * unit);
  return n / unit === v ? n : ([n - 1, n + 1].find((near) => near / unit === v) ?? n);
};
export const back = (n: number | bigint, places: number) =>
  n <= largest(places) && n >= -largest(places)
    ? (places ? Number(n) / scale(places) : Number(n)) || 0
    : null;
/** Adds without losing a digit on the way: a total may pass the largest and come back. */
const adding = (total: number | bigint, v: number): number | bigint => {
  if (typeof total === "bigint") return total + BigInt(v);
  const next = total + v;
  return Number.isSafeInteger(next) ? next : BigInt(total) + BigInt(v);
};
const plus = (a: number, pa: number, b: number, pb: number, sign: number, p: number) => {
  const l = whole(a, pa) * scale(p - pa);
  const r = whole(b, pb) * scale(p - pb) * sign;
  if (Number.isSafeInteger(l) && Number.isSafeInteger(r)) return back(l + r, p);
  const up = (v: number, from: number) => BigInt(whole(v, from)) * 10n ** BigInt(p - from);
  return back(up(a, pa) + BigInt(sign) * up(b, pb), p);
};
const times = (a: number, pa: number, b: number, pb: number) =>
  back(whole(a, pa) * whole(b, pb), pa + pb);
/** Whole-number division, half away from zero. */
const divide = (top: bigint, under: bigint): bigint => {
  const minus = top < 0n !== under < 0n;
  const t = top < 0n ? -top : top;
  const u = under < 0n ? -under : under;
  const q = (2n * t + u) / (2n * u);
  return minus ? -q : q;
};
const over = (a: number, pa: number, b: number, pb: number, p: number) => {
  const top = BigInt(whole(a, pa)) * 10n ** BigInt(p + pb);
  const under = BigInt(whole(b, pb)) * 10n ** BigInt(pa);
  return under === 0n ? null : back(divide(top, under), p);
};
const half = (v: number, p: number) =>
  p ? Number(divide(BigInt(whole(v, p)), 10n ** BigInt(p))) || 0 : v;

export const UNIT: Readonly<Record<string, number>> = { min: 60, hours: 3600, days: 86400 };
/** The first and last second a date of four digits can name. */
export const FIRST_SECOND = -62167219200;
export const LAST_SECOND = 253402300799;
const moved = (d: string, seconds: bigint) => {
  const from = Date.parse(`${d.length > 10 ? d.slice(0, 16) : `${d}T00:00`}:00Z`) / 1000;
  if (Number.isNaN(from)) return null;
  const to = Number(BigInt(from) + seconds);
  // Past the last day a clock can name, there is no answer.
  if (to < FIRST_SECOND || to > LAST_SECOND) return null;
  return DateTime.formatIso(DateTime.makeUnsafe(to * 1000)).slice(0, d.length > 10 ? 16 : 10);
};
export const addDate = (d: string, n: number, unit: string) => moved(d, BigInt(n * UNIT[unit]!));
const openAt = (d: string) => ({ day: dayNumber(d) + FROM_1970, minute: minuteOf(d) });
const dayNumber = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 864e5;

/**
 * The currency a record's money is in, following the path the type names. It belongs to the amount,
 * so whoever may read the amount may know it, also when the record it comes from is hidden or undone.
 * With `see`, only as far as somebody can open the records on the way.
 */
export const curAt = (
  s: State,
  r: Rec | undefined,
  path: string,
  see?: (r: Rec) => boolean,
): string | null => {
  let at = r;
  for (const link of path.slice(1).split(".").filter(Boolean)) {
    if (!at) return null;
    at = find(s, at.f[link]);
    if (at && see && !see(at)) return null;
  }
  return at ? at.cur : null;
};
/** Adds amounts up, each in its own currency; blank when one is, or nobody can say its currency. */
export const bagOf = (amounts: Iterable<Bag | null>, places: number): Bag | null => {
  const totals = new Map<string, number | bigint>();
  for (const bag of amounts) {
    if (bag === null) return null;
    for (const code of Object.keys(bag))
      totals.set(code, adding(totals.get(code) ?? 0, whole(bag[code]!, places)));
  }
  const out: Bag = {};
  for (const [code, total] of totals) {
    const v = back(total, places);
    if (v === null) return null;
    out[code] = v;
  }
  return out;
};
/** One amount in the currency its record is in. */
export const inCurrency = (s: State, r: Rec, path: string, v: number): Bag | null => {
  const code = curAt(s, r, path);
  return code === null ? null : { [code]: v };
};
const merge = (a: Bag, pa: number, b: Bag, pb: number, sign: number, p: number): Bag | null => {
  const out: Bag = {};
  for (const code of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const sum = plus(a[code] ?? 0, pa, b[code] ?? 0, pb, sign, p);
    if (sum === null) return null;
    out[code] = sum;
  }
  return out;
};

const sizes = new WeakMap<Node, number>();
/** The steps of a formula. What is inside an aggregate counts again for each record it reads. */
const sizeOf = (n: Node | undefined): number => {
  if (n === undefined) return 0;
  let size = sizes.get(n);
  if (size === undefined) {
    size = 1;
    if (n.op !== "agg") for (const part of inside(n)) size += sizeOf(part);
    sizes.set(n, size);
  }
  return size;
};
const fns = new WeakMap<Node, Fn>();
const NOBODY = {} as Rec;
export const run = (x: Cx, n: Node, r: Rec = NOBODY): Cell => {
  x.s.spend?.(sizeOf(n));
  return fn(n)(x, r);
};
const fn = (n: Node): Fn => {
  let f = fns.get(n);
  if (!f) fns.set(n, (f = build(n)));
  return f;
};
const FACT = {
  added_by: "by",
  added_at: "at",
  changed_at: "changed",
  stage_since: "since",
} as const;

const compare = (o: string, p: Cell, q: Cell): boolean => {
  const [a, b] = [p as number, q as number];
  if (o === "=") return a === b;
  if (o === "!=") return a !== b;
  if (o === "<") return a < b;
  if (o === "<=") return a <= b;
  return o === ">" ? a > b : a >= b;
};
const isBag = (ty: T) => ty.t === "money" && ty.cur === "each";
const isNumber = (ty: T) => ty.t === "money" || ty.t === "num";

function build(n: Node): Fn {
  const product = fusedProduct(n);
  if (product) {
    const { a, b, d, places, shift } = product;
    const left = fn(a),
      right = fn(b),
      divisor = fn(d);
    const up = 10n ** BigInt(Math.max(0, shift));
    const down = 10n ** BigInt(Math.max(0, -shift));
    return (x, r) => {
      const l = left(x, r),
        q = right(x, r),
        u = divisor(x, r);
      if (typeof l !== "number" || typeof q !== "number" || typeof u !== "number" || !u)
        return null;
      return back(
        divide(
          BigInt(whole(l, placesOf(a.ty))) * BigInt(whole(q, placesOf(b.ty))) * up,
          BigInt(whole(u, placesOf(d.ty))) * down,
        ),
        places,
      );
    };
  }
  switch (n.op) {
    case "lit": {
      const v = n.v;
      return () => v;
    }
    case "today":
      return (x) => x.s.today;
    case "now":
      return (x) => momentOf(x.s);
    case "me":
      return (x) => x.me;
    case "company": {
      const name = n.name;
      return (x) => companyDetailValue(x.s.company, x.s.today, homeOf(x.s), name);
    }
    case "stage":
      return (_, r) => r.stage;
    case "currency": {
      const path = n.cur;
      if (path === "home") return (x) => homeOf(x.s);
      return (x, r) => curAt(x.s, r, path);
    }
    case "fact": {
      const key = FACT[n.name];
      return (_, r) => r[key];
    }
    case "field": {
      const f = n.name;
      return (_, r) => r.f[f] ?? null;
    }
    case "value": {
      const { kind, name } = n;
      return (x, r) => {
        // A planted mistake shares this reference but changes the value it names.
        const { i, node } = x.c.kinds[kind]!.values[name]!;
        let m = x.memo.get(r);
        if (!m) x.memo.set(r, (m = []));
        const had = m[i];
        if (had !== undefined) return had;
        const at = x.at ? x.at(r, name) : x;
        if (!at) return (m[i] = null);
        x.s.spend?.(sizeOf(node));
        return (m[i] = at === x ? fn(node)(x, r) : run(at, n, r));
      };
    }
    case "via": {
      const link = n.link;
      const f = fn(n.x);
      return (x, r) => {
        const t = find(x.s, r.f[link]);
        return t && !t.undone && (!x.see || x.see(t)) ? f(x, t) : null;
      };
    }
    case "this": {
      const f = fn(n.x);
      return (x) => (x.outer ? f(x, x.outer) : null);
    }
    case "group": {
      const which = n.which;
      return (x) => (x.group ? x.group[which] : null);
    }
    case "and":
    case "or": {
      const a = fn(n.a);
      const b = fn(n.b);
      const settles = n.op === "or";
      return (x, r) => {
        const p = a(x, r);
        if (p === settles) return settles;
        const q = b(x, r);
        if (q === settles) return settles;
        return p === null || q === null ? null : !settles;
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
      const c = fn(n.c);
      const a = fn(n.a);
      const b = fn(n.b);
      const places = placesOf(n.ty);
      // A side kept at fewer places than the answer has to fit at the answer's.
      const side = (m: Node, f: Fn): Fn => {
        const from = placesOf(m.ty);
        if (isBag(n.ty))
          return (x, r) => {
            const v = f(x, r);
            return v === null ? null : merge((v || {}) as Bag, from, {}, 0, 1, places);
          };
        if (from === places || !isNumber(n.ty)) return f;
        return (x, r) => {
          const v = f(x, r);
          return v === null ? null : plus(v as number, from, 0, 0, 1, places);
        };
      };
      const yes = side(n.a, a);
      const no = side(n.b, b);
      return (x, r) => {
        const p = c(x, r);
        return p === null ? null : p ? yes(x, r) : no(x, r);
      };
    }
    case "round": {
      const a = fn(n.a);
      const p = placesOf(n.a.ty);
      return (x, r) => {
        const v = a(x, r);
        return v === null ? null : half(v as number, p);
      };
    }
    case "blank": {
      const a = fn(n.a);
      return (x, r) => a(x, r) === null;
    }
    case "state_of": {
      const a = fn(n.a);
      return (x, r) => {
        const v = a(x, r);
        return typeof v === "string" ? stateOf(x.s.company?.country, v) : null;
      };
    }
    case "days_in": {
      const a = fn(n.a);
      return (x, r) => {
        const v = a(x, r);
        return typeof v === "string" ? daysIn(v) : null;
      };
    }
    case "days": {
      const a = fn(n.a);
      const b = fn(n.b);
      return (x, r) => {
        const p = a(x, r);
        const q = b(x, r);
        return p === null || q === null ? null : dayNumber(q as string) - dayNumber(p as string);
      };
    }
    case "workdays": {
      const a = fn(n.a);
      const b = fn(n.b);
      return (x, r) => {
        const p = a(x, r);
        const q = b(x, r);
        if (p === null || q === null) return null;
        const [first, last] = [dayNumber(p as string), dayNumber(q as string)];
        return workdaysIn(workWeekOf(x.s.company), first + FROM_1970, last + FROM_1970);
      };
    }
    case "add_workdays": {
      const a = fn(n.a);
      const b = fn(n.b);
      return (x, r) => {
        const d = a(x, r) as string | null;
        const q = b(x, r) as number | null;
        if (d === null || q === null) return null;
        const from = dayNumber(d);
        const to = workdayAfter(workWeekOf(x.s.company), from + FROM_1970, q);
        return to === null ? null : moved(d, BigInt(to - FROM_1970 - from) * 86400n);
      };
    }
    case "workhours": {
      const a = fn(n.a);
      const b = fn(n.b);
      return (x, r) => {
        const p = a(x, r) as string | null;
        const q = b(x, r) as string | null;
        if (p === null || q === null) return null;
        // In hundredths of an hour, half of one going up.
        const minutes = minutesOpen(workWeekOf(x.s.company), openAt(p), openAt(q));
        return Math.floor((10 * minutes + 3) / 6) / 100;
      };
    }
    case "add_workhours": {
      const a = fn(n.a);
      const b = fn(n.b);
      const places = placesOf(n.b.ty);
      return (x, r) => {
        const d = a(x, r) as string | null;
        const q = b(x, r) as number | null;
        if (d === null || q === null) return null;
        const minutes = Math.trunc((whole(q, places) * 60) / scale(places));
        if (minutes === 0) return d;
        const to = momentAfter(workWeekOf(x.s.company), openAt(d), minutes);
        return (
          to && moved("1970-01-01T00:00", BigInt((to.day - FROM_1970) * 1440 + to.minute) * 60n)
        );
      };
    }
    case "in": {
      const a = fn(n.a);
      const of = new Set(n.of);
      const no = n.not;
      return (x, r) => {
        const p = a(x, r);
        return p === null ? null : of.has(p as string) !== no;
      };
    }
    case "has": {
      const a = fn(n.a);
      const b = fn(n.b);
      return (x, r) => {
        const p = a(x, r) as ReadonlyArray<string> | null;
        return p === null ? false : p.includes(b(x, r) as string);
      };
    }
    case "cmp": {
      const a = fn(n.a);
      const b = fn(n.b);
      const { o, day } = n;
      const timed = !day && n.a.ty.t === "date" && n.b.ty.t === "date";
      return (x, r) => {
        const p = a(x, r);
        const q = b(x, r);
        if (p === null || q === null) return null;
        // A day with no time lasts until it is over, so against a moment only the days count.
        return day || (timed && ((p as string).length === 10 || (q as string).length === 10))
          ? compare(o, (p as string).slice(0, 10), (q as string).slice(0, 10))
          : compare(o, p, q);
      };
    }
    case "bin":
      return sums(n);
    case "agg":
      return many(n);
  }
}

function sums(n: Extract<Node, { op: "bin" }>): Fn {
  const a = fn(n.a);
  const b = fn(n.b);
  const both =
    (f: (p: number, q: number) => Cell): Fn =>
    (x, r) => {
      const p = a(x, r);
      const q = b(x, r);
      return p === null || q === null ? null : f(p as number, q as number);
    };
  const sign = n.o === "-" ? -1 : 1;
  const p = placesOf(n.ty);
  const pa = placesOf(n.a.ty);
  const pb = placesOf(n.b.ty);
  if (n.ty.t === "date") {
    const unit = 10n ** BigInt(pb);
    // A part of a second is dropped, as whole-number division in the database does.
    const seconds = BigInt(UNIT[(n.b.ty.t === "num" && n.b.ty.unit) || "days"]!);
    return (x, r) => {
      const d = a(x, r);
      const q = b(x, r);
      return d === null || q === null
        ? null
        : moved(d as string, (BigInt(whole(q as number, pb) * sign) * seconds) / unit);
    };
  }
  if (isBag(n.ty))
    return (x, r) => {
      const l = a(x, r);
      const q = b(x, r);
      return l === null || q === null
        ? null
        : merge((l || {}) as Bag, pa, (q || {}) as Bag, pb, sign, p);
    };
  if (n.o === "*") return both((l, r) => times(l, pa, r, pb));
  if (n.o === "/") return both((l, r) => over(l, pa, r, pb, p));
  return both((l, r) => plus(l, pa, r, pb, sign, p));
}

/** The bucket key of a record for a figure split by `field`; hidden links collapse to null. */
export function groupKey(x: Cx, kind: string, field: string, r: Rec): string | null {
  const node = fieldNode(x.c, kind, field);
  if (!node) return null;
  const v = run(x, node, r);
  // A formula says none with '', as a field does with nothing.
  if (v === null || v === undefined || v === "") return null;
  if (node.ty.t === "link") {
    const t = find(x.s, v);
    if (!t || t.undone || (x.see && !x.see(t))) return null;
  }
  return String(v);
}

/**
 * What a sum's own formulas are read with. The period and the split are the figure's, so only its
 * outermost sums go by them; what is worked out on a record is the same in every month.
 */
const within = (x: Cx, outer: Rec): Cx => {
  if (x.from === undefined && x.split === undefined) return { ...x, outer };
  const { from: _, to: __, split: ___, ...rest } = x;
  return { ...rest, outer };
};
/** The records an aggregate reads, before its `item` is taken. */
export function* counted(x: Cx, n: Extract<Node, { op: "agg" }>, r: Rec): Generator<Rec> {
  const where = n.where && fn(n.where);
  const on = n.on && fn(n.on);
  const spanFrom = n.from ? (fn(n.from)(x, r) as string | null)?.slice(0, 10) : undefined;
  const spanTo = n.to ? (fn(n.to)(x, r) as string | null)?.slice(0, 10) : undefined;
  if (n.from && (!spanFrom || !spanTo)) return;
  const sub = within(x, r);
  const list = x.s.by[n.kind]!;
  const { spend } = x.s;
  const each = spend && 1 + inside(n).reduce((all, part) => all + sizeOf(part), 0);
  for (const c of n.link ? holding(list, n.link, r.id) : list) {
    if (each !== undefined) spend!(each);
    if (c.undone || (x.see && !x.see(c))) continue;
    if (where && where(sub, c) !== true) continue;
    if (on) {
      if (n.from) {
        const d = (on(sub, c) as string | null)?.slice(0, 10);
        if (d === undefined || d < spanFrom! || d > spanTo!) continue;
      } else if (x.from !== undefined) {
        const d = (on(sub, c) as string | null)?.slice(0, 10);
        if (x.from === "" ? d !== undefined : d === undefined || d < x.from || d >= x.to!) continue;
      }
    }
    if (x.split !== undefined && groupKey(sub, n.kind, x.split.field, c) !== x.split.key) continue;
    yield c;
  }
}
function many(n: Extract<Node, { op: "agg" }>): Fn {
  if (n.fn === "count")
    return (x, r) => {
      let t = 0;
      for (const _ of counted(x, n, r)) t++;
      return t;
    };
  const item = n.item!;
  const it = fn(item);
  if (n.fn === "first" || n.fn === "last") {
    const on = fn(n.on!);
    const last = n.fn === "last";
    const bag = isBag(n.ty);
    const path = item.ty.t === "money" ? item.ty.cur : "";
    return (x, r) => {
      const sub = within(x, r);
      let best: Rec | undefined;
      let bestD: string | null = null;
      for (const c of counted(x, n, r)) {
        const d = on(sub, c) as string | null;
        if (d === null) continue;
        if (bestD === null || (last ? d >= bestD : d < bestD)) {
          best = c;
          bestD = d;
        }
      }
      if (!best) return null;
      const v = it(sub, best);
      return v === null || !bag ? v : inCurrency(x.s, best, path, v as number);
    };
  }
  if (n.fn !== "sum") {
    const first = n.fn === "earliest";
    return (x, r) => {
      const sub = within(x, r);
      let best: string | number | null = null;
      for (const c of counted(x, n, r)) {
        const v = it(sub, c) as string | number | null;
        if (v !== null && (best === null || (first ? v < best : v > best))) best = v;
      }
      return best;
    };
  }
  const p = placesOf(item.ty);
  if (n.by && n.each) {
    const byFn = fn(n.by);
    const alsoBy = n.alsoBy && fn(n.alsoBy);
    const eachFn = fn(n.each);
    const pEach = placesOf(n.ty);
    return (x, r) => {
      const sub = within(x, r);
      const groups = new Map<Cell, Map<Cell, number | bigint | null>>();
      for (const c of counted(x, n, r)) {
        const g = byFn(sub, c);
        const h = alsoBy ? alsoBy(sub, c) : null;
        let part = groups.get(g);
        if (!part) groups.set(g, (part = new Map()));
        const v = it(sub, c);
        const had = part.get(h);
        part.set(h, v === null || had === null ? null : adding(had ?? 0, whole(v as number, p)));
      }
      let total: number | bigint = 0;
      for (const [by, part] of groups)
        for (const [alsoBy, sumWhole] of part) {
          const item = sumWhole === null ? null : back(sumWhole, p);
          const ev = eachFn({ ...sub, group: { item, by, alsoBy } }, r);
          if (ev === null) return null;
          total = adding(total, whole(ev as number, pEach));
        }
      return back(total, pEach);
    };
  }
  if (!isBag(n.ty))
    return (x, r) => {
      const sub = within(x, r);
      let t: number | bigint = 0;
      for (const c of counted(x, n, r)) {
        const v = it(sub, c);
        if (v === null) return null;
        t = adding(t, whole(v as number, p));
      }
      return back(t, p);
    };
  const path = item.ty.t === "money" ? item.ty.cur : "";
  return (x, r) => {
    const sub = within(x, r);
    const amounts = function* () {
      for (const c of counted(x, n, r)) {
        const v = it(sub, c);
        yield v === null || path === "each"
          ? (v as Bag | null)
          : inCurrency(x.s, c, path, v as number);
      }
    };
    return bagOf(amounts(), p);
  };
}
