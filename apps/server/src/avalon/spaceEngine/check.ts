// check.ts: explores small worlds built from a definition and holds them to the platform's laws.
// The laws speak of records, posting, periods, readers and finishing. No definition can write, weaken or skip one.
import {
  compile,
  walk,
  type C,
  type CKind,
  type Def,
  type Node,
  type Problem,
  takenBy,
  whoSet,
} from "./lang.ts";
import {
  addDate,
  allReads,
  byMonth,
  checksOf,
  cx,
  decide as realDecide,
  draft,
  find,
  follow,
  put,
  readers,
  givenBy,
  grantsBy,
  kindOfId,
  run,
  topAggs,
  view as realView,
  type Answer,
  type Cmd,
  type Who,
  type Rec,
  type State,
  type View,
} from "./engine.ts";
import {
  closure,
  linkedKind,
  commands,
  daysToPass,
  laterDay,
  likeness,
  outline,
  restsOn,
  OWNER,
  say,
  slice,
  spans,
  nothingYet,
  traits,
  TODAY,
  worldOf,
  type Slice,
} from "./world.ts";
import { hasItsDay, holdersOf, movedBy } from "./checker/always.ts";
import { waysOut } from "./checker/wayOut.ts";
import { playExamples } from "./examples.ts";
import { goesByDay, rounds } from "./rounds.ts";
import { leaks, withoutHidden } from "./checker/roleEyes.ts";
import { proveRole } from "./checker/roleProof.ts";
import { CLOSED } from "./closes.ts";
import { closedNotes, closingNotes } from "./checker/closedNotes.ts";
import { roleGaps } from "./checker/roleGaps.ts";
import { trapsIn } from "./checker/traps.ts";
import { addedNotes, needNotes, roleNotes } from "./checker/roleNotes.ts";
import { takesNotes } from "./takes.ts";
import type { Touched } from "./checker/touched.ts";
const LAWS = {
  paging: "A total ignores paging",
  period: "Each record falls in exactly one period",
  posted: "A sum of posted records moves only when one is added or reversed",
  alike: "Two alike are asked about, not refused or doubled",
  finish: "Every unfinished record can reach done",
  forward: "Finishing never needs the past rewritten",
  hidden: "Hidden records change nothing a role sees",
  told: "Hidden records change nothing a role is told",
  closed: "A closed total never changes",
  version: "A new version leaves no live record stuck",
  holder: "Whatever waits, waits on someone",
  dead: "Every part can be used",
} as const;
export type Law = keyof typeof LAWS;
export type Found = { law: Law; at: string; why: string; steps: string[] };
export type Fault =
  | "total of the page"
  | "both ends of a period"
  | "alike accepted"
  | "alike refused"
  | "hidden counted"
  | "hidden told"
  | "posted can change"
  | "closed can change"
  | "move stuck"
  | "stage dropped";
/** states: per world. deep: per search for a way to finish. room: extra records of each kind. alike: how many look-alike states to follow. */
export type Limits = {
  states: number;
  deep: number;
  /** Situations looked at through the eyes of all roles together. */
  looks: number;
  room: number;
  alike: number;
  undos: number;
  ticks: number;
};
export type Report = {
  problems: Problem[];
  found: Found[];
  notices: string[];
  unchecked: string[];
  sampled: string[];
  idle: Law[];
  /** The most of one kind that stood together in a world. */
  together: number;
  /** How often the day moved on in one world. */
  days: number;
  exercised: Record<Law, number>;
  states: number;
  tries: number;
  alike: number;
  ms: Record<string, number>;
  reached: Seen[];
  /** `kind.stage` where only records of the live version can be. No example can start there. */
  liveOnly: Set<string>;
  /** What each rule refused, as it would have been. */
  refused: Map<string, Seen[]>;
  worlds: {
    name: string;
    states: number;
    whole: boolean;
  }[];
};
/** A situation the explorer reached or a rule refused, how it came about in words, and as commands when it began from nothing. */
export type Seen = { s: State; steps: () => string[]; path: () => Array<Cmd> | undefined };
export const QUICK: Limits = {
    states: 3000,
    deep: 1500,
    looks: 20_000,
    room: 0,
    alike: 1,
    undos: 1,
    ticks: 1,
  },
  FULL: Limits = {
    states: 24_000,
    deep: 2_000,
    looks: 40_000,
    room: 0,
    alike: 1,
    undos: 1,
    ticks: 1,
  };
type Nd = {
  s: State;
  prev: number;
  cmd?: Cmd | { do: "day"; to: string } | undefined;
  depth: number;
  ticks: number;
  undos: number;
};
const J = JSON.stringify;
const filledBy = (k: C["kinds"][string], move: string) => {
  const names = [
    ...takenBy(k, move),
    ...(k.d.moves?.[move]?.clears ?? []),
    ...(k.sets[move] ?? []).map((one) => one.name),
  ];
  return [...names, ...whoSet(k, names)];
};
const MOST_TRAITS = 1024;
/** Situations gone through in a world even when everything in it has been seen at work. */
const ENOUGH = 400;
/** Ways to fill one in that are tried before going without it. */
const FURNISHING = 60;
/** A rule may name a number up to this, and as many are added to see it refuse one more. */
const MOST_COUNTED = 200;
/** Situations looked at through the eyes of a role, whose view the formulas have already settled. */
const FEW = 40;
const NOBODY = {
  id: "",
  kind: "",
  rev: 0,
  stage: "",
  cur: "",
  f: {},
  by: "",
  at: "",
  changed: "",
  since: "",
};
const isEmpty = (v: any) =>
  v === 0 || v === null || (typeof v === "object" && Object.values(v).every((x) => x === 0));
const norm = (v: any) => (isEmpty(v) ? 0 : v);
const addUp = (vs0: any[]): any => {
  const vs = vs0.map(norm);
  return addUp1(vs);
};
const addUp1 = (vs: any[]): any =>
  vs.some((v) => typeof v === "object" && v)
    ? J(
        Object.entries(
          vs.reduce((b: any, v) => {
            for (const [k, x] of Object.entries(v ?? {})) b[k] = (b[k] ?? 0) + (x as number);
            return b;
          }, {}),
        )
          .filter(([, x]) => x !== 0)
          .sort(),
      )
    : vs.reduce((a, b) => a + (b ?? 0), 0);

/** `cmds` is how it came about from nothing, when that is known. */
type Start = { s: State; pre: string[]; cmds?: Cmd[] };
type Term = { at: string; node: Extract<Node, { op: "agg" }>; kind: string };
type CheckOpts = {
  before?: Def | ReadonlyArray<Def>;
  /** Only what these parts take part in is tried. The rest is live as it is and was checked then. */
  touched?: Touched;
  /** An owner changed it in Settings, where nobody can add the example that something asks for. */
  byHand?: boolean;
  limits?: Partial<Limits>;
  faults?: Fault[];
  onStep?: (say: string) => void;
  /** Told each fault as it is found, so what is known isn't lost with a check that is stopped. */
  onFound?: (found: Found) => void;
};
export function check(def: Def | ReadonlyArray<Def>, opts: CheckOpts = {}): Report {
  const { c, problems } = compile(def);
  const t0 = performance.now(),
    lim = { ...QUICK, ...opts.limits },
    fault = new Set(opts.faults ?? []),
    ms: Record<string, number> = {};
  const out: Report = {
    problems,
    found: [],
    notices: [],
    unchecked: [],
    sampled: [],
    idle: [],
    together: 0,
    days: 0,
    exercised: Object.fromEntries(Object.keys(LAWS).map((k) => [k, 0])) as Record<Law, number>,
    states: 0,
    tries: 0,
    alike: 0,
    ms,
    reached: [],
    liveOnly: new Set(),
    refused: new Map(),
    worlds: [],
  };
  ms.types = ms.total = performance.now() - t0;
  if (problems.length) return out;
  /** What a limit left out. None of it was looked at, so none of it can be called right. */
  const leftOut = (what: string) => {
    const line = `Not everything was tried: ${what}.`;
    if (!out.unchecked.includes(line)) out.unchecked.push(line);
  };
  // The proofs hold for any company. What people could do is tried in one, so the owner is told which details that rests on.
  const details = new Set<string>();
  // An import gives a number where the app would, so only what a formula makes of its words can differ.
  let comparesNumbers = false;
  const scan = (n: Node | undefined, kind: string) => {
    if (!n) return;
    let compares = false;
    walk(n, (m) => {
      if (m.op === "company") details.add(m.name);
      if (restsOn(m)) details.add("days off").add("holidays");
      if (m.op === "workhours" || m.op === "add_workhours") details.add("working hours");
      compares ||= (m.op === "cmp" || m.op === "in") && m.a.ty.t === "text";
    });
    comparesNumbers ||=
      compares &&
      allReads(c, n, kind).some((r) => c.kinds[r.kind]?.fields[r.name]?.d.type === "serial");
  };
  for (const k of Object.values(c.kinds)) {
    for (const r of [...k.rules, ...Object.values(k.only).flat()]) scan(r.node, k.name);
    for (const n of [k.done, k.unique?.where, k.same?.where, k.apart?.where]) scan(n, k.name);
    for (const v of Object.values(k.values)) scan(v.node, k.name);
    for (const f of Object.values(k.fields)) scan(f.start, k.name);
  }
  for (const f of Object.values(c.figures)) scan(f.node, "");
  for (const grants of Object.values(c.roles))
    for (const [kind, some] of Object.entries(grants)) for (const g of some) scan(g.see, kind);
  if (comparesNumbers)
    out.sampled.push(
      "A formula compares a number the app gives. It was tried with the app's own numbers, not with ones an import brings.",
    );
  if (details.size)
    out.sampled.push(
      `What people could do was tried with one setting of these company details: ${[...details].join(", ")}.`,
    );

  // The engine, or an engine with one seeded fault. The faults show that each law can fail.
  const asked: C = fault.has("closed can change")
    ? {
        ...c,
        kinds: Object.fromEntries(
          Object.entries(c.kinds).map(([name, k]) => [name, { ...k, closings: [] }]),
        ),
      }
    : c;
  const decide = (s: State, who: Who, cmd: Cmd): Answer => {
    let a = realDecide(asked, s, who, [cmd]);
    if ("ask" in a && fault.has("alike accepted"))
      a = realDecide(asked, s, who, [
        { ...(cmd as Extract<Cmd, { do: "add" }>), notSameAs: a.ask },
      ]);
    if ("ask" in a && fault.has("alike refused"))
      return { no: "This is already here.", rule: "same", step: 0 };
    if ("no" in a && a.rule === "hidden" && fault.has("hidden told"))
      return { no: "Refused because of something you can't open.", rule: "told", step: 0 };
    return a;
  };
  /** A person who is asked "is it the same one?" says truthfully that it is another. */
  const act = (s: State, cmd: Cmd): Answer => {
    const a = decide(s, OWNER, cmd);
    return "ask" in a && cmd.do === "add" ? decide(s, OWNER, { ...cmd, notSameAs: a.ask }) : a;
  };
  const view = (s: State, who: Who, page?: number): View => {
    const v = realView(c, s, who, page);
    if (fault.has("total of the page"))
      for (const l of c.lists)
        if (l.total && v.lists[l.id]) v.lists[l.id]!.total = v.lists[l.id]!.rows.length;
    if (fault.has("hidden counted") && !who.owner) {
      const o = realView(c, s, OWNER);
      for (const f of Object.keys(v.figures)) v.figures[f] = o.figures[f]!;
      for (const l of Object.keys(v.lists)) v.lists[l]!.count = o.lists[l]!.count;
    }
    return v;
  };
  const months = (x: ReturnType<typeof cx>, n: Node) => {
    const m = byMonth(x, n);
    if (fault.has("both ends of a period"))
      for (const k of Object.keys(m))
        if (k) {
          const [y, mo] = k.split("-").map(Number),
            to = mo === 12 ? `${y! + 1}-01-02` : `${y}-${String(mo! + 1).padStart(2, "0")}-02`;
          m[k] = run({ ...x, from: k + "-01", to }, n);
        }
    return m;
  };

  const closers = Object.values(c.kinds).filter((k) =>
    Object.values(k.kept).some((names) => names.length > 0),
  );
  /** What a record that shuts others adds up, before and after something was done while it was shut. */
  const keptAsClosed = (s0: State, s1: State, label: () => string[]) => {
    for (const k of closers)
      for (const was of s0.by[k.name]!) {
        const now = find(s1, was.id)!;
        if (was.undone || now.undone || was.stage !== now.stage) continue;
        for (const name of k.kept[was.stage] ?? []) {
          out.exercised.closed++;
          const { node } = k.values[name]!;
          const [had, has] = [
            run(cx(c, s0, "owner"), node, was),
            run(cx(c, s1, "owner"), node, now),
          ];
          if (J(had) !== J(has))
            report(
              "closed",
              `kinds.${k.name}.values.${name}`,
              `It was ${J(had)} when closed, and then came to ${J(has)}.`,
              label,
            );
        }
      }
  };

  const seenFault = new Set<string>();
  const report = (law: Law, at: string, why: string, steps: () => string[]) => {
    const k = law + at;
    if (seenFault.has(k)) return;
    seenFault.add(k);
    const found = { law, at, why, steps: steps() };
    out.found.push(found);
    opts.onFound?.(found);
  };
  const used = new Set<string>(),
    bit = new Set<string>(),
    moved = new Set<string>();
  // What the examples show working need not be found again: a rule about thirty steps never fits a small world.
  /** Whether what was written shows a repeating kind at work: one that isn't ready for its next when new, and one that is. */
  const seeRepeats = (s: State, wrote: ReadonlyArray<Rec>, byDayStep = false) => {
    for (const one of wrote) {
      const { when } = c.kinds[one.kind]!.repeat ?? {};
      if (!when) continue;
      if (one.repeated || (c.kinds[one.kind]!.repeat?.roll && one.rev > 1 && byDayStep))
        used.add(`${one.kind}.repeats`);
      if (one.rev === 1 && run(cx(c, s, "owner"), when, one) !== true) used.add(`${one.kind}.new`);
    }
  };
  playExamples(c, c.def, {
    refused: (rule) => bit.add(rule),
    done: (cmds, wrote, s) => {
      seeRepeats(s, wrote, cmds.length === 0);
      for (const cmd of cmds) if (cmd.do === "move") used.add(`${kindOfId(cmd.id)}.${cmd.by}`);
      for (const one of wrote) {
        if (one.rev > 1) continue;
        used.add(`${one.kind}.add`);
        for (const f of Object.values(c.kinds[one.kind]!.fields))
          if (f.ty.t === "choice") used.add(`${one.kind}.${f.name}=${one.f[f.name]}`);
      }
    },
  });
  for (const ex of c.def.examples ?? [])
    for (const st of ex.steps as Array<Record<string, any>>)
      for (const [name, value] of Object.entries(st.expect ?? {}))
        if (c.figures[name.split(" ")[0]!] && value) moved.add(name.split(" ")[0]!);

  const terms: Term[] = [],
    dated: Term[] = [];
  const topKinds: [string, Node, string][] = [
    ...Object.entries(c.figures).map(([f, { node }]): [string, Node, string] => [
      `figures.${f}`,
      node,
      "",
    ]),
    ...Object.values(c.kinds).flatMap((k) =>
      Object.values(k.values).map((v): [string, Node, string] => [
        `kinds.${k.name}.values.${v.name}`,
        v.node,
        k.name,
      ]),
    ),
  ];
  for (const [at, from, kind] of topKinds)
    for (const node of topAggs(from)) {
      if (node.fn === "sum" && c.kinds[node.kind]!.d.posted) terms.push({ at, node, kind });
      if (node.on && !node.from && !kind) dated.push({ at, node, kind });
    }

  /** `unique` over links alone says how many a thing may have. With an amount or a day in it, it says two real events can't be alike. */
  /** One for each linked record, or for each person on it, such as one vote each. */
  const onePerThing = (kind: string) => {
    const unique = c.kinds[kind]!.unique;
    const types = unique?.fields.map((f) => c.kinds[kind]!.fields[f]!.ty.t) ?? [];
    return (
      !unique?.where && types.includes("link") && types.every((t) => t === "link" || t === "person")
    );
  };

  const byDay = Object.values(c.kinds).some(goesByDay);
  /** With what the day itself brings, as far as this world has room for it. */
  const lived = (s: State, sl: Slice): State => {
    if (!byDay) return s;
    const next = rounds(c, s, OWNER, `${TODAY}T00:00`);
    if (next === s) return s;
    seeRepeats(
      next,
      Object.values(next.by)
        .flat()
        .filter((r) => find(s, r.id) !== r),
      true,
    );
    return sl.kinds.every((kind) => next.by[kind]!.length <= sl.limit[kind]! + 1) ? next : s;
  };
  /** Days that change nothing are passed over, or the search would stop at the first of them. */
  const nextDay = (s: State, sl: Slice): string | undefined => {
    const like = likeness(c, s, sl);
    const later = (day: string) => likeness(c, { ...s, today: day }, sl) !== like;
    let day = laterDay(c, s, sl);
    while (day && !later(day)) day = laterDay(c, { ...s, today: day }, sl);
    const span = spans(c)
      .map((n) => addDate(s.today, n, "days"))
      .find((d) => (!day || d! < day) && later(d!));
    return span ?? day;
  };
  const keepRefused = (name: string, s: State, cmd: Cmd, from: Omit<Seen, "s">) => {
    let kept = out.refused.get(name);
    if (!kept) out.refused.set(name, (kept = []));
    if (kept.length >= 400) return;
    const d = draft(c, s, OWNER, cmd);
    if ("now" in d)
      kept.push({
        s: put(d.s1, d.now, !d.was),
        steps: () => [...from.steps(), say(c, s, cmd)],
        path: () => {
          const before = from.path();
          return before && [...before, cmd];
        },
      });
  };
  /** Stages where a record may count as finished whatever else is true of it. */
  const endStages = new Map<string, Set<string>>();
  const canEnd = (kind: string) => {
    let ends = endStages.get(kind);
    if (ends) return ends;
    const k = c.kinds[kind];
    const x = cx(c, nothingYet(c), "owner");
    const possible = (n: Node, stage: string): boolean => {
      if (n.op === "and") return possible(n.a, stage) && possible(n.b, stage);
      if (n.op === "or") return possible(n.a, stage) || possible(n.b, stage);
      const plain = allReads(c, n, kind);
      if (!plain.length || plain.some((r) => r.name !== "stage" || r.steps.length)) return true;
      return run(x, n, { ...NOBODY, kind, stage }) === true;
    };
    ends = new Set(k!.done ? k!.stages.filter((stage) => possible(k!.done!, stage)) : []);
    endStages.set(kind, ends);
    return ends;
  };
  const reopens = (kind: string, from: string, to: string) =>
    canEnd(kind).has(from) && (to === "previous" || !canEnd(kind).has(to));
  const toldPast = new Set<string>();
  const pastPeriods = (
    sl: Slice,
    s0: State,
    s1: State,
    kind: string,
    cmd: Extract<Cmd, { do: "move" }>,
  ) => {
    for (const t of dated) {
      const key = `${t.at}/${kind}/${cmd.by}`;
      if (t.node.kind !== kind || t.node.fn !== "sum" || !sl.kinds.includes(kind)) continue;
      if (toldPast.has(key)) continue;
      const figure = c.figures[t.at.slice("figures.".length)]!.node;
      const was = byMonth(cx(c, s0, "owner"), figure);
      const now = byMonth(cx(c, s1, "owner"), figure);
      const its = new Set([
        s1.today.slice(0, 7),
        ...filledBy(c.kinds[kind]!, cmd.by).map((f) => String(find(s1, cmd.id)!.f[f]).slice(0, 7)),
      ]);
      for (const month of new Set([...Object.keys(was), ...Object.keys(now)])) {
        if (!month || its.has(month) || J(norm(was[month] ?? 0)) === J(norm(now[month] ?? 0)))
          continue;
        toldPast.add(key);
        notice(
          `${t.at.slice("figures.".length)}: "${cmd.by}" on one of the ${kind} also changes what an earlier month says. If a month must stay as it was, that is a mistake.`,
        );
        break;
      }
    }
  };

  /** `quiet` judges no single situation. Once nothing is left to see it stops early. */
  function explore(
    sl: Slice,
    cap: number,
    {
      starts,
      quiet = false,
      isLeft,
    }: { starts?: Start[]; quiet?: boolean; isLeft?: () => boolean } = {},
  ) {
    const nodes: Nd[] = [],
      index = new Map<string, number>(),
      twins = new Map<string, number>(),
      outlines = new Set<string>(),
      fresh: number[] = [],
      stale: number[] = [],
      novel: number[] = [],
      traitIds = new Map<string, number>(),
      paired = new Uint8Array(MOST_TRAITS * MOST_TRAITS),
      x0 = starts ?? [{ s: nothingYet(c), pre: [] }],
      pre = new Map<number, string[]>(),
      begun = new Map<number, Cmd[]>();
    const days = sl.ticks ? Math.max(lim.ticks, daysToPass(c, sl)) : 0;
    out.days = Math.max(out.days, days);
    const figs = Object.entries(c.figures).filter(([, f]) =>
      allReads(c, f.node, "").every((r) => !r.kind || sl.kinds.includes(r.kind)),
    );
    const dts = dated.filter((t) => sl.kinds.includes(t.node.kind));
    const trail = (i: number, last?: string) => {
      const o = last ? [last] : [];
      let j = i;
      for (; nodes[j]?.cmd; j = nodes[j]!.prev)
        o.unshift(say(c, nodes[nodes[j]!.prev]!.s, nodes[j]!.cmd!));
      return [...(pre.get(j) ?? []), ...o];
    };
    const path = (i: number): Cmd[] | undefined => {
      const cmds: Cmd[] = [];
      let j = i;
      for (; nodes[j]?.cmd; j = nodes[j]!.prev) {
        const cmd = nodes[j]!.cmd!;
        if (cmd.do !== "day") cmds.unshift(cmd);
      }
      const from = begun.get(j);
      return from ? [...from, ...cmds] : pre.get(j)?.length ? undefined : cmds;
    };
    const onState = (i: number) => {
      const { s } = nodes[i]!,
        x = cx(c, s, "owner");
      for (const t of dts) {
        const m = months(x, t.node),
          whole = run(x, t.node);
        if (Object.keys(m).length > 1) out.exercised.period++;
        const parts = addUp(
          Object.entries(m)
            .filter(([k]) => k)
            .map(([, v]) => v),
        );
        if (!isEmpty(m[""]))
          report(
            "period",
            t.at,
            `A record it counts has no date, so it is in the total and in no period.`,
            () => trail(i),
          );
        else if (whole !== null && parts !== addUp([whole]))
          report(
            "period",
            t.at,
            `The months come to ${parts}, but all of them together are ${addUp([whole])}.`,
            () => trail(i),
          );
      }
    };
    /** Two things true at once that were never true together before. */
    const meetsAnew = (s: State): boolean => {
      const ids: number[] = [];
      for (const trait of traits(c, s, sl)) {
        let id = traitIds.get(trait);
        if (id === undefined) traitIds.set(trait, (id = traitIds.size));
        if (id < MOST_TRAITS) ids.push(id);
      }
      let isNew = false;
      for (const a of ids)
        for (const b of ids)
          if (a <= b && !paired[a * MOST_TRAITS + b]) {
            paired[a * MOST_TRAITS + b] = 1;
            isNew = true;
          }
      return isNew;
    };
    const visit = (
      s: State,
      prev: number,
      cmd: Nd["cmd"],
      depth: number,
      ticks: number,
      undos: number,
    ): number => {
      const like = likeness(c, s, sl),
        have = index.get(like);
      let key = like;
      if (have !== undefined) {
        const exact = lim.alike > 1 ? like + J(s.by) + s.today : "",
          known = exact ? index.get(exact) : have,
          n = twins.get(like) ?? 1;
        if (known !== undefined || n >= lim.alike) {
          out.alike++;
          return known ?? have;
        }
        twins.set(like, n + 1);
        key = exact;
      }
      const i =
        nodes.push({
          s,
          prev,
          cmd,
          depth,
          ticks,
          undos,
        }) - 1;
      index.set(key, i);
      if (lim.alike > 1 && key === like) index.set(like + J(s.by) + s.today, i);
      const o = outline(c, s, sl);
      if (outlines.has(o)) stale.push(i);
      else {
        outlines.add(o);
        (meetsAnew(s) ? novel : fresh).push(i);
      }
      if (!quiet) {
        out.states++;
        onState(i);
      }
      return i;
    };
    for (const x of x0) {
      const i = visit(x.s, -1, undefined, 0, 0, 0);
      if (pre.has(i)) continue;
      pre.set(i, x.pre);
      if (x.cmds) begun.set(i, x.cmds);
    }
    const alikeTried = new Set<string>();
    let at = 0,
      fi = 0,
      si = 0,
      turns = 0;
    let ni = 0;
    // Things never seen together come first, then new outlines; every sixteenth turn takes the oldest look-alike so nothing starves.
    for (
      ;
      (ni < novel.length || fi < fresh.length || si < stale.length) &&
      nodes.length < cap &&
      !(isLeft && turns % 32 === 31 && nodes.length >= ENOUGH && !isLeft());
      turns++
    ) {
      if (turns % 16 === 15 && si < stale.length) at = stale[si++]!;
      else if (ni < novel.length) at = novel[ni++]!;
      else at = fi < fresh.length ? fresh[fi++]! : stale[si++]!;
      const n = nodes[at],
        xb = cx(c, n!.s, "owner"),
        figWas = figs
          .filter(([f]) => !moved.has(f))
          .map(([f, g]) => [f, J(run(xb, g.node))] as const);
      const from = at;
      const try1 = (cmd: Cmd) => {
        out.tries++;
        const a = act(n!.s, cmd);
        if ("no" in a) {
          const name = `${a.at ?? kindOfRule(cmd)}.${a.rule}`;
          bit.add(name);
          if (a.at && !quiet)
            keepRefused(name, n!.s, cmd, { steps: () => trail(from), path: () => path(from) });
          return;
        }
        if ("ask" in a) {
          return;
        }
        const undone = n!.undos + Number(cmd.do === "reverse");
        seeRepeats(a.state, a.wrote);
        const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
        used.add(cmd.do === "move" ? `${kind}.${cmd.by}` : `${kind}.${cmd.do}`);
        if (cmd.do === "move" && c.kinds[kind]!.makes[cmd.by]) {
          for (const w of a.wrote.slice(1)) used.add(`${w.kind}.add`);
        }
        if (
          c.kinds[kind]!.unique?.takesOver &&
          a.wrote.some((w) => w.kind === kind && w.id !== a.wrote[0]!.id)
        )
          bit.add(`${kind}.unique`);
        if (cmd.do === "add")
          for (const f of Object.values(c.kinds[kind]!.fields))
            if (f.ty.t === "choice" && sl.live[kind]!.has(f.name))
              used.add(`${kind}.${f.name}=${a.wrote[0]!.f[f.name]}`);
        const label = () => trail(at, say(c, n!.s, cmd));
        const posting = c.kinds[kind]!.d.posted;
        const xa = cx(c, a.state, "owner");
        for (const [f, v] of figWas)
          if (!moved.has(f) && J(run(xa, c.figures[f]!.node)) !== v) moved.add(f);
        if (closers.length) keptAsClosed(n!.s, a.state, label);
        if (cmd.do === "move" && !reopens(kind, find(n!.s, cmd.id)!.stage, a.wrote[0]!.stage))
          pastPeriods(sl, n!.s, a.state, kind, cmd);
        if (cmd.do === "add") {
          const probe = `${kind}/${Object.values(c.kinds[kind]!.fields)
            .filter((f) => f.ty.t === "choice")
            .map((f) => a.wrote[0]!.f[f.name])
            .join()}`;
          const sameRule = c.kinds[kind]!.same;
          const asksSame =
            posting ||
            (!!sameRule && (!sameRule.where || run(xa, sameRule.where, a.wrote[0]!) === true));
          if (asksSame && !alikeTried.has(probe)) {
            const twin: Cmd = cmd,
              b = decide(a.state, OWNER, twin);
            if ("ok" in b)
              report(
                "alike",
                `kinds.${kind}.same`,
                posting
                  ? "A second one just like it is taken without a question, so one real event entered by two people counts twice."
                  : "A second one just like it is taken without a question.",
                label,
              );
            else if ("no" in b && b.rule === "unique" && onePerThing(kind)) {
              alikeTried.add(probe);
              bit.add(`${kind}.unique`);
              out.notices.push(
                `Only one of the ${kind} can be kept for each ${c.kinds[kind]!.unique!.fields.join(" and ")}. A second is refused: "${b.no}"`,
              );
            } else if ("no" in b && ["same", "unique", "apart"].includes(b.rule))
              report(
                "alike",
                `kinds.${kind}.${b.rule}`,
                `A second, real one just like it is refused: "${b.no}"`,
                label,
              );
            else if ("ask" in b) {
              const d = decide(a.state, OWNER, { ...twin, notSameAs: b.ask });
              if ("ok" in d) {
                out.exercised.alike++;
                alikeTried.add(probe);
              } else if ("no" in d && ["same", "unique", "apart"].includes(d.rule))
                report(
                  "alike",
                  `kinds.${kind}.${d.rule}`,
                  `Told "it is another one", it still refuses: "${d.no}"`,
                  label,
                );
            }
          } else if (
            !posting &&
            (["unique", "apart"] as const).some(
              (rule) => c.kinds[kind]![rule] && !bit.has(`${kind}.${rule}`),
            )
          ) {
            const b = decide(a.state, OWNER, cmd);
            if ("no" in b) bit.add(`${b.at ?? kind}.${b.rule}`);
            else if ("ok" in b && c.kinds[kind]!.unique?.takesOver && b.wrote.length > 1)
              bit.add(`${kind}.unique`);
          }
        }
        if (
          c.kinds[kind]!.repeat?.every &&
          a.wrote.length > 1 &&
          a.state.by[kind]!.length > sl.limit[kind]! + 1
        ) {
          return;
        }
        visit(lived(a.state, sl), at, cmd, n!.depth + 1, n!.ticks, undone);
      };
      for (const cmd of commands(c, n!.s, sl)) {
        if (cmd.do === "reverse" && n!.undos >= lim.undos) continue;
        try1(cmd);
      }
      if (sl.ticks && n!.ticks < days) {
        const to = nextDay(n!.s, sl);
        if (to && closers.length)
          keptAsClosed(n!.s, { ...n!.s, today: to }, () => trail(at, `The day is now ${to}`));
        if (to)
          visit(
            lived({ ...n!.s, today: to }, sl),
            at,
            { do: "day", to },
            n!.depth + 1,
            n!.ticks + 1,
            n!.undos,
          );
      }
    }
    const full = ni >= novel.length && fi >= fresh.length && si >= stale.length;
    return {
      nodes,
      trail,
      path,
      full,
      sl,
      index,
      outlines: outlines.size,
      novel,
    };
  }
  const kindOfRule = (cmd: Cmd) => (cmd.do === "add" ? cmd.kind : kindOfId(cmd.id));

  /** The records that touch this one's finishing in this very state: what `done` reads, and what the rules in between read. */
  const around = (s: State, id: string): Set<string> => {
    const out = new Set([id]),
      t = find(s, id)!,
      { all, when } = checksOf(c),
      seen = new Set<string>();
    if (c.kinds[t.kind]!.done)
      for (const r of allReads(c, c.kinds[t.kind]!.done!, t.kind)) follow(s, t, r.steps, out);
    for (const x of out) {
      const r = find(s, x)!;
      for (const [key, ws] of when)
        if (key.startsWith(r.kind + "."))
          for (const w of ws)
            for (const p of readers(s, r, w.steps, w.from)) {
              const k = all.indexOf(w.check) + p.id;
              if (seen.has(k)) continue;
              seen.add(k);
              out.add(p.id);
              for (const q of w.check.reads) follow(s, p, q.steps, out);
            }
    }
    return out;
  };
  const touches = (cmd: Cmd, s: State, near: Set<string>): boolean => {
    if (cmd.do !== "add") return near.has(cmd.id);
    const links = Object.values(c.kinds[cmd.kind]!.fields)
      .filter((f) => f.ty.t === "link")
      .map((f) => cmd.with[f.name])
      .filter(Boolean);
    return links.length
      ? links.some((l) => near.has(l as string))
      : !s.by[cmd.kind]!.some((r) => !r.undone);
  };
  /** One of everything, each linked to what is there already: most of what people do needs that first. */
  function furnished(sl: Slice): Required<Start>[] {
    type At = Required<Start>;
    const missing = new Set(sl.kinds);
    const linked = (kind: string) =>
      Object.values(c.kinds[kind]!.fields).flatMap((f) =>
        f.ty.t === "link" ? [linkedKind(c, f.ty.to).name] : [],
      );
    const after = (at: At, cmd: Cmd, kind: string): At | undefined => {
      const a = act(at.s, cmd);
      if ("no" in a) bit.add(`${a.at ?? kind}.${a.rule}`);
      if (!("ok" in a)) return undefined;
      for (const w of a.wrote) missing.delete(w.kind);
      return { s: a.state, pre: [...at.pre, say(c, at.s, cmd)], cmds: [...at.cmds, cmd] };
    };
    const withOne = (at: At, kind: string): At | undefined => {
      const ways = commands(c, at.s, { ...sl, kinds: [kind] }).filter((cmd) => cmd.do === "add");
      for (const cmd of ways.slice(0, FURNISHING)) {
        const next = after(at, cmd, kind);
        if (next) return used.add(`${kind}.add`) && next;
      }
      return undefined;
    };
    /** The next one there can be: what its links can name comes first, then what a move makes room for. */
    const further = (at: At): At | undefined => {
      const waits = (kind: string) => linked(kind).some((to) => to !== kind && missing.has(to));
      for (const kind of missing) {
        const next = waits(kind) ? undefined : withOne(at, kind);
        if (next) return next;
      }
      for (const cmd of commands(c, at.s, sl)) {
        if (cmd.do !== "move") continue;
        const a = act(at.s, cmd);
        if (!("ok" in a)) continue;
        const moved = { s: a.state, pre: [...at.pre, say(c, at.s, cmd)], cmds: [...at.cmds, cmd] };
        for (const kind of missing) {
          const next = waits(kind) ? undefined : withOne(moved, kind);
          if (next) return next;
        }
      }
      for (const kind of missing) {
        const next = withOne(at, kind);
        if (next) return next;
      }
      return undefined;
    };
    let at: At = { s: nothingYet(c), pre: [], cmds: [] };
    for (let next = further(at); next; next = further(at)) at = next;
    return at.cmds.length ? [at] : [];
  }
  /** Adds more and more of what a rule counts, up to the number it names: no small world holds thirty-one steps. */
  function overfill(sl: Slice, from: State) {
    for (const kind of sl.kinds)
      for (const rule of c.kinds[kind]!.rules) {
        if (bit.has(`${kind}.${rule.name}`)) continue;
        const named: number[] = [];
        const counted = new Set<string>();
        const look = (n: Node) =>
          walk(n, (m) => {
            if (m.op === "lit" && typeof m.v === "number") named.push(m.v);
            if (m.op === "agg" && m.fn === "count") counted.add(m.kind);
            if (m.op === "value") look(c.kinds[m.kind]!.values[m.name]!.node);
          });
        look(rule.node);
        const most = Math.max(0, ...named.filter((n) => n <= MOST_COUNTED)) + 1;
        for (const child of counted) {
          let s = from;
          const roomy = { ...sl, kinds: [child], limit: { ...sl.limit, [child]: most + 1 } };
          for (let i = 0; i < most && !bit.has(`${kind}.${rule.name}`); i++) {
            const added = commands(c, s, roomy)
              .filter((cmd) => cmd.do === "add")
              .slice(0, FURNISHING)
              .find((cmd) => {
                const a = act(s, cmd);
                if ("ok" in a) s = a.state;
                else if ("no" in a) bit.add(`${a.at ?? child}.${a.rule}`);
                return "ok" in a;
              });
            if (!added) break;
          }
        }
      }
  }
  /** Looks for a way to make a move nobody has made yet, then hands the state after it back to the explorer. */
  function unlock(e: ReturnType<typeof explore>): Start[] {
    const { nodes, sl } = e,
      out2: Start[] = [];
    for (const k of sl.kinds) {
      const moves = Object.entries(c.kinds[k]!.d.moves ?? {});
      const stood = new Set(nodes.flatMap((n) => n.s.by[k]!.map((r) => r.stage)));
      const wanted = moves.filter(([m]) => !used.has(`${k}.${m}`));
      for (const [m, d] of moves) {
        // One already seen in an example is made again when it leads to where a missing one begins.
        const isOnTheWay = !stood.has(d.to) && wanted.some(([, one]) => one.from.includes(d.to));
        if (used.has(`${k}.${m}`) && !isOnTheWay) continue;
        const from = nodes.flatMap((n, i) =>
          n.s.by[k]!.filter((r) => d.from.includes(r.stage)).map((r) => [i, r.id] as const),
        );
        let found = false;
        for (const [i, id] of sample(from, 3)) {
          if (found) break;
          type P = { s: State; d: number; steps: string[] };
          const seen = new Set<string>(),
            q: P[][] = [[{ s: nodes[i]!.s, d: 0, steps: [] }]];
          let n = 0;
          while (!found && n < lim.deep) {
            const b = q.findIndex((x) => x?.length);
            if (b < 0) break;
            const { s: a, d: depth, steps } = q[b]!.shift()!,
              near = around(a, id),
              alike = likeness(c, a, sl, near);
            if (seen.has(alike)) continue;
            seen.add(alike);
            for (const cmd of commands(c, a, sl, 0)) {
              if (cmd.do === "reverse" || !touches(cmd, a, near)) continue;
              const r = act(a, cmd);
              if (!("ok" in r) || !r.wrote.length) continue;
              n++;
              const next = { s: r.state, d: depth + 1, steps: [...steps, say(c, a, cmd)] };
              if (cmd.do === "move" && cmd.id === id && cmd.by === m) {
                used.add(`${k}.${m}`);
                out2.push({ s: next.s, pre: [...e.trail(i), ...next.steps] });
                found = true;
                break;
              }
              (q[depth + 1 + (d.from.includes(find(r.state, id)!.stage) ? 0 : 3)] ??= []).push(
                next,
              );
            }
          }
        }
      }
    }
    return out2;
  }

  let t = performance.now();
  const touched = opts.touched;
  const old = opts.before && compile(opts.before).c;
  // 1. What the definition shows by itself, for any company there can be.
  opts.onStep?.("Reading what holds whatever is recorded");
  const isAsked = (at: string, kind: string) =>
    !touched || touched.kinds.has(kind) || touched.places.has(at);
  const unsure = (law: Law, at: string) =>
    leftOut(`${LAWS[law]}, at ${at}, is too much to work out`);
  for (const { at, node } of dated) {
    if (!isAsked(at, node.kind)) continue;
    out.exercised.period++;
    const is = hasItsDay(c, node);
    if (is === undefined) unsure("period", at);
    else if (!is)
      report(
        "period",
        at,
        `One of the ${node.kind} can count here with no day in ${dayOf(node)}, so it is in the total and in no period. Say when it is needed with \`need_at\`, or leave those out.`,
        () => [],
      );
  }
  for (const { at, node, kind } of terms) {
    if (!isAsked(at, node.kind) && !(kind && isAsked(at, kind))) continue;
    out.exercised.posted++;
    const [moves] = movedBy(c, node, kind);
    if (moves)
      report(
        "posted",
        at,
        `It adds up ${node.kind}, which never change, but it also stands on ${moves}, which can. The sum would move with nothing added or reversed.`,
        () => [],
      );
  }
  const heldBy = holdersOf(c);
  for (const k of Object.values(c.kinds))
    for (const w of isAsked(`kinds.${k.name}`, k.name) ? k.waits : []) {
      out.exercised.holder++;
      const at = k.waits.length > 1 ? `kinds.${k.name}.waits.${w.name}` : `kinds.${k.name}.waits`;
      const is = heldBy(k.name, w);
      if (is === "unless cleared")
        notice(
          `If someone clears ${w.on} on one of the ${k.name} that is waiting, nobody is waited on until it is filled in again.`,
        );
      else if (is === "unless left out")
        notice(
          `If everyone with the role ${w.on} and every owner is left out of one of the ${k.name}, nobody is asked about it.`,
        );
      else if (is === "unsure") unsure("holder", at);
      else if (is === "no")
        report(
          "holder",
          at,
          `One of the ${k.name} can be waiting while ${w.on} names nobody. Make it needed, or give it a start.`,
          () => [],
        );
    }
  ms.shown = performance.now() - t;
  t = performance.now();
  opts.onStep?.("Making sure everything that starts can be finished");
  const ways = waysOut(c, old);
  const ownTraps =
    old && ways.traps.length ? new Set(waysOut(c).traps.map((x) => x.law + x.at)) : undefined;
  for (const x of ways.traps)
    report(ownTraps && !ownTraps.has(x.law + x.at) ? "version" : x.law, x.at, x.why, () => []);
  for (const x of ways.unknown) if (!out.unchecked.includes(x.why)) out.unchecked.push(x.why);
  out.exercised.finish = out.exercised.forward = ways.tried;
  ms.finish = performance.now() - t;
  t = performance.now();
  // 2. Small worlds, to see every part at work and to hold the engine itself to what was shown.
  const kindsIn = (n: Node, kind: string) =>
    allReads(c, n, kind).flatMap((r) => (r.kind ? [r.kind] : []));
  /** What its rules may ask a link to be, or not to be. */
  const linkedInRules = (k: CKind) =>
    k.rules.flatMap((r) =>
      r.reads.flatMap((read) => {
        const ty = c.kinds[read.kind]?.fields[read.name]?.ty;
        return ty?.t === "link" ? [ty.to] : [];
      }),
    );
  const sets = [
    ...Object.values(c.kinds)
      .filter((k) => !touched || touched.kinds.has(k.name))
      .map((k) => [k.name, ...linkedInRules(k)]),
    ...Object.entries(c.figures)
      .filter(([f]) => !touched || touched.places.has(`figures.${f}`))
      .map(([, { node }]) => kindsIn(node, "")),
  ].map((kinds) => closure(c, kinds));
  const sls = [...new Map(sets.map((kinds) => [kinds.join("+"), kinds]))]
    .toSorted(([, a], [, b]) => a.length - b.length)
    .map(([name, kinds]) => worldOf(c, name, kinds, lim.room));
  const done: ReturnType<typeof explore>[] = [];
  /** A move only from steps that no new record gets to, there for the ones live now. */
  const isForLive = (k: CKind, move: string) => {
    const was = old?.kinds[k.name]?.stages;
    const reached = stagesReached(k);
    const { from } = k.d.moves![move]!;
    return from.every((stage) => !reached.has(stage)) && from.some((stage) => was?.includes(stage));
  };
  /** What nothing yet has shown at work, with the kinds it takes. `broken` when no example could show it. */
  type Unseen = { of: string[]; at: string; why: string; broken?: true };
  const unseen = (): Unseen[] => {
    const out: Unseen[] = [];
    for (const k of Object.values(c.kinds)) {
      if (touched && !touched.places.has(`kinds.${k.name}`)) continue;
      const add = (at: string, why: string, broken?: true) =>
        out.push({ of: [k.name], at: `kinds.${k.name}${at}`, why, ...(broken && { broken }) });
      if (!used.has(`${k.name}.add`)) {
        add("", `No ${k.name} can ever be added.`, true);
        continue;
      }
      for (const m of Object.keys(k.d.moves ?? {}))
        if (!used.has(`${k.name}.${m}`) && !isForLive(k, m))
          add(
            `.moves.${m}`,
            `"${m}" never happened in anything we tried. Add an example where it does.`,
          );
      if (k.repeat?.every) {
        if (!used.has(`${k.name}.new`))
          add(
            ".repeats",
            `\`when\` is so already on every new one, so nothing ever brings the next. Say what has to happen first, as in "stage = 'paid'", or let its day bring it: "${k.repeat.on} <= today".`,
            true,
          );
        else if (!used.has(`${k.name}.repeats`))
          out.push({
            of: [...new Set([k.name, ...k.repeat.reads.flatMap((r) => (r.kind ? [r.kind] : []))])],
            at: `kinds.${k.name}.repeats`,
            why: "The next one never came in anything we tried. Add an example where it does.",
          });
      }
      for (const f of k.d.posted ? Object.values(k.fields) : [])
        if (f.ty.t === "choice" && sls.some((sl) => sl.live[k.name]?.has(f.name)))
          for (const o of f.ty.of)
            if (!used.has(`${k.name}.${f.name}=${o}`))
              add(
                `.fields.${f.name}`,
                `Nothing with ${f.name} "${o}" was recorded in anything we tried. Add an example that does.`,
              );
      for (const [name, at] of [
        ...k.rules.map((r) => [r.name, `.${r.at}`] as const),
        ...(["unique", "apart"] as const).filter((x) => k[x]).map((x) => [x, `.${x}`] as const),
      ])
        if (!bit.has(`${k.name}.${name}`))
          add(at, "It never refused anything we tried. Add an example where it does.");
      for (const one of k.closings)
        if (!bit.has(`${k.name}.${CLOSED}`))
          out.push({
            of: [k.name, one.by],
            at: `kinds.${one.by}.stages.${one.stage}.closes`,
            why: `It never kept anything out of ${k.name} we tried. Add an example where it does, with \`because: ${CLOSED}\`.`,
          });
    }
    for (const [f, { node }] of Object.entries(c.figures))
      if (!moved.has(f) && (!touched || touched.places.has(`figures.${f}`)))
        out.push({
          of: kindsIn(node, ""),
          at: `figures.${f}`,
          why: "Nothing we tried changes it. Add an example where it isn't zero.",
        });
    return out;
  };
  const each = Math.ceil(lim.states / Math.max(1, sls.length));
  for (const sl of sls) {
    opts.onStep?.(
      `Trying what people could do with ${sl.kinds.join(", ").replaceAll("_", " ")}: ${grouped(out.states)} situations so far`,
    );
    const isLeft = () => unseen().some((x) => x.of.every((kind) => sl.kinds.includes(kind)));
    const ready = furnished(sl);
    const starts = [{ s: nothingYet(c), pre: [], cmds: [] }, ...ready];
    const e = explore(sl, each, { starts, isLeft });
    done.push(e);
    for (let i = 0, last = e; i < 3 && isLeft(); i++) {
      const starts = unlock(last);
      if (!starts.length) break;
      done.push((last = explore(sl, Math.ceil(each / 4), { starts, isLeft })));
    }
    if (ready[0] && isLeft()) overfill(sl, ready[0].s);
    out.worlds.push({ name: sl.name, states: e.nodes.length, whole: e.full });
  }
  out.together = Math.max(0, ...sls.flatMap((sl) => Object.values(sl.limit)));
  ms.explore = performance.now() - t;
  t = performance.now();
  // 2. Totals and pages.
  for (const e of done)
    for (const n of sample(e.nodes, 120)) {
      const all = view(n.s, OWNER),
        one = view(n.s, OWNER, 1);
      for (const l of c.lists) {
        if (all.lists[l.id]!.count < 2) continue;
        out.exercised.paging++;
        if (
          J(all.lists[l.id]!.total) !== J(one.lists[l.id]!.total) ||
          all.lists[l.id]!.count !== one.lists[l.id]!.count ||
          J(all.figures) !== J(one.figures)
        )
          report(
            "paging",
            `screens.${l.id}`,
            `With one row on screen it says ${J(one.lists[l.id]!.total)}, with all rows ${J(all.lists[l.id]!.total)}.`,
            () => e.trail(e.nodes.indexOf(n)),
          );
      }
    }
  ms.paging = performance.now() - t;
  t = performance.now();
  // 3. Parts nobody can use.
  out.exercised.dead += used.size;
  for (const { at, why, broken } of unseen())
    if (broken || !opts.byHand) report("dead", at, why, () => []);
  const slipsOf = (one: C) => [...roleGaps(one).problems, ...trapsIn(one).problems];
  const had = new Set((old ? slipsOf(old) : []).map((one) => one.why));
  for (const { at, why } of slipsOf(c)) if (!had.has(why)) report("dead", at, why, () => []);
  const notesOf = (one: C) => [
    ...needNotes(one),
    ...addedNotes(one),
    ...takesNotes(one),
    ...roleGaps(one).notices,
    ...trapsIn(one).notices,
    ...closedNotes(one),
    ...closingNotes(one),
  ];
  const known = new Set(old ? notesOf(old) : []);
  out.notices = [...new Set([...out.notices, ...notesOf(c).filter((one) => !known.has(one))])];
  const roleWorlds = Object.values(c.roles).reduce(
    (n, grants) => n + 1 + Object.values(grants).filter((some) => some.some((g) => g.see)).length,
    0,
  );
  const engine = { view: (s: State, who: Who) => view(s, who), decide };
  // 4. What each role sees and is told, against a world where the hidden records don't exist.
  for (const role of Object.keys(c.roles)) {
    const own = givenBy(c, role),
      who: Who = { id: "ana", owner: false, roles: [role] };
    const extra = own.flatMap(([k, g]) => [
      ...(g.see ? [{ node: g.see, kind: k }] : []),
      ...(g.show
        ? [...g.show]
            .filter((v) => c.kinds[k]!.values[v])
            .map((v) => ({ node: c.kinds[k]!.values[v]!.node, kind: k }))
        : []),
    ]);
    // Parts are never named in a role, and what a move fills in is read by nothing that governs.
    const theirs = Object.values(c.kinds).filter((k) => grantsBy(c, role, k.name).length > 0);
    const filling = theirs.flatMap((k) =>
      Object.values(k.sets).flatMap((sets) => sets.map(({ node }) => ({ node, kind: k.name }))),
    );
    const ks = closure(c, [
      ...theirs.map((k) => k.name),
      ...[...extra, ...filling]
        .flatMap((x) => allReads(c, x.node, x.kind).map((r) => r.kind))
        .filter(Boolean),
    ]);
    if (touched && !ks.some((kind) => touched.kinds.has(kind))) continue;
    const proof = proveRole(c, role, checksOf(c).when);
    opts.onStep?.(`Checking what ${role.replaceAll("_", " ")} can see and is told`);
    const sl = slice(c, role, ks, extra, own.some(([, g]) => g.see) ? ["ana", "ben"] : ["ana"], 0);
    for (const k of ks) sl.limit[k] = 1;
    for (const x of extra)
      for (const r of allReads(c, x.node, x.kind)) sl.live[r.kind]?.add(r.name);
    const lived =
      old && touched && old.roles[role]
        ? { c: old, proof: proveRole(old, role, checksOf(old).when) }
        : undefined;
    out.notices.push(...roleNotes(c, role, proof, lived));
    for (const { law, at, why } of proof.holes) report(law, at, why, () => []);
    // One of everything first, then two of each kind the role sees only some of: one theirs, one hidden.
    const worlds = [
      sl,
      ...[...new Set(own.flatMap(([k, g]) => (g.see ? [k] : [])))].map((k) => ({
        ...sl,
        limit: { ...sl.limit, [k]: 2 },
      })),
    ];
    // The formulas have settled it: what they can't show safe is a problem above. A few situations are still looked
    // at, so a fault in the engine itself has a chance to show, and more of them when a fault was put there.
    const most = fault.size ? Math.ceil(lim.looks / roleWorlds) : Math.ceil(FEW / worlds.length);
    for (const w of worlds) {
      const e = explore(w, fault.size ? Math.max(600, most) : most, { quiet: true });
      for (const n of e.nodes.slice(0, most)) {
        const bare = withoutHidden(c, role, n.s, who);
        if (!bare) continue;
        out.exercised.hidden++;
        out.exercised.told++;
        const steps = () => e.trail(e.nodes.indexOf(n));
        for (const leak of leaks(c, role, n.s, bare, who, commands(c, n.s, w, 1), proof, engine))
          report(leak.law, leak.at, leak.why, () =>
            leak.by ? [...steps(), say(c, n.s, leak.by)] : steps(),
          );
      }
    }
  }
  function notice(s: string) {
    if (!out.notices.includes(s)) out.notices.push(s);
  }
  ms.roles = performance.now() - t;
  t = performance.now();
  // 5. The version that is live now, with records in it, then this one.
  if (old) {
    opts.onStep?.("Moving the records you have now to the new version");
    for (const was of Object.values(old.kinds)) {
      const k = c.kinds[was.name];
      const lost = (at: string, what: string) => {
        out.exercised.version++;
        report("version", at, what, () => []);
      };
      if (!k) {
        lost(
          `kinds.${was.name}`,
          `There may be ${was.name} now, and the new version has no place for them. Say where they go.`,
        );
        continue;
      }
      for (const stage of was.stages)
        if (k.stages.length && !k.stages.includes(stage))
          lost(
            `kinds.${k.name}.stages.${stage}`,
            `There may be ${k.name} at "${stage}" now, and the new version has no such stage. Say where they go.`,
          );
      for (const { name, ty } of Object.values(was.fields)) {
        const now = k.fields[name]?.ty;
        if (ty.t !== "choice" || now?.t !== "choice") continue;
        for (const v of ty.of)
          if (!now.of.includes(v))
            lost(
              `kinds.${k.name}.fields.${name}`,
              `Some ${k.name} may have ${name} "${v}" now, and the new version has no such choice. Say what they become.`,
            );
      }
      const reached = stagesReached(k);
      for (const stage of was.stages) {
        if (!k.stages.includes(stage) || reached.has(stage)) continue;
        out.liveOnly.add(`${k.name}.${stage}`);
        notice(
          `New ${k.name.replaceAll("_", " ")} can't get to "${stage}" any more. The ones there now stay until someone moves them on.`,
        );
      }
    }
  }
  ms.version = performance.now() - t;
  out.reached = done.flatMap((e) =>
    e.nodes.map((n, i) => ({ s: n.s, steps: () => e.trail(i), path: () => e.path(i) })),
  );
  for (const l of Object.keys(LAWS) as Law[])
    if (!out.exercised[l] && (l !== "version" || opts.before) && (l !== "closed" || closers.length))
      out.idle.push(l);
  ms.total = performance.now() - t0;
  return out;
}
/** Every step a new record can come to, by its moves alone. */
const stagesReached = (k: CKind): Set<string> => {
  const out = new Set(k.stages.slice(0, 1));
  for (let had = 0; had !== out.size;) {
    had = out.size;
    for (const { from, to } of Object.values(k.d.moves ?? {}))
      if (to !== "previous" && from.some((stage) => out.has(stage))) out.add(to);
  }
  return out;
};
const dayOf = (n: Term["node"]) =>
  n.on?.op === "field" || n.on?.op === "value" ? n.on.name : "the date it goes by";
export const sample = <X>(xs: X[], n: number): X[] =>
  xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!);
const grouped = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
