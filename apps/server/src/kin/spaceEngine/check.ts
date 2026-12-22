// check.ts: explores small worlds built from a definition and holds them to the platform's laws.
// The laws speak of records, posting, periods, readers and finishing. No definition can write, weaken or skip one.
import { compile, type C, type Def, type Node, type Problem } from "./lang.ts";
import {
  addDate,
  allReads,
  byMonth,
  checksOf,
  cx,
  decide as realDecide,
  draft,
  eyes,
  fieldFor,
  find,
  follow,
  put,
  readers,
  grantOf,
  isDone,
  kindOfId,
  listOpen,
  standsOnFull,
  run,
  seer,
  topAggs,
  view as realView,
  waitsFor,
  type Answer,
  type Cmd,
  type Who,
  type Rec,
  type State,
  type View,
} from "./engine.ts";
import {
  beyond,
  blanks,
  closure,
  commands,
  daysToPass,
  laterDay,
  likeness,
  outline,
  OWNER,
  plainValue,
  say,
  readyFor,
  severals,
  shortOf,
  slice,
  slices,
  spans,
  TODAY,
  traits,
  unfinished,
  type Slice,
} from "./world.ts";
import { empty } from "./engine.ts";
import {
  actsOf,
  choicesThatDiffer,
  coneOf,
  cutTo,
  finishCone,
  isWithin,
  kindsOf,
  lockVars,
  type Cone,
  type Cut,
} from "./checker/cone.ts";
import { playExamples } from "./examples.ts";
import { touchedBy, type Touched } from "./checker/touched.ts";
export const LAWS = {
  paging: "A total ignores paging",
  period: "Each record falls in exactly one period",
  posted: "A sum of posted records moves only when one is added or reversed",
  alike: "Two alike are asked about, not refused or doubled",
  finish: "Every unfinished record can reach done",
  forward: "Finishing never needs the past rewritten",
  hidden: "Hidden records change nothing a role sees",
  told: "Hidden records change nothing a role is told",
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
  | "move stuck"
  | "stage dropped";
/** states: per world. deep: per search for a way to finish. room: extra records of each kind. alike: how many look-alike states to follow. */
export type Limits = {
  states: number;
  deep: number;
  /** Situations all searches for a way to finish may go through together. */
  search: number;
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
  /** Searches for a way to finish that were skipped because twelve like them had one. */
  trusted: number;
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
    outlines: number;
    outlinesLeft: number;
    statesLeft: number;
  }[];
};
/** A situation the explorer reached or a rule refused, how it came about in words, and as commands when it began from nothing. */
export type Seen = { s: State; steps: () => string[]; path: () => Array<Cmd> | undefined };
export const QUICK: Limits = {
    states: 3000,
    deep: 1500,
    search: 60_000,
    looks: 20_000,
    room: 0,
    alike: 1,
    undos: 1,
    ticks: 1,
  },
  FULL: Limits = {
    states: 400000,
    deep: 20000,
    search: 600_000,
    looks: 120_000,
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
  from: number[];
  /** The ones among `from` that only went forward. */
  onward: number[];
  back: number[];
  expanded: boolean;
};
const J = JSON.stringify;
const filledBy = (k: C["kinds"][string], move: string) => [
  ...(k.d.moves?.[move]?.asks ?? []),
  ...(k.sets[move] ?? []).map((one) => one.name),
];
const MOST_TRAITS = 1024;
const MOST_ROUNDS = 4;
const MOST_STOPS = 2;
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

type CheckOpts = {
  before?: Def | ReadonlyArray<Def>;
  /** Only what these parts take part in is tried. The rest is live as it is and was checked then. */
  touched?: Touched;
  /** The version these records will move to. */
  next?: C;
  /** Skips what each role sees, for a caller who only wants the situations reached. */
  withoutRoles?: boolean;
  limits?: Partial<Limits>;
  faults?: Fault[];
  onStep?: (say: string) => void;
};
type Played = Cmd | { do: "day"; to: string };
/** Whether what these kinds start can be finished, asked in a cut of the company. */
type FinishAsk = { readonly cut: Cut; readonly cap: number };
/** Something wrong in a cut. It is a fault only once the whole company gets there too. */
type Suspect = Found & { readonly id: string; readonly cmds: ReadonlyArray<Played> };
type FinishAnswer = {
  readonly suspects: ReadonlyArray<Suspect>;
  readonly unchecked: ReadonlyArray<string>;
  readonly states: number;
  readonly combos: number;
  readonly alike: number;
  readonly most: number;
};

export function check(def: Def | ReadonlyArray<Def>, opts: CheckOpts = {}): Report {
  return checkIn(compile(def), opts) as Report;
}
function checkIn(
  { c, problems }: { c: C; problems: Problem[] },
  opts: CheckOpts,
  finishAsk?: FinishAsk,
): Report | FinishAnswer {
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
    trusted: 0,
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
  // Limits count situations, never seconds: the same company gets the same answer on any machine.
  let searchLeft = lim.search;
  let searchFloor = 0;
  const isSpent = () => searchLeft <= searchFloor;
  /** What a limit left out. None of it was looked at, so none of it can be called right. */
  const leftOut = (what: string) => {
    const line = `Not everything was tried: ${what}.`;
    if (!out.unchecked.includes(line)) out.unchecked.push(line);
  };

  // The engine, or an engine with one seeded fault. The faults show that each law can fail.
  const decide = (s: State, who: Who, cmd: Cmd): Answer => {
    let a = realDecide(c, s, who, [cmd]);
    if ("ask" in a && fault.has("alike accepted"))
      a = realDecide(c, s, who, [{ ...(cmd as Extract<Cmd, { do: "add" }>), notSameAs: a.ask }]);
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

  const seenFault = new Set<string>();
  const suspects: Suspect[] = [];
  const report = (
    law: Law,
    at: string,
    why: string,
    steps: () => string[],
    how?: { id: string; cmds: () => Played[] },
  ) => {
    const k = law + at;
    if (seenFault.has(k)) return;
    seenFault.add(k);
    if (finishAsk && how)
      suspects.push({ law, at, why, steps: steps(), id: how.id, cmds: how.cmds() });
    out.found.push({ law, at, why, steps: steps() });
  };
  const used = new Set<string>(),
    bit = new Set<string>(),
    moved = new Set<string>();
  let cut = false;
  playExamples(c, c.def, (rule) => bit.add(rule));
  // What the examples show working need not be found again: a rule about thirty steps never fits a small world.
  for (const ex of c.def.examples ?? []) {
    const kindOf = new Map<string, string>();
    for (const asked of ex.steps as Array<Record<string, any>>)
      for (const st of asked.together ?? [asked]) {
        if (st.add && st.as) kindOf.set(st.as, st.add);
        if (st.move && kindOf.has(st.move)) used.add(`${kindOf.get(st.move)}.${st.by}`);
        for (const [name, value] of Object.entries(st.expect ?? {}))
          if (c.figures[name.split(" ")[0]!] && value) moved.add(name.split(" ")[0]!);
      }
  }

  // Sums over posted records, wherever they are written: in a figure, or on a record. A count is of things still to do as often as not.
  type Start = { s: State; pre: string[] };
  type Term = { at: string; node: Extract<Node, { op: "agg" }>; kind?: string };
  const terms: Term[] = [],
    dated: Term[] = [];
  for (const [f, { node }] of Object.entries(c.figures))
    for (const a of topAggs(node)) {
      if (a.fn === "sum" && c.kinds[a.kind]!.d.posted) terms.push({ at: `figures.${f}`, node: a });
      if (a.on) dated.push({ at: `figures.${f}`, node: a });
    }
  for (const k of Object.values(c.kinds))
    for (const v of Object.values(k.values))
      for (const a of topAggs(v.node))
        if (a.fn === "sum" && c.kinds[a.kind]!.d.posted)
          terms.push({ at: `kinds.${k.name}.values.${v.name}`, node: a, kind: k.name });

  /** `unique` over links alone says how many a thing may have. With an amount or a day in it, it says two real events can't be alike. */
  const onePerThing = (kind: string) => {
    const unique = c.kinds[kind]!.unique;
    return (
      !!unique &&
      !unique.where &&
      unique.fields.every((f) => c.kinds[kind]!.fields[f]!.ty.t === "link")
    );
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
  /** The definition itself starts a wait with nobody in it. A person who clears the name by hand is another matter. */
  const waitsOnNobody = (
    sl: Slice,
    x0: ReturnType<typeof cx>,
    s0: State,
    x1: ReturnType<typeof cx>,
    s1: State,
    cmd: Cmd,
    steps: () => string[],
  ) => {
    for (const kind of sl.kinds) {
      const k = c.kinds[kind];
      if (!k!.waits.length) continue;
      for (const r of s1.by[kind]!) {
        const was = find(s0, r.id);
        const before = was ? waitsFor(x0, k!, was) : [];
        for (const w of waitsFor(x1, k!, r)) {
          out.exercised.holder++;
          if (w.who != null) continue;
          const had = before.find((o) => o.wait === w.wait);
          const at = k!.waits.length > 1 ? `kinds.${kind}.waits.${w.wait}` : `kinds.${kind}.waits`;
          if (cmd.do === "edit" && had && had.who != null)
            notice(
              `If someone clears ${k!.waits.find((q) => q.name === w.wait)!.on} on one of the ${kind} that is waiting, nobody is waited on until it is filled in again.`,
            );
          else if (!had) report("holder", at, `${r.id} is waiting and names nobody.`, steps);
        }
      }
    }
  };
  /** Stages where a record may count as finished whatever else is true of it. */
  const endStages = new Map<string, Set<string>>();
  const canEnd = (kind: string) => {
    let ends = endStages.get(kind);
    if (ends) return ends;
    const k = c.kinds[kind];
    const x = cx(c, empty(c, TODAY), "owner");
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
    canEnd(kind).has(from) && !canEnd(kind).has(to);
  /** Nothing agreed is overwritten, nothing is dated back, and nothing finished is opened again. */
  const goesOnward = (s: State, cmd: Cmd): boolean => {
    if (cmd.do === "reverse") return false;
    const kind = c.kinds[kindOfRule(cmd)];
    if (cmd.do === "add")
      return Object.entries(cmd.with).every(
        ([f, v]) =>
          kind!.fields[f]?.ty.t !== "date" || v == null || String(v).slice(0, 10) >= s.today,
      );
    const r = find(s, cmd.id)!;
    if (cmd.do === "move") return !reopens(kind!.name, r.stage, kind!.d.moves![cmd.by]!.to);
    return Object.keys(cmd.with).every((f) => {
      const { d, ty } = kind!.fields[f]!;
      const agreed = ["num", "money", "date"].includes(ty.t) && d.need && !d.start;
      return !agreed || r.f[f] == null;
    });
  };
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

  /** `quiet` judges no single situation. `bare` judges no step either: it only finds what can come about. */
  function explore(sl: Slice, cap: number, starts?: Start[], quiet = false, bare = false) {
    const nodes: Nd[] = [],
      index = new Map<string, number>(),
      twins = new Map<string, number>(),
      outlines = new Set<string>(),
      fresh: number[] = [],
      stale: number[] = [],
      novel: number[] = [],
      traitIds = new Map<string, number>(),
      paired = new Uint8Array(MOST_TRAITS * MOST_TRAITS),
      x0 = starts ?? [{ s: empty(c, TODAY), pre: [] }],
      pre = new Map<number, string[]>();
    const days = sl.ticks ? Math.max(lim.ticks, daysToPass(c, sl)) : 0;
    out.days = Math.max(out.days, days);
    const figs = Object.entries(bare ? {} : c.figures).filter(([, f]) =>
      allReads(c, f.node, "").every((r) => !r.kind || sl.kinds.includes(r.kind)),
    );
    const tms = terms.filter(
        (t) => !bare && sl.kinds.includes(t.node.kind) && (!t.kind || sl.kinds.includes(t.kind)),
      ),
      dts = dated.filter((t) => sl.kinds.includes(t.node.kind));
    const trail = (i: number, last?: string) => {
      const o = last ? [last] : [];
      let j = i;
      for (; nodes[j]?.cmd; j = nodes[j]!.prev)
        o.unshift(say(c, nodes[nodes[j]!.prev]!.s, nodes[j]!.cmd!));
      return [...(pre.get(j) ?? []), ...o];
    };
    const played = (i: number): Played[] => {
      const cmds: Played[] = [];
      for (let j = i; nodes[j]?.cmd; j = nodes[j]!.prev) cmds.unshift(nodes[j]!.cmd!);
      return cmds;
    };
    const path = (i: number): Cmd[] | undefined => {
      const cmds: Cmd[] = [];
      let j = i;
      for (; nodes[j]?.cmd; j = nodes[j]!.prev) {
        const cmd = nodes[j]!.cmd!;
        if (cmd.do !== "day") cmds.unshift(cmd);
      }
      return pre.get(j)?.length ? undefined : cmds;
    };
    const amounts = (s: State) => {
      const x = cx(c, s, "owner");
      return tms.map((t) =>
        t.kind
          ? Object.fromEntries(s.by[t.kind]!.map((r) => [r.id, run(x, t.node, r)]))
          : t.node.on
            ? months(x, t.node)
            : { all: run(x, t.node) },
      );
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
          from: [],
          onward: [],
          back: [],
          expanded: false,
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
      if (!pre.has(i)) pre.set(i, x.pre);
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
      // The cap is on look-alikes; what is new is followed for longer.
      nodes.length < (ni < novel.length ? 4 * cap : fi < fresh.length ? 2 * cap : cap);
      turns++
    ) {
      const isOver = nodes.length >= cap;
      if (turns % 16 === 15 && si < stale.length && !isOver) at = stale[si++]!;
      else if (ni < novel.length) at = novel[ni++]!;
      else at = fi < fresh.length ? fresh[fi++]! : stale[si++]!;
      const n = nodes[at],
        was = amounts(n!.s),
        xb = cx(c, n!.s, "owner"),
        figWas = figs
          .filter(([f]) => !moved.has(f))
          .map(([f, g]) => [f, J(run(xb, g.node))] as const);
      n!.expanded = true;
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
        const link = (to: number) => {
          if (to === at) return;
          nodes[to]![cmd.do === "reverse" ? "back" : "from"].push(at);
          if (goesOnward(n!.s, cmd)) nodes[to]!.onward.push(at);
        };
        const undone = n!.undos + Number(cmd.do === "reverse");
        if (bare) return link(visit(a.state, at, cmd, n!.depth + 1, n!.ticks, undone));
        const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
        used.add(cmd.do === "move" ? `${kind}.${cmd.by}` : `${kind}.${cmd.do}`);
        if (cmd.do === "add")
          for (const f of Object.values(c.kinds[kind]!.fields))
            if (f.ty.t === "choice" && sl.live[kind]!.has(f.name))
              used.add(`${kind}.${f.name}=${a.wrote[0]!.f[f.name]}`);
        const label = () => trail(at, say(c, n!.s, cmd));
        const now = amounts(a.state),
          posting = c.kinds[kind]!.d.posted;
        tms.forEach((t, i) => {
          if (posting && t.node.kind === kind) {
            out.exercised.posted++;
            return;
          }
          for (const [k, v] of Object.entries(was[i]!)) {
            const w = now[i]![k];
            if (J(v) !== J(w ?? 0) && !(isEmpty(v) && (w === undefined || isEmpty(w))))
              return report(
                "posted",
                t.at,
                `It goes from ${J(v)} to ${J(w)} in the smallest unit, and nothing was added or reversed.`,
                label,
              );
          }
        });
        const xa = cx(c, a.state, "owner");
        for (const [f, v] of figWas)
          if (!moved.has(f) && J(run(xa, c.figures[f]!.node)) !== v) moved.add(f);
        waitsOnNobody(sl, xb, n!.s, xa, a.state, cmd, label);
        if (cmd.do === "move" && !reopens(kind, find(n!.s, cmd.id)!.stage, a.wrote[0]!.stage))
          pastPeriods(sl, n!.s, a.state, kind, cmd);
        if (cmd.do === "add") {
          const probe = `${kind}/${Object.values(c.kinds[kind]!.fields)
            .filter((f) => f.ty.t === "choice")
            .map((f) => a.wrote[0]!.f[f.name])
            .join()}`;
          if (posting && !alikeTried.has(probe)) {
            const twin: Cmd = cmd,
              b = decide(a.state, OWNER, twin);
            if ("ok" in b)
              report(
                "alike",
                `kinds.${kind}.same`,
                "A second one just like it is taken without a question, so one real event entered by two people counts twice.",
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
          }
        }
        link(visit(a.state, at, cmd, n!.depth + 1, n!.ticks, undone));
      };
      for (const cmd of commands(c, n!.s, sl)) {
        if (cmd.do === "reverse" && n!.undos >= lim.undos) continue;
        try1(cmd);
      }
      if (sl.ticks && n!.ticks < days) {
        const to = nextDay(n!.s, sl);
        if (to) {
          const s2 = { ...n!.s, today: to },
            now = amounts(s2);
          tms.forEach((t, i) => {
            if (J(was[i]) !== J(now[i]))
              report(
                "posted",
                t.at,
                `It goes from ${J(was[i])} to ${J(now[i])} because a day passed.`,
                () => trail(at, `The day is now ${to}`),
              );
          });
          const j = visit(s2, at, { do: "day", to }, n!.depth + 1, n!.ticks + 1, n!.undos);
          if (j !== at) {
            nodes[j]!.from.push(at);
            nodes[j]!.onward.push(at);
          }
        }
      }
    }
    const full = ni >= novel.length && fi >= fresh.length && si >= stale.length;
    return {
      nodes,
      trail,
      path,
      played,
      full,
      sl,
      index,
      outlines: outlines.size,
      novel,
      pairsLeft: novel.length - ni,
      outlinesLeft: novel.length - ni + fresh.length - fi,
      left: stale.length - si,
    };
  }
  const kindOfRule = (cmd: Cmd) => (cmd.do === "add" ? cmd.kind : kindOfId(cmd.id));

  /** Backwards from every state where a record is done. What is left is tried again, one record at a time, with more room. */
  function finishing(e: ReturnType<typeof explore>, law: Law, starts?: number) {
    const onward = law === "forward";
    const { nodes, sl } = e,
      ids = new Map<string, Set<number>>(),
      left = new Map<string, number[]>();
    nodes.forEach((n, i) => {
      const open = new Set(unfinished(c, n.s, sl.kinds).map((r) => r.id));
      for (const k of sl.kinds)
        if (c.kinds[k]!.done)
          for (const r of n.s.by[k]!) {
            if (!ids.has(r.id)) ids.set(r.id, new Set());
            if (!open.has(r.id)) ids.get(r.id)!.add(i);
            else if (n.expanded || (starts !== undefined && i < starts)) {
              if (!left.has(r.id)) left.set(r.id, []);
              left.get(r.id)!.push(i);
              out.exercised[law]++;
            }
          }
    });
    let searches = 0;
    let trusted = 0;
    const tried = new Map<string, number>(),
      known = new Set<string>(),
      local = (s: State, id: string) =>
        id + likeness(c, s, sl, around(s, id)) + (sl.ticks ? s.today : "");
    for (const [id, open] of left) {
      const good = ids.get(id)!,
        spread = (from: number[]) => {
          const q = [...from];
          while (q.length)
            for (const p of nodes[q.pop()!]![onward ? "onward" : "from"])
              if (!good.has(p) && find(nodes[p]!.s, id)) {
                good.add(p);
                q.push(p);
              }
        };
      spread([...good]);
      let stops = 0;
      const stuckAt = new Set<string>();
      for (const i of open) {
        if (good.has(i) || (starts !== undefined && i >= starts)) continue;
        const rec = find(nodes[i]!.s, id)!;
        const where = `kinds.${rec.kind}${rec.stage ? `.stages.${rec.stage}` : ".done"}`;
        if (stuckAt.has(where)) continue;
        if (onward && seenFault.has("finish" + where)) break;
        if (isSpent()) {
          out.unchecked.push(
            `${LAWS[law]}: too much to search, so there are situations of ${kindOfId(id)} left to try`,
          );
          return;
        }
        const o = id + outline(c, nodes[i]!.s, sl),
          t = tried.get(o) ?? 0;
        if (t >= 12 && starts === undefined) {
          trusted++;
          continue;
        }
        const lk = local(nodes[i]!.s, id);
        if (known.has(lk)) {
          good.add(i);
          spread([i]);
          continue;
        }
        tried.set(o, t + 1);
        searches++;
        const r = reach(
          nodes[i]!.s,
          id,
          sl,
          (k) => {
            const j = e.index.get(k);
            return j !== undefined && good.has(j);
          },
          onward,
        );
        if (r === "yes") {
          known.add(lk);
          good.add(i);
          spread([i]);
        } else if (r === "no") {
          report(
            law,
            where,
            `${id}${rec.stage ? ` at "${rec.stage}"` : ""} is not done, and ${
              onward
                ? "it can only be finished by rewriting what was agreed, dating something back or reopening it"
                : "no order of steps we tried finishes it"
            }.`,
            () => e.trail(i),
            { id, cmds: () => e.played(i) },
          );
          // The same record can be stuck at another step for a reason of its own.
          stuckAt.add(where);
        } else {
          out.unchecked.push(
            `${LAWS[law]}: a search from one state of ${kindOfId(id)} hit its limit`,
          );
          // Another situation may be quicker to settle; a few that are not say enough.
          if (++stops >= MOST_STOPS) break;
        }
      }
    }
    out.trusted += trusted;
    ms.deepSearches = (ms.deepSearches ?? 0) + searches;
  }
  const parts = (n: Node): Node[] => (n.op === "and" ? [...parts(n.a), ...parts(n.b)] : [n]);
  // What can change whether a record is done: directly, and by way of the rules that could refuse those changes.
  type Sway = Map<string, "self" | "any">;
  const sways = new Map<string, { near: Sway; far: Sway }>();
  const sway = (kind: string) => {
    let v = sways.get(kind);
    if (v) return v;
    const near: Sway = new Map(),
      { all, when } = checksOf(c);
    for (const r of allReads(c, c.kinds[kind]!.done!, kind))
      if (r.kind) {
        const k = `${r.kind}.${r.name}`;
        if (r.steps.length || !near.has(k)) near.set(k, r.steps.length ? "any" : "self");
      }
    const far: Sway = new Map(near),
      q = [...near.keys()];
    while (q.length) {
      const key = q.pop()!,
        k = key.slice(0, key.indexOf(".")),
        name = key.slice(k.length + 1),
        ck = c.kinds[k],
        hit = new Set((when.get(key) ?? []).map((w) => w.check));
      if (
        name === "stage" ||
        Object.keys(ck!.d.moves ?? {}).some((m) => filledBy(ck!, m).includes(name))
      )
        for (const w of when.get(`${k}.stage`) ?? []) hit.add(w.check);
      if (far.get(key) === "any") {
        for (const ch of all) if (ch.kind === k) hit.add(ch);
        for (const f of Object.keys(ck!.fields))
          for (const w of when.get(`${k}.${f}`) ?? []) hit.add(w.check);
        for (const f of Object.values(ck!.fields))
          if (f.ty.t === "link" && f.d.need && far.get(`${f.ty.to}.#`) !== "any") {
            far.set(`${f.ty.to}.#`, "any");
            q.push(`${f.ty.to}.#`);
          }
      }
      for (const ch of hit)
        for (const r of ch.reads)
          if (r.kind) {
            const w = `${r.kind}.${r.name}`;
            if (far.get(w) !== "any") {
              far.set(w, "any");
              q.push(w);
            }
          }
    }
    sways.set(kind, (v = { near, far }));
    return v;
  };
  const matters = (cmd: Cmd, m: Sway, s: State, near: Set<string>, id: string): boolean => {
    if (cmd.do === "reverse") return false;
    const k = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
    const lacks = (r: Rec) => (c.kinds[r.kind]!.d.posted ? [] : blanks(c.kinds[r.kind]!, r));
    // Nothing about a record can change while something it needs is empty.
    if (cmd.do === "edit" && lacks(find(s, cmd.id)!).some((f) => f.name in cmd.with)) return true;
    if (
      cmd.do === "add" &&
      [...near].some((n) => lacks(find(s, n)!).some((f) => f.ty.t === "link" && f.ty.to === k))
    )
      return true;
    if (cmd.do === "add") {
      for (const [key, v] of m) if (v === "any" && key.startsWith(k + ".")) return true;
      return false;
    }
    return [...(cmd.do === "move" ? ["stage"] : []), ...Object.keys(cmd.with ?? {})].some((f) => {
      const v = m.get(`${k}.${f}`);
      return v === "any" || (v === "self" && cmd.id === id);
    });
  };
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
  /** This record, or one that links to it. */
  const hangsOn = (cmd: Cmd, s: State, id: string): boolean =>
    cmd.do === "add"
      ? Object.values(cmd.with).includes(id)
      : cmd.id === id || Object.values(find(s, cmd.id)!.f).includes(id);
  /** A record held here by one it links to may be moved to a new one, when nothing else there is free to take it. */
  const mayTakeIn = (kind: string, s: State, near: Set<string>) =>
    s.by[kind]!.filter((r) => !r.undone).length < 2 &&
    [...near].some((id) =>
      Object.values(c.kinds[kindOfId(id)]!.fields).some(
        (f) => f.ty.t === "link" && f.ty.to === kind && !f.d.part && find(s, id)!.f[f.name] != null,
      ),
    );
  const touches = (cmd: Cmd, s: State, near: Set<string>): boolean => {
    if (cmd.do !== "add") return near.has(cmd.id);
    const links = Object.values(c.kinds[cmd.kind]!.fields)
      .filter((f) => f.ty.t === "link")
      .map((f) => cmd.with[f.name])
      .filter(Boolean);
    return links.length
      ? links.some((l) => near.has(l as string))
      : !s.by[cmd.kind]!.some((r) => !r.undone) || mayTakeIn(cmd.kind, s, near);
  };
  /** Can this one record still be finished? Reversing something that truly happened is not a way to finish.
   *  First with every rule ignored: if even that fails, nothing can. Then for real, using only commands that could matter. */
  function reach(
    s: State,
    id: string,
    sl: Slice,
    known: (like: string) => boolean,
    onward = false,
  ): "yes" | "no" | "cut" {
    const m = sway(kindOfId(id));
    sl = {
      ...sl,
      answers: choicesThatDiffer(c),
      limit: Object.fromEntries(sl.kinds.map((k) => [k, Math.max(sl.limit[k]!, s.by[k]!.length)])),
    }; // room for two more, counted from what is already there
    if (seek(s, id, sl, m.near, true, () => false, onward) === "no") return "no";
    // First with this record and what hangs on it alone, and nobody new, then with everything else that could matter.
    const named = sl.people.filter((who) =>
      Object.values(s.by)
        .flat()
        .some((r) =>
          Object.values(r.f).some((v) => v === who || (Array.isArray(v) && v.includes(who))),
        ),
    );
    const few = { ...sl, people: named.length ? named : sl.people.slice(0, 1) };
    const alone = seek(s, id, few, m.far, false, known, onward, true);
    if (alone === "yes") return "yes";
    const wide = seek(s, id, few, m.far, false, known, onward);
    if (wide === "yes" || isSpent()) return wide;
    const without = wide === "cut" && alone === "no" ? "no" : wide;
    if (few.people.length === sl.people.length) return without;
    // Then with somebody new, who may be the one it takes. If that is too much to go through, what was gone through stands.
    const withNew = seek(s, id, sl, m.far, false, known, onward, true);
    if (withNew === "yes") return "yes";
    const all = seek(s, id, sl, m.far, false, known, onward);
    return all === "cut" ? without : all;
  }
  function seek(
    s: State,
    id: string,
    sl: Slice,
    m: Sway,
    loose: boolean,
    known: (like: string) => boolean,
    onward: boolean,
    alone = false,
  ): "yes" | "no" | "cut" {
    const kind = c.kinds[kindOfId(id)],
      ps = parts(kind!.done!),
      stages = new Set<string>();
    const seen = new Set([likeness(c, s, sl)]),
      q: { s: State; d: number }[][] = [[{ s, d: 0 }]];
    let n = 0;
    for (;;) {
      const b = q.findIndex((x) => x?.length);
      if (b < 0) return "no";
      const { s: a, d } = q[b]!.shift()!;
      const near = around(a, id),
        nexts: State[] = commands(c, a, sl, 2).flatMap((cmd) => {
          if (!matters(cmd, m, a, near, id) || !touches(cmd, a, near)) return [];
          // In a cut, a step may only help if every rule the whole company asks about it is in there.
          if (finishAsk && !actsOf(cmd).every((act) => finishAsk.cut.cone.acts.has(act))) return [];
          if (onward && !goesOnward(a, cmd)) return [];
          if (alone && !hangsOn(cmd, a, id)) return [];
          if (loose) {
            const r = draft(c, a, OWNER, cmd);
            return "now" in r ? [put(r.s1, r.now, !r.was)] : [];
          }
          const r = act(a, cmd);
          return "ok" in r && r.wrote.length ? [r.state] : [];
        });
      const day = d < 6 && sl.ticks && nextDay(a, sl);
      if (day) nexts.push({ ...a, today: day });
      for (const t of nexts) {
        const r = find(t, id)!,
          x = cx(c, t, "owner");
        if (r.undone) continue;
        if (isDone(x, kind!, r)) return "yes";
        const k = likeness(c, t, sl);
        if (seen.has(k)) continue;
        if (known(k)) return "yes";
        seen.add(k);
        const step =
            r.stage +
            Object.values(t.by)
              .map((rs) => rs.map((y) => y.stage))
              .join("|"),
          fresh = !stages.has(step);
        stages.add(step);
        const at = 3 * ps.filter((p) => run(x, p, r) !== true).length + d + 1 + (fresh ? 0 : 2);
        (q[at] ??= []).push({ s: t, d: d + 1 });
        searchLeft--;
        if (++n > (loose ? 300 : alone ? 2000 : lim.deep)) return "cut";
      }
      if (isSpent()) return "cut";
    }
  }

  /** Looks for a way to make a move nobody has made yet, then hands the state after it back to the explorer. */
  function unlock(e: ReturnType<typeof explore>): Start[] {
    const { nodes, sl } = e,
      out2: Start[] = [];
    for (const k of sl.kinds)
      for (const [m, d] of Object.entries(c.kinds[k]!.d.moves ?? {})) {
        if (used.has(`${k}.${m}`)) continue;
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
    return out2;
  }

  if (finishAsk) return answerFinish(finishAsk);
  // 1. Every law except the readers', world by world.
  let t = performance.now();
  const touched = opts.touched;
  const offered = slices(c, lim.room)
      .filter((sl) => !touched || sl.kinds.some((kind) => touched.kinds.has(kind)))
      .map((sl) => ({ ...(opts.next ? readyFor(opts.next, sl) : sl), leftOut })),
    sls: Slice[] = [],
    done: ReturnType<typeof explore>[] = [];
  const each = Math.ceil(lim.states / Math.max(1, offered.filter((sl) => !sl.whole).length));
  const goneThrough = new Set<string>();
  for (const sl of offered) {
    if (goneThrough.has(sl.kinds.join())) continue;
    opts.onStep?.(
      `Trying what people could do with ${sl.kinds.join(", ").replaceAll("_", " ")}: ${grouped(out.states)} situations so far`,
    );
    // What a try at everything at once left out is left out only until the split worlds are tried.
    const said = out.unchecked.length;
    const e = explore(sl, sl.whole ? Math.ceil(each / 4) : each);
    if (sl.whole) {
      if (e.outlinesLeft) {
        out.unchecked.length = said;
        continue;
      }
      goneThrough.add(sl.kinds.join());
    }
    sls.push(sl);
    done.push(e);
    for (let i = 0, last = e; i < 4; i++) {
      const starts = unlock(last);
      if (!starts.length) break;
      done.push((last = explore(sl, Math.ceil(each / 4), starts)));
      if (last.outlinesLeft && !e.outlinesLeft)
        leftOut(
          `${grouped(last.outlinesLeft)} combinations of ${sl.kinds.join(", ").replaceAll("_", " ")} that follow a step only reached late`,
        );
    }
    if (e.outlinesLeft) {
      cut = true;
      out.unchecked.push(
        `Too much can happen with ${sl.kinds.join(", ").replaceAll("_", " ")} to try it all: ${grouped(e.outlinesLeft)} combinations of records, steps, choices and blanks were found and never followed`,
      );
    }
    out.worlds.push({
      name: sl.name,
      states: e.nodes.length,
      whole: e.full,
      outlines: e.outlines,
      outlinesLeft: e.outlinesLeft,
      statesLeft: e.left,
    });
  }
  const wide = new Set(beyond(c, sls));
  for (const what of shortOf(c, sls)) leftOut(what);
  out.together = Math.max(0, ...sls.flatMap((sl) => Object.values(sl.limit)));
  ms.explore = performance.now() - t;
  t = performance.now();
  opts.onStep?.("Making sure everything that starts can be finished");
  // Every world gets a fair part of what is left to search, so a large one can't use up the others'.
  const laws = (["finish", "forward"] as const).flatMap((law) => done.map((e) => ({ law, e })));
  for (const [i, { law, e }] of laws.entries()) {
    searchFloor = searchLeft - Math.ceil(searchLeft / (laws.length - i));
    finishing(e, law);
  }
  finishInCuts([...wide]);
  ms.finish = performance.now() - t;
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
  const dead: [string, string][] = [];
  /** Moves no new record can make. They may be the way out for the ones live now, so those are asked first. */
  const forLive: [string, string][] = [];
  for (const k of Object.values(c.kinds)) {
    if (touched && !touched.places.has(`kinds.${k.name}`)) continue;
    if (!sls.some((s) => s.kinds.includes(k.name))) continue;
    if (!used.has(`${k.name}.add`)) {
      dead.push([`kinds.${k.name}`, `No ${k.name} can ever be added.`]);
      continue;
    }
    for (const m of Object.keys(k.d.moves ?? {}))
      if (!used.has(`${k.name}.${m}`) && opts.before) forLive.push([k.name, m]);
      else if (!used.has(`${k.name}.${m}`))
        dead.push([`kinds.${k.name}.moves.${m}`, `"${m}" can never happen.`]);
    if (k.d.posted)
      for (const f of Object.values(k.fields))
        if (f.ty.t === "choice" && sls.some((s) => s.live[k.name]?.has(f.name)))
          for (const o of f.ty.of)
            if (!used.has(`${k.name}.${f.name}=${o}`))
              dead.push([
                `kinds.${k.name}.fields.${f.name}`,
                `Nothing with ${f.name} "${o}" can ever be recorded.`,
              ]);
    for (const [r, name] of [
      ...k.rules.map((r) => [r.name, r.name]),
      ...(k.unique ? [["unique", "unique"]] : []),
      ...(k.apart ? [["apart", "apart"]] : []),
    ])
      if (!bit.has(`${k.name}.${r}`))
        dead.push([
          `kinds.${k.name}.${name === "unique" || name === "apart" ? name : `rules.${name}`}`,
          `It never refused anything we tried. Add an example where it does.`,
        ]);
  }
  for (const f of Object.keys(c.figures))
    if (!moved.has(f) && (!touched || touched.places.has(`figures.${f}`)))
      dead.push([
        `figures.${f}`,
        "Nothing we tried changes it. Add an example where it isn't zero.",
      ]);
  out.exercised.dead += used.size;
  for (const [at, why] of dead)
    if (cut)
      out.unchecked.push(`${LAWS.dead}: ${at} was never seen working before the world was cut`);
    else report("dead", at, why, () => []);
  out.notices = [...new Set(out.notices)];
  /** Hidden records that decide whether a shown one is shown: its access was written that way. */
  const heldUp = (role: string, s: State, see: (r: Rec) => boolean): Set<string> => {
    const out = new Set<string>();
    for (const [kind, rs] of Object.entries(s.by)) {
      const k = c.kinds[kind]!;
      const g = grantOf(c, role, kind);
      if (!g?.see && !k.follows.length) continue;
      const paths = g?.see && !k.part ? allReads(c, g.see, kind).filter((r) => r.steps.length) : [];
      for (const r of rs) {
        if (!see(r)) continue;
        for (const read of paths) follow(s, r, read.steps, out);
        for (const f of k.follows) if (typeof r.f[f] === "string") out.add(r.f[f]);
      }
    }
    return out;
  };
  const roleWorlds = Object.values(c.roles).reduce(
    (n, grants) => n + 1 + Object.values(grants).filter((g) => g.see).length,
    0,
  );
  // 4. What each role sees and is told, against a world where the hidden records don't exist.
  for (const role of opts.withoutRoles ? [] : Object.keys(c.roles)) {
    const own = Object.entries(c.roles[role]!),
      who: Who = { id: "ana", owner: false, roles: [role] };
    const extra = own.flatMap(([k, g]) => [
      ...(g.see ? [{ node: g.see, kind: k }] : []),
      ...(g.show
        ? [...g.show]
            .filter((v) => c.kinds[k]!.values[v])
            .map((v) => ({ node: c.kinds[k]!.values[v]!.node, kind: k }))
        : []),
    ]);
    const ks = closure(c, [
      ...own.map(([k]) => k),
      ...extra.flatMap((x) => allReads(c, x.node, x.kind).map((r) => r.kind)).filter(Boolean),
    ]);
    if (touched && !ks.some((kind) => touched.kinds.has(kind))) continue;
    opts.onStep?.(`Checking what ${role.replaceAll("_", " ")} can see and is told`);
    const sl = slice(c, role, ks, extra, own.some(([, g]) => g.see) ? ["ana", "ben"] : ["ana"], 0);
    for (const k of ks) sl.limit[k] = 1;
    for (const x of extra)
      for (const r of allReads(c, x.node, x.kind)) sl.live[r.kind]?.add(r.name);
    for (const [k, g] of own)
      for (const f of g.full) {
        const h = hiddenKinds(role, c.kinds[k]!.values[f]!.node, k);
        if (h) notice(`${role} will see ${k}.${f}, worked out from ${h} they can't open`);
      }
    for (const [k, g] of own)
      for (const f of g.show ?? []) {
        const v = c.kinds[k]!.values[f];
        const h = v && !g.full.has(f) && hiddenKinds(role, v.node, k);
        if (h)
          notice(
            `${role} will see ${k}.${f} counting only the ${h} they can open, so an owner's may differ`,
          );
      }
    for (const [k, g] of own) {
      const from = g.see
        ? [
            ...new Set(
              allReads(c, g.see, k)
                .filter((r) => r.steps.length)
                .map((r) => r.kind),
            ),
          ].filter((x) => !grantOf(c, role, x) || grantOf(c, role, x)!.see)
        : [];
      if (from.length)
        notice(
          `Which ${k} ${role} can open depends on ${from.join(", ")} they may not be able to open`,
        );
    }
    // Every rule this role can run into that also reads something it can't open. Each can leak one yes or no.
    const tells = new Set<string>(),
      { when } = checksOf(c);
    for (const [k, g] of own)
      for (const [step, rs] of Object.entries(c.kinds[k]!.only))
        if (g.do.has(step))
          for (const r of rs)
            if (
              r.reads.some(
                (x) =>
                  x.name !== "today" &&
                  (!grantOf(c, role, x.kind) || grantOf(c, role, x.kind)!.see),
              )
            )
              tells.add(`${k}.${r.name}`);
    for (const [key, ws] of when) {
      const [k, f] = key.split("."),
        g = grantOf(c, role, k!);
      if (!g) continue;
      const acts = [...g.do].filter(
        (a) =>
          a === "add" ||
          a === "reverse" ||
          (a === "edit" ? f !== "stage" : f === "stage" || filledBy(c.kinds[k!]!, a!).includes(f!)),
      );
      if (acts.length)
        for (const w of ws)
          if (
            w.check.reads.some(
              (r) =>
                r.kind &&
                (!grantOf(c, role, r.kind) ||
                  grantOf(c, role, r.kind)!.see ||
                  (grantOf(c, role, r.kind)!.show &&
                    !isPart(r.kind) &&
                    !grantOf(c, role, r.kind)!.show!.has(r.name))),
            )
          )
            tells.add(`${w.check.kind}.${w.check.name}`);
    }
    if (tells.size)
      notice(
        `A refusal can tell ${role} one yes or no about records they can't open: ${[...tells].join(", ")}`,
      );
    for (const l of c.lists)
      if (
        l.where &&
        listOpen(c, who, l) &&
        hiddenKinds(role, l.where, l.kind) &&
        standsOnFull(c, who, l.where, l.kind)
      )
        notice(
          `${role}'s list ${l.id} is filtered by something worked out from ${hiddenKinds(role, l.where, l.kind)} they can't open`,
        );
    // One of everything first, then two of each kind the role sees only some of: one theirs, one hidden.
    sl.leftOut = leftOut;
    const worlds = [
      sl,
      ...own.filter(([, g]) => g.see).map(([k]) => ({ ...sl, limit: { ...sl.limit, [k]: 2 } })),
    ];
    for (const w of worlds) {
      const e = explore(
        w,
        Math.max(600, Math.ceil(lim.states / 10 / worlds.length)),
        undefined,
        true,
      );
      // What is new comes first, so running out of time costs look-alikes before anything else.
      const isNovel = new Set(e.novel);
      const order = [
        ...e.novel.map((i) => e.nodes[i]!),
        ...e.nodes.filter((_, i) => !isNovel.has(i)),
      ];
      if (e.outlinesLeft)
        leftOut(
          `${grouped(e.outlinesLeft)} combinations were found and never followed for what ${role.replaceAll("_", " ")} can see`,
        );
      const most = Math.ceil(lim.looks / roleWorlds);
      if (order.length > most)
        leftOut(
          `${grouped(order.length - most)} situations were found and not looked at through the eyes of ${role.replaceAll("_", " ")}`,
        );
      for (const n of order.slice(0, most)) {
        const see = seer(c, n.s, who)!;
        const holds = heldUp(role, n.s, see);
        const bare: State = {
          ...n.s,
          by: Object.fromEntries(
            Object.entries(n.s.by).map(([k, rs]) => [
              k,
              rs.filter((r) => see(r) || holds.has(r.id)),
            ]),
          ),
        };
        if (Object.entries(bare.by).every(([k, rs]) => rs.length === n.s.by[k]!.length)) continue;
        out.exercised.hidden++;
        const steps = () => e.trail(e.nodes.indexOf(n));
        const a = view(n.s, who),
          b = view(bare, who);
        const whole = (f: string) => standsOnFull(c, who, c.figures[f]!.node, "");
        for (const f of Object.keys(a.figures))
          if (whole(f)) {
            /* worked out in full for this role, and on the card above */
          } else if (J(a.figures[f]) !== J(b.figures[f]) || J(a.months[f]) !== J(b.months[f]))
            report(
              "hidden",
              `figures.${f}`,
              `${role} can't open some records, but they change it from ${J(b.figures[f])} to ${J(a.figures[f])}.`,
              steps,
            );
        for (const [k, rs] of Object.entries(a.records)) {
          if (J(rs.map((r) => r.id)) !== J(b.records[k]!.map((r) => r.id))) {
            report(
              "hidden",
              `roles.${role}.${k}.see`,
              `Which ${k} ${role} sees depends on records they can't open.`,
              steps,
            );
            continue;
          }
          rs.forEach((r, i) => {
            for (const f of Object.keys(r))
              if (J(r[f]) !== J(b.records[k]![i]![f])) {
                const v = c.kinds[k]!.values[f];
                if (v && (grantOf(c, role, k)?.full.has(f) || standsOnFull(c, who, v.node, k))) {
                  /* worked out in full for this role, and on the card above */
                } else
                  report(
                    "hidden",
                    `kinds.${k}.${f}`,
                    `${role} sees it change from ${J(b.records[k]![i]![f])} to ${J(r[f])} because of a record they can't open.`,
                    steps,
                  );
              }
          });
        }
        for (const l of Object.keys(a.lists))
          if (a.lists[l]!.count !== b.lists[l]!.count) {
            const d = c.lists.find((q) => q.id === l)!;
            if (!(d.where && standsOnFull(c, who, d.where, d.kind)))
              report(
                "hidden",
                `screens.${l}`,
                `${role} counts ${a.lists[l]!.count}, but can open only ${b.lists[l]!.count}.`,
                steps,
              );
          }
        for (const cmd of commands(c, n.s, w, 1)) {
          const k = kindOfRule(cmd),
            g = grantOf(c, role, k);
          if (!g || (cmd.do !== "add" && !see(find(n.s, cmd.id)!))) continue;
          const p = decide(n.s, who, cmd);
          if ("no" in p && p.rule === "role") continue;
          const q = decide(bare, who, cmd);
          const cls = (x: Answer) => ("ok" in x ? "ok" : "ask" in x ? "ask " + x.ask : x.no);
          if ("ok" in p && "ok" in q) {
            const made = p.wrote[0]!;
            const eye = eyes(c, p.state, who);
            for (const f of Object.values(c.kinds[k]!.fields)) {
              const [mine, theirs] = [made.f[f.name], q.wrote[0]!.f[f.name]];
              if (f.name in ("with" in cmd ? (cmd.with ?? {}) : {}) || J(mine) === J(theirs))
                continue;
              if (fieldFor(eye, made, f.name) === undefined) continue;
              report(
                "told",
                `roles.${role}.${k}.${f.name}`,
                `The app fills in ${f.name} as ${J(mine)} for ${role}, and would fill in ${J(theirs)} if the hidden records didn't exist.`,
                () => [...steps(), say(c, n.s, cmd)],
              );
            }
          }
          if (cls(p) === cls(q)) continue;
          out.exercised.told++;
          const hides = (q: Answer) => "no" in q && q.rule === "hidden";
          if ((hides(p) && "ok" in q) || ("ok" in p && hides(q))) {
            // The refusal itself names no rule, so the owner's answer to the same request does.
            const x = decide(hides(p) ? n.s : bare, OWNER, cmd) as { rule?: string; at?: string };
            if (!tells.has(`${x.at}.${x.rule}`))
              report(
                "told",
                `roles.${role}.${k}`,
                `A refusal by ${x.at}.${x.rule} rests on hidden records and is not on the card.`,
                () => [...steps(), say(c, n.s, cmd)],
              );
          } else if (!("no" in p && "no" in q && (hides(p) || hides(q))))
            report(
              "told",
              `roles.${role}.${k}`,
              `${role} is answered "${cls(p)}", and would be answered "${cls(q)}" if the hidden records didn't exist.`,
              () => [...steps(), say(c, n.s, cmd)],
            );
        }
      }
    }
  }
  function answerFinish({ cut, cap }: FinishAsk): FinishAnswer {
    const base = slice(c, "finishing", cut.kinds);
    const ticks = cut.cone.vars.has("today");
    const unread = new Set<string>();
    let [states, combos, alike, most] = [0, 0, 0, 0];
    const whole = explore(
      { ...base, live: cut.live, ticks, leftOut },
      Math.ceil(cap / 4),
      undefined,
      true,
      true,
    );
    const limits = whole.outlinesLeft ? severals(base) : [base.limit];
    for (const limit of limits) {
      const sl: Slice = { ...base, limit, live: cut.live, ticks, leftOut };
      const e = explore(sl, cap, undefined, true, true);
      states += e.nodes.length;
      combos += e.outlinesLeft;
      alike += e.left;
      most = Math.max(most, ...Object.values(limit));
      for (const law of ["finish", "forward"] as const) {
        searchFloor = searchLeft - Math.ceil(lim.search / (2 * limits.length));
        finishing(e, law);
      }
    }
    if (limits.length > 1) unread.add("several of each kind were never tried at the same time");
    return {
      suspects,
      unchecked: [
        ...out.unchecked,
        ...[...unread].map((what) => `Not everything was tried: ${what}.`),
      ],
      states,
      combos,
      alike,
      most,
    };
  }
  /** Plays what was done in a cut in the whole company, filling in what the cut left out. */
  function replay(
    cmds: ReadonlyArray<Played>,
  ): { s: State; steps: string[] } | { refused: Cmd; by: Answer } {
    let s = empty(c, TODAY);
    const steps: string[] = [];
    for (const asked of cmds) {
      const cmd = asked.do === "day" ? asked : filledIn(s, asked);
      steps.push(say(c, s, cmd));
      if (cmd.do === "day") {
        s = Object.assign({}, s, { today: cmd.to });
        continue;
      }
      const a = act(s, cmd);
      if (!("ok" in a)) return { refused: cmd, by: a };
      s = a.state;
    }
    return { s, steps };
  }
  function filledIn(s: State, asked: Cmd): Cmd {
    if (asked.do === "reverse") return asked;
    const given: Record<string, unknown> = {};
    const cmd = () => ({ ...asked, with: { ...asked.with, ...given } }) as Cmd;
    const k = c.kinds[kindOfRule(asked)]!;
    for (;;) {
      const a = act(s, cmd());
      if (!("no" in a) || a.rule !== "needs" || !a.field || a.field in given) return cmd();
      const f = k.fields[a.field]!;
      given[a.field] =
        f.ty.t === "link"
          ? s.by[f.ty.to]?.find((r) => !r.undone)?.id
          : plainValue(f, k.name, (s.n[k.name] ?? 0) + 1, ["ana"], s.today);
    }
  }
  /** What a cut has to hold as well, once the whole company refused something it allowed. */
  function missingFrom(refused: Cmd, by: Answer): { checks?: string[]; vars?: string[] } {
    if (!("no" in by)) return {};
    const kind = kindOfRule(refused);
    const step = refused.do === "move" ? refused.by : refused.do;
    if (by.rule === "locked") return { vars: lockVars(c, kind) };
    if (by.rule === "from") return { vars: [`${kind}.stage`] };
    if (!by.at) return {};
    const isAtStep = by.at === kind && c.kinds[kind]!.only[step]?.some((x) => x.name === by.rule);
    return { checks: [isAtStep ? `${kind}.${step}?` : `${by.at}.${by.rule}`] };
  }
  /** Kinds that other kinds' rules can stop, each in a cut that holds all of those. */
  function finishInCuts(kinds: string[]) {
    const cones: { kinds: string[]; cone: Cone }[] = [];
    for (const kind of kinds) {
      const cone = finishCone(c, kind);
      if (touched && !kindsOf(c, cone).some((k) => touched.kinds.has(k))) continue;
      const like = cones.find((x) => isWithin({ ...cone, done: x.cone.done }, x.cone));
      if (like) {
        like.kinds.push(kind);
        like.cone = coneOf(c, { done: [kind] }, like.cone);
      } else cones.push({ kinds: [kind], cone });
    }
    for (const { kinds: asked, cone: first } of cones) {
      const words = asked.join(", ").replaceAll("_", " ");
      opts.onStep?.(`Making sure ${words} can be finished whatever else is there`);
      let cone = first;
      const settled = new Set<string>();
      for (let round = 0; ; round++) {
        const cut = cutTo(c, cone, {});
        const answer = checkIn(
          { c: cut.c, problems: [] },
          { limits: { ...lim, search: Math.ceil(lim.search / (4 * cones.length)) } },
          { cut, cap: each },
        ) as FinishAnswer;
        const more = { checks: [] as string[], vars: [] as string[] };
        let unsettled: Suspect | undefined;
        for (const x of answer.suspects) {
          if (settled.has(x.law + x.at)) continue;
          const back = replay(x.cmds);
          if ("refused" in back) {
            const lacks = missingFrom(back.refused, back.by);
            more.checks.push(...(lacks.checks ?? []));
            more.vars.push(...(lacks.vars ?? []));
            unsettled ??= x;
            continue;
          }
          const sl = slice(c, "whole", kindsOf(c, cone));
          if (reach(back.s, x.id, sl, () => false, x.law === "forward") === "no") {
            settled.add(x.law + x.at);
            report(x.law, x.at, x.why, () => back.steps);
          } else unsettled ??= x;
        }
        const next = coneOf(c, more, cone);
        if (!isWithin(next, cone) && round < MOST_ROUNDS) {
          cone = next;
          continue;
        }
        out.states += answer.states;
        out.together = Math.max(out.together, answer.most);
        out.worlds.push({
          name: `finishing ${words}`,
          states: answer.states,
          whole: !answer.combos && !answer.alike,
          outlines: 0,
          outlinesLeft: answer.combos,
          statesLeft: answer.alike,
        });
        for (const line of answer.unchecked) out.unchecked.push(`${words}: ${line}`);
        if (unsettled)
          leftOut(
            `${unsettled.id} looked impossible to finish in part of the company, and that could not be shown or ruled out in all of it (${unsettled.steps.join("; ")})`,
          );
        if (answer.combos)
          leftOut(
            `${grouped(answer.combos)} combinations were found and never followed for whether ${words} can be finished whatever else is there`,
          );
        break;
      }
    }
  }
  function isPart(k: string) {
    return !!c.kinds[k]!.part;
  }
  function notice(s: string) {
    if (!out.notices.includes(s)) out.notices.push(s);
  }
  function hiddenKinds(role: string, n: Node, k: string) {
    return [
      ...new Set(
        allReads(c, n, k)
          .filter(
            (r) =>
              r.kind &&
              (!grantOf(c, role, r.kind) ||
                grantOf(c, role, r.kind)!.see ||
                (grantOf(c, role, r.kind)!.show && !grantOf(c, role, r.kind)!.show!.has(r.name))),
          )
          .map((r) => r.kind),
      ),
    ].join(", ");
  }
  ms.roles = performance.now() - t;
  t = performance.now();
  const liveStates: State[] = [];
  // 5. The version that is live now, with records in it, then this one.
  if (opts.before) {
    opts.onStep?.("Moving the records you have now to the new version");
    const old = compile(opts.before);
    if (old.problems.length)
      out.unchecked.push(`${LAWS.version}: the live version no longer reads`);
    else {
      // Seen from the live version, so what the new one leaves out counts too.
      const moved = touched && touchedBy(c, old.c);
      const was =
        moved?.kinds.size === 0
          ? undefined
          : check(opts.before, {
              limits: lim,
              next: c,
              withoutRoles: true,
              ...(moved ? { touched: moved } : {}),
            });
      if (was?.unchecked.length)
        leftOut("not every situation the live version can be in was moved to the new one");
      const from = was?.reached ?? [];
      liveStates.push(...from.map((x) => x.s));
      const starts: Start[] = [];
      for (const { s } of from) {
        let ok = true;
        for (const k of Object.keys(s.by))
          for (const r of s.by[k]!) {
            const nk = c.kinds[k];
            const lost = !nk
              ? `kinds.${k}`
              : r.stage && !nk.stages.includes(r.stage)
                ? `kinds.${k}.stages.${r.stage}`
                : undefined;
            for (const f of nk ? Object.values(nk.fields) : []) {
              const v = r.f[f.name];
              if (f.ty.t !== "choice" || v == null || f.ty.of.includes(v as string)) continue;
              report(
                "version",
                `kinds.${k}.fields.${f.name}`,
                `Some ${k} have ${f.name} "${v}" now, and the new version has no such choice. Say what they become.`,
                () => [`A live record: ${r.id} with ${f.name} "${v}"`],
              );
            }
            if (lost) {
              ok = false;
              out.exercised.version++;
              report(
                "version",
                lost,
                `${r.id} is there now, and the new version has no place for it. Say where such records go.`,
                () => [`A live record: ${r.id}${r.stage ? ` at "${r.stage}"` : ""}`],
              );
            }
          }
        if (ok)
          starts.push({
            s: { ...s, by: { ...empty(c, s.today).by, ...s.by } },
            pre: [
              `Live now: ${Object.values(s.by)
                .flat()
                .map((r) => r.id + (r.stage ? ` at "${r.stage}"` : ""))
                .join(", ")}`,
            ],
          });
      }
      for (const sl of starts.length ? sls : []) {
        // One of every combination first; what is left differs only in amounts and days.
        const kinds = Map.groupBy(starts, (x) => outline(c, x.s, sl));
        const seeds = [
            ...new Set([...[...kinds.values()].map((xs) => xs[0]!), ...sample(starts, 250)]),
          ],
          e = explore(sl, seeds.length + Math.max(400, Math.ceil(lim.states / 20)), seeds, true);
        if (e.outlinesLeft)
          leftOut(
            `${grouped(e.outlinesLeft)} combinations that records live now can come to in the new version, for ${sl.kinds.join(", ").replaceAll("_", " ")}`,
          );
        searchLeft = Math.ceil(lim.search / sls.length);
        searchFloor = 0;
        finishing(e, "version", seeds.length);
      }
    }
    ms.version = performance.now() - t;
  }
  for (const [kind, move] of forLive) {
    if (used.has(`${kind}.${move}`)) continue;
    const at = `kinds.${kind}.moves.${move}`;
    if (cut)
      out.unchecked.push(`${LAWS.dead}: ${at} was never seen working before the world was cut`);
    else report("dead", at, `"${move}" can never happen.`, () => []);
  }
  if (!cut) {
    const stagesOf = (states: State[]) =>
      new Set(states.flatMap((s) => Object.values(s.by).flat()).map((r) => `${r.kind}.${r.stage}`));
    const now = stagesOf(done.flatMap((e) => e.nodes.map((n) => n.s)));
    for (const place of stagesOf(liveStates)) {
      const [kind, stage] = place.split(".") as [string, string];
      if (now.has(place) || !c.kinds[kind]?.stages.includes(stage)) continue;
      out.liveOnly.add(place);
      notice(
        `New ${kind.replaceAll("_", " ")} can't get to "${stage}" any more. The ones there now stay until someone moves them on.`,
      );
    }
  }
  out.reached = done.flatMap((e) =>
    e.nodes.map((n, i) => ({ s: n.s, steps: () => e.trail(i), path: () => e.path(i) })),
  );
  for (const l of Object.keys(LAWS) as Law[])
    if (!out.exercised[l] && (l !== "version" || opts.before)) out.idle.push(l);
  ms.total = performance.now() - t0;
  return out;
}
export const sample = <X>(xs: X[], n: number): X[] =>
  xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!);
export const grouped = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
