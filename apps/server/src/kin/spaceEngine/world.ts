// world.ts: builds small worlds from any definition: which records, values, people, days and edges to try.
import { reads, walk, type C, type CKind, type Field, type Node } from "./lang.ts";
import {
  addDate,
  allReads,
  cx,
  draft,
  find,
  isDone,
  month,
  nextMonth,
  put,
  run,
  type Cmd,
  type Who,
  type Rec,
  type State,
} from "./engine.ts";
export const TODAY = "2026-12-22",
  OWNER: Who = { id: "owner", owner: true, roles: [] };
export type Slice = {
  name: string;
  kinds: string[];
  limit: Record<string, number>;
  live: Record<string, Set<string>>;
  ticks: boolean;
  people: string[];
  room: number;
  /** Holds several of everything at once; the worlds after it, with the same kinds, hold several of one. */
  whole?: boolean;
  /** The version coming next, which these records will have to live under: what it asks about them varies too. */
  next?: C | undefined;
  /** Answers worth telling apart, by `kind.field`. Without it every answer is tried. */
  answers?: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Told of everything a limit here left out. What is left out can hide a mistake, so the check is then unfinished. */
  leftOut?: ((what: string) => void) | undefined;
};
type Atom = { node: Extract<Node, { op: "cmp" }>; numeric: boolean };
const atomCache = new WeakMap<C, Record<string, Atom[]>>();
/** Every comparison in the definition, filed under the kind of record it is asked about. These are the edges worth standing on. */
export function atomsOf(c: C): Record<string, Atom[]> {
  let out = atomCache.get(c);
  if (out) return out;
  out = Object.fromEntries(Object.keys(c.kinds).map((k) => [k, []]));
  const seen = new Set<string>();
  const go = (n: Node, kind: string): void => {
    if (n.op === "cmp" && kind) {
      const key = kind + JSON.stringify(n);
      if (!seen.has(key)) {
        seen.add(key);
        const t = n.a.ty.t === "num" ? n.b.ty.t : n.a.ty.t;
        out![kind]!.push({ node: n, numeric: t === "num" || t === "money" });
      }
    }
    if (n.op === "agg") {
      for (const x of [n.from, n.to]) if (x) go(x, kind);
      for (const x of [n.item, n.on, n.where, n.by]) if (x) go(x, n.kind);
      if (n.each) go(n.each, "");
      return;
    }
    if (n.op === "via") return go(n.x, n.to);
    if (n.op === "this") return go(n.x, n.kind);
    for (const k of ["a", "b", "c"] as const) {
      const m = (n as any)[k];
      if (m && typeof m === "object") go(m, kind);
    }
  };
  for (const k of Object.values(c.kinds)) {
    for (const v of Object.values(k.values)) go(v.node, k.name);
    for (const r of k.rules) go(r.node, k.name);
    if (k.done) go(k.done, k.name);
    for (const r of Object.values(k.only).flat()) go(r.node, k.name);
    for (const w of k.waits) if (w.while) go(w.while, k.name);
    if (k.unique?.where) go(k.unique.where, k.name);
  }
  for (const f of Object.values(c.figures)) go(f.node, "");
  atomCache.set(c, out);
  return out;
}
/** What decides whether something may happen or is finished. Values that are only shown are left out. */
const governing = (k: CKind): Node[] => [
  ...k.rules.map((r) => r.node),
  ...(k.done ? [k.done] : []),
  ...Object.values(k.only).flatMap((rs) => rs.map((r) => r.node)),
  ...k.waits.flatMap((w) => [w.who, ...(w.while ? [w.while] : [])]),
  ...(k.unique?.where ? [k.unique.where] : []),
  ...(k.unique?.takesOver?.map((t) => t.node) ?? []),
  ...(k.same?.where ? [k.same.where] : []),
  ...(k.apart ? [k.apart.from, k.apart.to] : []),
  ...Object.values(k.fields).flatMap((f) => (f.start ? [f.start] : [])),
  ...Object.values(k.makes).flatMap((m) => m.with.map((w) => w.node)),
  ...(k.repeat?.when ? [k.repeat.when] : []),
];
const formulasOf = (k: CKind): Node[] => [
  ...Object.values(k.values).map((v) => v.node),
  ...governing(k),
];
/** The records a kind can't be judged without: what its rules read, and what it must link to. */
export function closure(c: C, from: string[]): string[] {
  const out = new Set(from);
  for (const k of out) {
    const ck = c.kinds[k];
    for (const f of Object.values(ck!.fields))
      if (f.ty.t === "link" && (f.d.need || f.d.part)) out.add(f.ty.to);
    for (const mk of Object.values(ck!.makes)) {
      out.add(mk.kind);
      if (mk.parts) {
        out.add(mk.parts.from);
        out.add(mk.parts.to);
      }
    }
    for (const n of governing(ck!)) for (const r of allReads(c, n, k)) if (r.kind) out.add(r.kind);
  }
  return Object.keys(c.kinds).filter((k) => out.has(k));
}
const MOST_COUNTED = 5;
export function slice(
  c: C,
  name: string,
  kinds: string[],
  extra: { node: Node; kind: string }[] = [],
  people?: string[],
  room = 0,
): Slice {
  const live: Slice["live"] = Object.fromEntries(kinds.map((k) => [k, new Set<string>()])),
    limit: Slice["limit"] = {};
  let ticks = false;
  const touch = (n: Node, k: string) => {
    for (const r of k ? allReads(c, n, k) : reads(c, n, k)) {
      if (r.name === "today") ticks = true;
      live[r.kind]?.add(r.name);
    }
  };
  for (const k of kinds) {
    const ck = c.kinds[k];
    for (const n of formulasOf(ck!)) touch(n, k);
    for (const mk of Object.values(ck!.makes)) {
      if (mk.link) live[mk.kind]?.add(mk.link);
      if (mk.parts) {
        live[mk.parts.from]?.add(mk.parts.fromField);
        for (const { node } of mk.parts.with) touch(node, mk.parts.from);
      }
    }
    // Two of a kind that another kind's rules add up; more of what is posted, so there can be a first, an opposite and a last.
    limit[k] = ck!.d.posted
      ? 3
      : !ck!.part &&
          kinds.some((o) =>
            c.kinds[o]!.rules.some((r) =>
              r.reads.some((x) => x.kind === k && x.steps.some((s) => "down" in s)),
            ),
          )
        ? 2
        : 1;
  }
  // A rule that compares two links needs two records to tell apart.
  for (const k of kinds)
    for (const n of formulasOf(c.kinds[k]!))
      walk(n, (m) => {
        if (m.op === "cmp" && m.a.ty.t === "link" && limit[m.a.ty.to])
          limit[m.a.ty.to] = Math.max(2, limit[m.a.ty.to]!);
      });
  // What no two may share has to vary, or a second record always clashes with the first.
  for (const k of kinds)
    for (const f of [...(c.kinds[k]!.unique?.fields ?? []), ...(c.kinds[k]!.apart?.by ?? [])])
      if (c.kinds[k]!.fields[f]!.ty.t !== "text") live[k]!.add(f);
  for (const f of Object.values(c.figures)) touch(f.node, "");
  for (const x of extra) touch(x.node, x.kind);
  const counts = countsTo(c);
  const meets = meeting(c);
  for (const k of kinds) {
    if (meets.has(k)) limit[k] = Math.max(2, limit[k]!);
    // One more than the number a rule names, or the rule is never met. Past a few, an example has to show it.
    if (counts[k]) limit[k] = Math.max(limit[k]!, Math.min(counts[k], MOST_COUNTED));
    limit[k]! += room;
  }
  const who = people ?? (tellsPeopleApart(c, kinds) ? ["ana", "ben"] : ["ana"]);
  return { name, kinds, limit, live, ticks, people: who, room };
}
/** Several of one kind at a time, one of every other: what a world can hold and still be gone through. */
export const severals = ({ kinds, limit, room }: Slice): Slice["limit"][] => {
  const more = kinds.filter((k) => limit[k]! > 1 + room);
  if (more.length < 2) return [limit];
  return more.map((k) => Object.fromEntries(kinds.map((o) => [o, o === k ? limit[o]! : 1 + room])));
};
/** The same world, with everything varied that the version coming next asks about these records. */
export function readyFor(next: C, sl: Slice): Slice {
  const all = slice(next, "next", Object.keys(next.kinds));
  const live = Object.fromEntries(
    sl.kinds.map((k) => [k, new Set([...sl.live[k]!, ...(all.live[k] ?? [])])]),
  );
  return {
    ...sl,
    next,
    live,
    ticks: sl.ticks || all.ticks,
    people: all.people.length > sl.people.length ? all.people : sl.people,
  };
}
/** Judge each kind in the smallest world that holds what it reads. A world inside another is dropped. */
export function slices(c: C, room = 0): Slice[] {
  const kindsIn = (n: Node, k: string) =>
    allReads(c, n, k).flatMap((r) => (r.kind ? [r.kind] : []));
  const shown = [
    ...Object.values(c.kinds).flatMap((k) =>
      Object.values(k.values).map((v) => [k.name, ...kindsIn(v.node, k.name)]),
    ),
    ...Object.values(c.figures).map((f) => kindsIn(f.node, "")),
  ].map((ks) => closure(c, ks));
  const sets = Object.values(c.kinds)
    .filter(
      (k) =>
        k.done ||
        k.d.posted ||
        k.rules.length ||
        k.unique ||
        k.apart ||
        k.stages.length ||
        Object.values(c.figures).some((f) =>
          allReads(c, f.node, "").some((r) => r.kind === k.name),
        ),
    )
    .map((k) => closure(c, [k.name]))
    .concat(shown);
  return sets
    .filter(
      (s, i) =>
        !sets.some(
          (t, j) => j !== i && s.every((k) => t.includes(k)) && (t.length > s.length || j < i),
        ),
    )
    .flatMap((ks) => {
      // Several of one kind at a time, one of every other. Mistakes that need several of two kinds at once are not looked for here.
      const all = slice(c, ks.join("+"), ks, [], undefined, room);
      // A page can only lie about a list that has more than one row.
      for (const l of c.lists) if (l.total && all.limit[l.kind] === 1 + room) all.limit[l.kind]!++;
      const ways = severals(all);
      // Everything at once first. Only when that is too much is it split.
      const whole =
        ways.length > 1 ? [{ ...all, name: `${all.name} (several of all)`, whole: true }] : [];
      const split = ways.map((limit) => {
        const many = ks.find((k) => ways.length > 1 && limit[k]! > 1 + room);
        return { ...all, limit, ...(many ? { name: `${all.name} (several ${many})` } : {}) };
      });
      return [...whole, ...split];
    });
}

const inValues = (c: C, n: Node, on: (m: Node) => void) =>
  walk(n, (m) => {
    on(m);
    if (m.op === "value") inValues(c, c.kinds[m.kind]!.values[m.name]!.node, on);
  });
const isPerson = (n: Node) => n.ty.t === "person" || n.ty.t === "people";
/** Whether what may happen to these depends on who is who, and not only on whether somebody is named. */
export function tellsPeopleApart(c: C, kinds: string[]): boolean {
  let does = false;
  for (const kind of kinds) {
    const k = c.kinds[kind]!;
    for (const n of governing(k))
      inValues(c, n, (m) => {
        if ((m.op === "cmp" || m.op === "has") && (isPerson(m.a) || isPerson(m.b))) does = true;
      });
    // "Is it the same one?" is always answered truthfully here, so what it compares decides nothing.
    const named = [...(k.unique?.fields ?? []), ...(k.apart?.by ?? [])];
    if (named.some((f) => ["person", "people"].includes(k.fields[f]!.ty.t))) does = true;
  }
  return does;
}
/** How many of each kind have to stand together before every number a formula counts to is passed. */
export function countsTo(c: C): Record<string, number> {
  const out: Record<string, number> = {};
  const counted = (n: Node): string[] => {
    const found: string[] = [];
    inValues(c, n, (m) => {
      if (m.op === "agg" && m.fn === "count") found.push(m.kind);
    });
    return found;
  };
  const numbers = (n: Node): number[] => {
    const found: number[] = [];
    inValues(c, n, (m) => {
      if (m.op === "lit" && typeof m.v === "number") found.push(m.v);
    });
    return found;
  };
  for (const { node } of Object.values(atomsOf(c)).flat())
    for (const [side, other] of [
      [node.a, node.b],
      [node.b, node.a],
    ] as const)
      for (const kind of counted(side))
        for (const n of numbers(other))
          out[kind] = Math.max(out[kind] ?? 0, Math.floor(Math.abs(n)) + 1);
  return out;
}
/** Kinds of which one record can matter to another: a formula goes over several, or no two may be alike. */
export function meeting(c: C): Set<string> {
  const out = new Set<string>();
  for (const k of Object.values(c.kinds)) {
    if (k.unique || k.apart) out.add(k.name);
    for (const n of formulasOf(k))
      for (const read of allReads(c, n, k.name))
        for (const step of read.steps)
          if (!("up" in step)) out.add("down" in step ? step.down : step.all);
  }
  return out;
}
/** A record's kind with every kind whose rules can be broken by what happens to it, and theirs in turn. */
export function reachOf(c: C, kind: string): string[] {
  const out = new Set([kind]);
  for (let had = 0; had !== out.size;) {
    had = out.size;
    for (const k of closure(c, [...out])) out.add(k);
    for (const k of Object.values(c.kinds)) {
      if (out.has(k.name) || k.d.posted) continue;
      const rules = [
        ...k.rules.flatMap((r) => r.reads),
        ...(k.unique?.reads ?? []),
        ...(k.apart?.reads ?? []),
      ];
      if (rules.some((r) => r.steps.length && r.kind !== k.name && out.has(r.kind)))
        out.add(k.name);
    }
  }
  return Object.keys(c.kinds).filter((k) => out.has(k));
}
/** Kinds that none of these worlds holds together with everything whose rules can stop them. */
export const beyond = (c: C, sls: ReadonlyArray<Slice>): string[] =>
  Object.values(c.kinds)
    .filter((k) => k.done && sls.some((sl) => sl.kinds.includes(k.name)))
    .map((k) => k.name)
    .filter((name) => {
      const all = reachOf(c, name);
      return !sls.some((sl) => all.every((o) => sl.kinds.includes(o)));
    });
/**
 * Kinds of which two at once can be more than one with a larger amount. When every rule asks one same sum or
 * count of a kind, one record can stand for all of them. Two different questions need a record each.
 */
export function tellsApart(c: C): Set<string> {
  const asked = new Map<string, Set<string>>();
  const out = new Set<string>();
  for (const k of Object.values(c.kinds)) {
    if (k.unique || k.apart) out.add(k.name);
    for (const n of governing(k))
      inValues(c, n, (m) => {
        if (m.op === "agg") {
          const had = asked.get(m.kind) ?? new Set<string>();
          asked.set(m.kind, had.add(JSON.stringify([m.link, m.from, m.to, m.where, m.by, m.each])));
          let usesThis = false;
          walk(m, (x) => {
            if (x.op === "this") usesThis = true;
          });
          if (
            m.fn === "earliest" ||
            m.fn === "latest" ||
            m.fn === "first" ||
            m.fn === "last" ||
            m.from ||
            m.by ||
            usesThis
          )
            out.add(m.kind);
        }
        if (m.op === "cmp" && m.a.ty.t === "link") out.add(m.a.ty.to);
      });
  }
  for (const [kind, questions] of asked) if (questions.size > 1) out.add(kind);
  for (const [kind, most] of Object.entries(countsTo(c))) if (most > 1) out.add(kind);
  return out;
}
/** What these worlds, taken together, are too small for. */
export function shortOf(c: C, sls: ReadonlyArray<Slice>): string[] {
  const out = new Set<string>();
  const words = (ks: Iterable<string>) => [...ks].join(", ").replaceAll("_", " ");
  const counts = countsTo(c);
  for (const [kind, need] of Object.entries(counts)) {
    const most = Math.max(0, ...sls.map((sl) => sl.limit[kind] ?? 0));
    if (most && most < need)
      out.add(
        `a rule or value counts ${words([kind])} up to ${need - 1}, and no more than ${most} were tried together`,
      );
  }
  const alone = [...meeting(c)].filter(
    (kind) =>
      sls.some((sl) => sl.kinds.includes(kind)) && !sls.some((sl) => (sl.limit[kind] ?? 0) > 1),
  );
  if (alone.length) out.add(`two of ${words(alone)} were never tried together`);
  for (const sl of sls)
    if (sl.people.length < 2 && tellsPeopleApart(c, sl.kinds))
      out.add(`who is who matters for ${words(sl.kinds)}, and only one person was tried`);
  // Several of two kinds at once are never in one world.
  const bySet = Map.groupBy(sls, (sl) => sl.kinds.join());
  const apart = tellsApart(c);
  for (const same of bySet.values()) {
    const several = same[0]!.kinds.filter(
      (k) => apart.has(k) && same.some((sl) => sl.limit[k]! > 1),
    );
    if (several.length > 1 && !same.some((sl) => several.every((k) => sl.limit[k]! > 1)))
      out.add(`several of ${words(several)} were never tried at the same time`);
  }
  return [...out];
}

const EDGE = nextMonth(month(TODAY)) + "-01"; // the first day of a period: the day that is counted twice or never
const plainText = (f: Field, kind: string, n: number): string => {
  if (f.d.as === "email") return `${kind}.${n}@example.com`;
  if (f.d.as === "phone") return `55500${String(n).padStart(3, "0")}`;
  if (f.d.as === "web") return `https://example.com/${kind}/${n}`;
  return `${kind} ${f.name} ${n}`;
};
export const plainValue = (
  f: Field,
  kind: string,
  n: number,
  people: string[],
  today: string,
): any => {
  switch (f.ty.t) {
    case "num":
      return 1;
    case "money":
      return 10000;
    case "choice":
      return f.ty.of[0];
    case "date":
      return f.ty.time ? today + "T10:00" : today;
    case "text":
      return plainText(f, kind, n);
    case "texts":
      return [plainText(f, kind, n)];
    case "file":
      return "file";
    case "files":
      return ["file"];
    case "links":
      return [];
    case "person":
      return people[0];
    case "people":
      return [people[0]];
    default:
      return null;
  }
};
const isNum = (f: Field) => f.ty.t === "num" || f.ty.t === "money";
/** Every comparison there is to stand on, each with what works it out: of this version, and of the one coming next. */
const askedOf = (c: C, s: State, sl: Slice): [ReturnType<typeof cx>, Record<string, Atom[]>][] => [
  [cx(c, s, "owner"), atomsOf(c)],
  ...(sl.next
    ? [
        [
          cx(
            sl.next,
            {
              ...s,
              by: {
                ...Object.fromEntries(Object.keys(sl.next.kinds).map((k) => [k, []])),
                ...s.by,
              },
            },
            "owner",
          ),
          atomsOf(sl.next),
        ] as [ReturnType<typeof cx>, Record<string, Atom[]>],
      ]
    : []),
];
/** Tries two amounts, sees how far each comparison is from tipping, and returns the amounts that sit on the edge and just past it. */
function edges(c: C, s: State, sl: Slice, make: (x: number) => Cmd, f: Field): number[] {
  const [x1, x2] = f.ty.t === "money" ? [10000, 20000] : [10, 20],
    gaps = (x: number) => {
      const d = draft(c, s, OWNER, make(x));
      if (!("now" in d)) return;
      const next = put(d.s1, d.now, !d.was),
        out: (number | null)[] = [];
      for (const [v, atoms] of askedOf(c, next, sl))
        for (const k of sl.kinds)
          for (const r of next.by[k]!)
            if (!r.undone)
              for (const { node, numeric } of atoms[k] ?? [])
                if (numeric) {
                  const p = run(v, node.a, r),
                    q = run(v, node.b, r);
                  out.push(p === null || q === null ? null : Number(p) - Number(q));
                }
      return out;
    };
  const a = gaps(x1),
    b = gaps(x2);
  if (!a || !b) return [];
  const got = new Set<number>();
  a.forEach((d, i) => {
    const e = b[i];
    if (d === null || e === null || d === e) return;
    const at = x1 - (d * (x2 - x1)) / (e! - d);
    if (!Number.isFinite(at) || at <= 0 || at > 1e12) return;
    const w =
      f.ty.t === "money"
        ? Math.round(at)
        : Number(at.toFixed((f.ty as { places?: number }).places ?? 0));
    got.add(w);
    got.add(w + 1);
  });
  const near = [...got].sort((p, q) => p - q);
  // What fits may also come in parts.
  const part = near.length && f.ty.t === "money" ? Math.floor(near[0]! / 2) : 0;
  return part > 0 ? [part, ...near] : near;
}
const MOST_COMBINATIONS = 512;
const isTooMany = (xs: unknown[][]) => xs.reduce((n, x) => n * x.length, 1) > MOST_COMBINATIONS;
/** Every combination, or past a limit the first one with each single part, or each pair, swapped. */
const product = <X>(xs: X[][], pairs: boolean): X[][] => {
  if (!isTooMany(xs))
    return xs.reduce<X[][]>((a, x) => a.flatMap((p) => x.map((y) => [...p, y])), [[]]);
  const first = xs.map((x) => x[0]!);
  const swap = (from: X[], after: number): { combo: X[]; at: number }[] =>
    xs.flatMap((x, at) =>
      at > after
        ? x.slice(1).map((y) => ({ combo: from.map((v, i) => (i === at ? y : v)), at }))
        : [],
    );
  const singles = swap(first, -1);
  const doubles = pairs ? singles.flatMap((one) => swap(one.combo, one.at)) : [];
  return [first, ...[...singles, ...doubles].map((one) => one.combo)];
};
const isBlank = (v: unknown) => v == null || (Array.isArray(v) && !v.length);
/** What a record has to be given before anything else about it can change: a live one lacks a field a new version needs. */
export const blanks = (k: CKind, r: Rec): Field[] => {
  const ways = Object.values(k.d.moves ?? {}).filter((m) => m.from.includes(r.stage));
  const isNeeded = (f: Field) =>
    f.d.need ||
    !!f.d.need_at?.includes(r.stage) ||
    ways.some(
      (m) =>
        m.to !== "previous" &&
        f.d.need_at?.includes(m.to) &&
        !m.asks?.includes(f.name) &&
        !m.clears?.includes(f.name),
    );
  return Object.values(k.fields).filter(
    (f) => isBlank(r.f[f.name]) && f.d.type !== "serial" && !f.d.auto && isNeeded(f),
  );
};
const togetherOf = new WeakMap<CKind, string[][]>();
/** Fields of a record that one formula reads together: changing one alone may be refused where changing both is not. */
const readTogether = (c: C, k: CKind): string[][] => {
  const had = togetherOf.get(k);
  if (had) return had;
  const groups = new Map<string, string[]>();
  const add = (names: Iterable<string>) => {
    const group = [...new Set(names)].filter((name) => {
      const f = k.fields[name];
      return f && !f.d.part && f.d.type !== "serial";
    });
    if (group.length > 1) groups.set(group.toSorted().join(), group);
  };
  for (const n of governing(k))
    add(allReads(c, n, k.name).flatMap((r) => (r.steps.length ? [] : [r.name])));
  if (k.unique) add(k.unique.fields);
  if (k.apart) add(k.apart.reads.flatMap((r) => (r.steps.length ? [] : [r.name])));
  const all = [...groups.values()];
  const out = all.filter(
    (g) => !all.some((o) => o !== g && o.length > g.length && g.every((f) => o.includes(f))),
  );
  togetherOf.set(k, out);
  return out;
};
/** Every command worth trying next in this state. */
export function commands(c: C, s: State, sl: Slice, more = 0): Cmd[] {
  const out: Cmd[] = [];
  for (const kind of sl.kinds) {
    const k = c.kinds[kind],
      live = sl.live[kind],
      recs = s.by[kind],
      n = (s.n[kind] ?? 0) + 1,
      on = (f: Field) => live!.has(f.name);
    const choices = (f: Field, alsoBlank: boolean): any[] => {
      const v: any[] =
        f.ty.t === "choice"
          ? [...(sl.answers?.get(`${kind}.${f.name}`) ?? f.ty.of)]
          : f.ty.t === "person"
            ? [...sl.people]
            : f.ty.t === "people"
              ? sl.people.map((p) => [p])
              : [plainValue(f, kind, n, sl.people, s.today)];
      return alsoBlank && !f.d.need ? [...v, null] : v;
    };
    // A rule about this very amount is only met when there is none of it.
    const ruled = (f: Field) =>
      k!.rules.some((r) =>
        r.reads.some((x) => x.kind === kind && x.name === f.name && !x.steps.length),
      );
    const three = (f: Field): any[] =>
      isNum(f) && f.d.need && on(f) && !k!.d.posted
        ? [
            plainValue(f, kind, n, sl.people, s.today),
            3 * plainValue(f, kind, n, sl.people, s.today),
          ]
        : choices(f, true);
    if (
      recs!.filter((r) => !r.undone).length < sl.limit[kind]! + more &&
      recs!.length < sl.limit[kind]! + more + 1
    ) {
      const fs = Object.values(k!.fields).filter((f) => f.d.type !== "serial"),
        links = fs.filter((f) => f.ty.t === "link" && (f.d.need || on(f)));
      const dims: [string, any[]][] = [];
      for (const f of links) {
        const to = (f.ty as { to: string }).to;
        dims.push([
          f.name,
          [
            ...(s.by[to] ?? []).filter((r) => !r.undone).map((r) => r.id),
            ...(f.d.need ? [] : [null]),
          ],
        ]);
      }
      for (const f of fs)
        if (f.ty.t !== "link") {
          if (on(f) && !(f.start && !["choice", "person"].includes(f.ty.t)))
            dims.push([f.name, three(f)]);
          else if (f.d.need && !f.start)
            dims.push([f.name, [plainValue(f, kind, n, sl.people, s.today)]]);
        }
      if (isTooMany(dims.map(([, v]) => v)))
        sl.leftOut?.(
          `a new one of the ${kind.replaceAll("_", " ")} can be filled in in more than ${MOST_COMBINATIONS} ways, and only ${k!.d.posted ? "every two" : "single"} answers were tried together`,
        );
      for (const combo of product(
        dims.map(([, v]) => v),
        !!k!.d.posted,
      )) {
        const base = Object.fromEntries(dims.map(([f], i) => [f, combo[i]])),
          add = (w: object): Cmd => ({ do: "add", kind, with: { ...base, ...w } });
        out.push(add({}));
        for (const f of fs)
          if (on(f) && base[f.name] !== null) {
            if (isNum(f))
              for (const x of [
                ...edges(c, s, sl, (v) => add({ [f.name]: v }), f),
                ...(ruled(f) ? [0] : []),
              ])
                out.push(add({ [f.name]: x }));
            else if (f.ty.t === "date")
              for (const day of s.today === TODAY ? [EDGE] : [EDGE, TODAY])
                out.push(add({ [f.name]: f.ty.time ? day + "T10:00" : day }));
          }
      }
      if (k!.cur === "@" && recs!.length === 0) {
        const w = Object.fromEntries(dims.map(([f, v]) => [f, v[0]]));
        if (dims.every(([, v]) => v.length))
          out.push({ do: "add", kind, with: { ...w, currency: "JPY" } });
      }
    }
    for (const r of recs!) {
      if (r.undone) continue;
      if (k!.d.posted) {
        out.push({ do: "reverse", id: r.id });
        continue;
      }
      const empty = blanks(k!, r);
      if (empty.length) {
        const fill = Object.fromEntries(
          empty.map((f) => [
            f.name,
            f.ty.t === "link"
              ? (s.by[f.ty.to]?.find((o) => !o.undone)?.id ?? null)
              : plainValue(f, kind, n, sl.people, s.today),
          ]),
        );
        const give = (more: object): Cmd => ({ do: "edit", id: r.id, with: { ...fill, ...more } });
        out.push(give({}));
        for (const f of empty.filter(on))
          for (const v of f.ty.t === "link"
            ? (s.by[f.ty.to] ?? []).filter((o) => !o.undone).map((o) => o.id)
            : isNum(f)
              ? edges(c, s, sl, (x) => give({ [f.name]: x }), f)
              : f.ty.t === "date"
                ? [f.ty.time ? EDGE + "T10:00" : EDGE]
                : choices(f, false))
            if (v !== fill[f.name]) out.push(give({ [f.name]: v }));
      }
      for (const f of Object.values(k!.fields))
        if (on(f) && f.ty.t !== "link" && f.d.type !== "serial") {
          const set = (v: any): Cmd => ({ do: "edit", id: r.id, with: { [f.name]: v } }),
            vs = isNum(f)
              ? [
                  ...edges(c, s, sl, set, f),
                  plainValue(f, kind, n, sl.people, s.today),
                  ...(f.d.need ? [] : [null]),
                ]
              : f.ty.t === "date"
                ? [...new Set([s.today, TODAY, EDGE])]
                    .map((d) => ((f.ty as { time: boolean }).time ? d + "T10:00" : d))
                    .concat(f.d.need ? [] : [null as any])
                : choices(f, true);
          for (const v of vs)
            if (JSON.stringify(v) !== JSON.stringify(r.f[f.name] ?? null)) out.push(set(v));
        }
      for (const f of Object.values(k!.fields))
        if (f.ty.t === "link" && on(f) && !f.d.part)
          for (const v of [
            ...(s.by[f.ty.to] ?? []).filter((o) => !o.undone).map((o) => o.id),
            ...(f.d.need ? [] : [null]),
          ])
            if (v !== (r.f[f.name] ?? null))
              out.push({ do: "edit", id: r.id, with: { [f.name]: v } });
      for (const group of readTogether(c, k!)) {
        const fields = group.map((name) => k!.fields[name]!).filter(on);
        if (fields.length < 2) continue;
        const values = fields.map((f): any[] => {
          const now = r.f[f.name] ?? null;
          const others =
            f.ty.t === "link"
              ? [
                  ...(s.by[f.ty.to] ?? []).filter((o) => !o.undone).map((o) => o.id),
                  ...(f.d.need ? [] : [null]),
                ]
              : f.ty.t === "date"
                ? [f.ty.time ? s.today + "T10:00" : s.today, ...(f.d.need ? [] : [null])]
                : choices(f, true);
          return [now, ...others.filter((v) => JSON.stringify(v) !== JSON.stringify(now))];
        });
        if (isTooMany(values))
          sl.leftOut?.(
            `${group.join(", ").replaceAll("_", " ")} on ${kind.replaceAll("_", " ")} can change together in more than ${MOST_COMBINATIONS} ways, and only every two were changed at once`,
          );
        for (const combo of product(values, true)) {
          const changed = fields.flatMap((f, i) =>
            JSON.stringify(combo[i]) === JSON.stringify(r.f[f.name] ?? null)
              ? []
              : [[f.name, combo[i]] as const],
          );
          // One field alone is offered above, with every edge.
          if (changed.length > 1)
            out.push({ do: "edit", id: r.id, with: Object.fromEntries(changed) });
        }
      }
      for (const [m, d] of Object.entries(k!.d.moves ?? {}))
        if (d.from.includes(r.stage)) {
          const asks = (d.asks ?? []).map((a) => k!.fields[a]!).filter((f) => f.ty.t !== "link"),
            w = Object.fromEntries(
              asks.map((f) => [
                f.name,
                on(f) || r.f[f.name] == null
                  ? plainValue(f, kind, n, sl.people, s.today)
                  : r.f[f.name],
              ]),
            );
          out.push({ do: "move", id: r.id, by: m, with: w });
          if (d.asks?.length) out.push({ do: "move", id: r.id, by: m });
          const picked = asks.filter((f) => on(f) && !isNum(f) && f.ty.t !== "date");
          if (picked.length > 1) {
            const values = picked.map((f) => choices(f, false));
            if (isTooMany(values))
              sl.leftOut?.(
                `"${m}" can be answered in more than ${MOST_COMBINATIONS} ways, and only every two answers were tried together`,
              );
            for (const combo of product(values, true))
              out.push({
                do: "move",
                id: r.id,
                by: m,
                with: { ...w, ...Object.fromEntries(picked.map((f, i) => [f.name, combo[i]])) },
              });
          }
          for (const f of asks)
            if (on(f))
              for (const v of f.ty.t === "date"
                ? [EDGE, addDate(s.today, -1, "days")!].map((day) =>
                    f.ty.t === "date" && f.ty.time ? day + "T10:00" : day,
                  )
                : isNum(f)
                  ? edges(
                      c,
                      s,
                      sl,
                      (x) => ({ do: "move", id: r.id, by: m, with: { ...w, [f.name]: x } }),
                      f,
                    )
                  : choices(f, false).slice(1))
                out.push({ do: "move", id: r.id, by: m, with: { ...w, [f.name]: v } });
        }
    }
  }
  return out;
}
/** Days pass: on to the day after the next date anybody wrote down. */
export function laterDay(c: C, s: State, sl: Slice): string | undefined {
  let next: string | undefined;
  for (const k of sl.kinds)
    for (const r of s.by[k]!)
      for (const f of sl.live[k]!) {
        if (c.kinds[k]!.fields[f]?.ty.t !== "date" || !r.f[f]) continue;
        const day = String(r.f[f]).slice(0, 10);
        if (day >= s.today && (!next || day < next)) next = day;
      }
  return next ? (addDate(next, 1, "days") ?? undefined) : undefined;
}
const MOST_DAYS = 4;
/** How often the day has to move on for every date a world asks about to pass, one after another. */
export const daysToPass = (c: C, sl: Slice): number => {
  let dates = 0;
  for (const k of sl.kinds)
    for (const f of sl.live[k]!) if (c.kinds[k]!.fields[f]?.ty.t === "date") dates++;
  if (dates > MOST_DAYS)
    sl.leftOut?.(
      `${sl.kinds.join(", ").replaceAll("_", " ")} have ${dates} dates that matter, and the day moved on only ${MOST_DAYS} times`,
    );
  return Math.min(MOST_DAYS, Math.max(1, dates));
};
/** How long the definition waits for: "quiet for 14 days" only shows on the fourteenth and fifteenth. */
const spansOf = new WeakMap<C, number[]>();
export function spans(c: C): number[] {
  const had = spansOf.get(c);
  if (had) return had;
  const out = new Set<number>();
  for (const { node } of Object.values(atomsOf(c)).flat()) {
    let waits = false;
    const numbers: number[] = [];
    walk(node, (n) => {
      if (n.op === "days" || n.op === "today" || n.op === "now") waits = true;
      if (n.op === "lit" && typeof n.v === "number") numbers.push(n.v);
    });
    if (waits)
      for (const n of numbers)
        if (n > 0 && n <= 1000) for (const day of [n, n + 1]) out.add(Math.ceil(day));
  }
  const all = [...out].sort((a, b) => a - b).slice(0, 12);
  spansOf.set(c, all);
  return all;
}
/** Two states are treated alike when every record stands the same way to every comparison. This is what keeps worlds small, and what can miss a mistake. */
export function likeness(c: C, s: State, sl: Slice, only?: Set<string>): string {
  const asked = askedOf(c, s, sl);
  let out = "";
  for (const k of sl.kinds) {
    const ck = c.kinds[k],
      live = sl.live[k];
    const hasPrev = Object.values(ck!.d.moves ?? {}).some((m) => m.to === "previous");
    const hasRepeat = Boolean(ck!.repeat?.every);
    for (const r of s.by[k]!) {
      if (only && !only.has(r.id)) continue;
      out += `|${r.id}${r.stage}${hasPrev ? `^${r.prevStage ?? ""}` : ""}${hasRepeat ? `${r.repeated ? "R" : ""}${r.anchorDay ? `@${r.anchorDay}` : ""}` : ""}${r.undone ? "~" : ""}${r.cur}`;
      if (r.undone) continue;
      if (!ck!.d.posted)
        for (const f of blanks(ck!, r)) if (!live!.has(f.name)) out += `!${f.name}`;
      for (const f in ck!.fields) {
        const t = ck!.fields[f]!.ty.t,
          v = r.f[f];
        if (t === "link") out += "," + v;
        else if (live!.has(f))
          out +=
            t === "choice" || t === "person" || t === "people" || t === "date"
              ? "," + v
              : v == null
                ? ",_"
                : t === "num" || t === "money"
                  ? "," + Math.round(2 * Math.log2(Math.abs(Number(v)) + 1))
                  : ","; /* a size, not the exact amount: another record may read it later */
      }
      for (const [x, atoms] of asked)
        for (const { node, numeric } of atoms[k] ?? []) {
          if (numeric) {
            const p = run(x, node.a, r),
              q = run(x, node.b, r);
            out += p === null || q === null ? "?" : p < q ? "<" : p > q ? ">" : "=";
          } else {
            const v = run(x, node, r);
            out += v === null ? "?" : v ? "1" : "0";
          }
        }
    }
  }
  return out;
}
/** A rougher likeness: which records exist, at which step, linked to what, with which choices and people, and what is left empty. Two with the same one differ only in amounts, days and words. */
export const outline = (c: C, s: State, sl: Slice): string =>
  sl.kinds
    .map((k) => {
      const fields = Object.values(c.kinds[k]!.fields).filter((f) => f.d.type !== "serial");
      const part = (f: Field, r: Rec) => {
        const v = r.f[f.name];
        if (f.ty.t === "link") return v ?? "_";
        if (!sl.live[k]!.has(f.name)) return "";
        if (f.ty.t === "choice" || f.ty.t === "person" || f.ty.t === "people") return v ?? "_";
        return v == null ? "_" : ".";
      };
      return s.by[k]!.map(
        (r) => `${r.stage}${r.undone ? "~" : ""}${fields.map((f) => part(f, r)).join()}`,
      ).join(";");
    })
    .join("|");
/** What can be said of a state one thing at a time: a record's step, a choice it holds, a field left empty. */
export function traits(c: C, s: State, sl: Slice): string[] {
  const out: string[] = [];
  for (const k of sl.kinds) {
    const fields = Object.values(c.kinds[k]!.fields).filter(
      (f) => sl.live[k]!.has(f.name) && f.d.type !== "serial",
    );
    out.push(`${k}*${s.by[k]!.length}`);
    s.by[k]!.forEach((r, i) => {
      out.push(`${k}${i} ${r.stage}${r.undone ? "~" : ""}`);
      for (const f of fields) {
        if (f.ty.t === "choice") out.push(`${k}${i}.${f.name}=${r.f[f.name]}`);
        else if (!f.d.need) out.push(`${k}${i}.${f.name}${r.f[f.name] == null ? "_" : ""}`);
      }
    });
  }
  return out;
}
export const unfinished = (c: C, s: State, kinds: string[]): Rec[] => {
  const x = cx(c, s, "owner"),
    out: Rec[] = [];
  for (const k of kinds)
    if (c.kinds[k]!.done) for (const r of s.by[k]!) if (!isDone(x, c.kinds[k]!, r)) out.push(r);
  return out;
};
export const say = (c: C, s: State, cmd: Cmd | { do: "day"; to: string }): string => {
  if (cmd.do === "day") return `The day is now ${cmd.to}`;
  const kind = cmd.do === "add" ? cmd.kind : find(s, cmd.id)!.kind,
    w = Object.entries(("with" in cmd && cmd.with) || {})
      .filter(([, v]) => v !== undefined)
      .map(
        ([f, v]) =>
          `${f} ${v === null ? "left empty" : c.kinds[kind]!.fields[f]?.ty.t === "money" ? (Number(v) / 100).toFixed(2) : v}`,
      )
      .join(", ");
  return cmd.do === "add"
    ? `Add ${kind} (${w})`
    : cmd.do === "edit"
      ? `Change ${cmd.id}: ${w}`
      : cmd.do === "move"
        ? `${cmd.by} ${cmd.id}${w ? ` (${w})` : ""}`
        : `Reverse ${cmd.id}`;
};
