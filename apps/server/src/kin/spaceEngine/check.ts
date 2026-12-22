// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// check.ts: explores small worlds built from a definition and holds them to the platform's laws.
// The laws speak of records, posting, periods, readers and finishing. No definition can write, weaken or skip one.
import { compile, type C, type Def, type Node, type Problem } from "./lang.ts";
import {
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
  grantOf,
  isDone,
  kindOfId,
  listOpen,
  mayRead,
  PLAIN,
  run,
  seer,
  topAggs,
  view as realView,
  waiting,
  type Answer,
  type Cmd,
  type Person,
  type State,
  type View,
} from "./engine.ts";
import {
  closure,
  commands,
  laterDay,
  likeness,
  outline,
  OWNER,
  say,
  slice,
  slices,
  TODAY,
  unfinished,
  type Slice,
} from "./world.ts";
import { empty } from "./engine.ts";
export const LAWS = {
  paging: "A total ignores paging",
  period: "Each record falls in exactly one period",
  posted: "A sum of posted records moves only when one is added or reversed",
  resend: "A resend counts once",
  alike: "Two alike are asked about, not refused or doubled",
  finish: "Every unfinished record can reach done",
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
  | "resend counts"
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
  ms: number;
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
  exercised: Record<Law, number>;
  states: number;
  tries: number;
  alike: number;
  ms: Record<string, number>;
  reached: State[];
  worlds: {
    name: string;
    states: number;
    whole: boolean;
    outlines: number;
    outlinesLeft: number;
    statesLeft: number;
  }[];
};
export const QUICK: Limits = {
    states: 3000,
    deep: 1500,
    ms: 1000,
    room: 0,
    alike: 1,
    undos: 1,
    ticks: 1,
  },
  FULL: Limits = { states: 400000, deep: 20000, ms: 120000, room: 0, alike: 1, undos: 1, ticks: 1 };
type Nd = {
  s: State;
  prev: number;
  cmd?: Cmd | { do: "day"; to: string };
  depth: number;
  ticks: number;
  undos: number;
  from: number[];
  back: number[];
  expanded: boolean;
};
const J = JSON.stringify;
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

export function check(
  def: Def,
  opts: { before?: Def; limits?: Partial<Limits>; faults?: Fault[] } = {},
): Report {
  const t0 = performance.now(),
    lim = { ...QUICK, ...opts.limits },
    fault = new Set(opts.faults ?? []),
    ms: Record<string, number> = {};
  const { c, problems } = compile(def);
  const out: Report = {
    problems,
    found: [],
    notices: [],
    unchecked: [],
    sampled: [],
    idle: [],
    exercised: Object.fromEntries(Object.keys(LAWS).map((k) => [k, 0])) as Record<Law, number>,
    states: 0,
    tries: 0,
    alike: 0,
    ms,
    reached: [],
    worlds: [],
  };
  ms.types = ms.total = performance.now() - t0;
  if (problems.length) return out;
  let share = 0.4;
  const late = () => performance.now() - t0 > lim.ms * share; // each part of the check gets its share of the time

  // The engine, or an engine with one seeded fault. The faults show that each law can fail.
  const decide = (s: State, who: Person, cmd: Cmd): Answer => {
    if (
      fault.has("resend counts") &&
      "req" in cmd &&
      cmd.do === "add" &&
      s.by[cmd.kind].some((r) => r.req === cmd.req)
    )
      cmd = { ...cmd, req: cmd.req + "'", notSameAs: s.by[cmd.kind].map((r) => r.id) };
    let a = realDecide(c, s, who, cmd);
    if ("ask" in a && fault.has("alike accepted"))
      a = realDecide(c, s, who, { ...(cmd as Extract<Cmd, { do: "add" }>), notSameAs: a.ask });
    if ("ask" in a && fault.has("alike refused"))
      return { no: "This is already here.", rule: "same" };
    if ("no" in a && a.no === PLAIN && fault.has("hidden told"))
      return { no: `Refused by ${a.rule}.`, rule: a.rule };
    return a;
  };
  /** A person who is asked "is it the same one?" says truthfully that it is another. */
  const act = (s: State, cmd: Cmd): Answer => {
    const a = decide(s, OWNER, cmd);
    return "ask" in a && cmd.do === "add" ? decide(s, OWNER, { ...cmd, notSameAs: a.ask }) : a;
  };
  const view = (s: State, who: Person, page?: number): View => {
    const v = realView(c, s, who, page);
    if (fault.has("total of the page"))
      for (const l of c.lists)
        if (l.total && v.lists[l.id]) v.lists[l.id].total = v.lists[l.id].rows.length;
    if (fault.has("hidden counted") && who.role !== "owner") {
      const o = realView(c, s, OWNER);
      for (const f of Object.keys(v.figures)) v.figures[f] = o.figures[f];
      for (const l of Object.keys(v.lists)) v.lists[l].count = o.lists[l].count;
    }
    return v;
  };
  const months = (x: ReturnType<typeof cx>, n: Node) => {
    const m = byMonth(x, n);
    if (fault.has("both ends of a period"))
      for (const k of Object.keys(m))
        if (k) {
          const [y, mo] = k.split("-").map(Number),
            to = mo === 12 ? `${y + 1}-01-02` : `${y}-${String(mo + 1).padStart(2, "0")}-02`;
          m[k] = run({ ...x, from: k + "-01", to }, n);
        }
    return m;
  };

  const seenFault = new Set<string>();
  const report = (law: Law, at: string, why: string, steps: () => string[]) => {
    const k = law + at;
    if (seenFault.has(k)) return;
    seenFault.add(k);
    out.found.push({ law, at, why, steps: steps() });
  };
  const used = new Set<string>(),
    bit = new Set<string>(),
    moved = new Set<string>(),
    first = new Map<string, string>();
  let cut = false;

  // Sums over posted records, wherever they are written: in a figure, or on a record.
  type Start = { s: State; pre: string[] };
  type Term = { at: string; node: Extract<Node, { op: "agg" }>; kind?: string };
  const terms: Term[] = [],
    dated: Term[] = [];
  for (const [f, { node }] of Object.entries(c.figures))
    for (const a of topAggs(node)) {
      if (c.kinds[a.kind].d.posted) terms.push({ at: `figures.${f}`, node: a });
      if (a.on) dated.push({ at: `figures.${f}`, node: a });
    }
  for (const k of Object.values(c.kinds))
    for (const v of Object.values(k.values))
      for (const a of topAggs(v.node))
        if (c.kinds[a.kind].d.posted)
          terms.push({ at: `kinds.${k.name}.values.${v.name}`, node: a, kind: k.name });

  function explore(sl: Slice, cap: number, starts?: Start[], quiet = false) {
    const nodes: Nd[] = [],
      index = new Map<string, number>(),
      twins = new Map<string, number>(),
      outlines = new Set<string>(),
      fresh: number[] = [],
      stale: number[] = [],
      x0 = starts ?? [{ s: empty(c, TODAY), pre: [] }],
      pre = new Map<number, string[]>();
    const figs = Object.entries(c.figures).filter(([, f]) =>
      allReads(c, f.node, "").every((r) => !r.kind || sl.kinds.includes(r.kind)),
    );
    const tms = terms.filter(
        (t) => sl.kinds.includes(t.node.kind) && (!t.kind || sl.kinds.includes(t.kind)),
      ),
      dts = dated.filter((t) => sl.kinds.includes(t.node.kind));
    const trail = (i: number, last?: string) => {
      const o = last ? [last] : [];
      let j = i;
      for (; nodes[j]?.cmd; j = nodes[j].prev)
        o.unshift(say(c, nodes[nodes[j].prev].s, nodes[j].cmd!));
      return [...(pre.get(j) ?? []), ...o];
    };
    const amounts = (s: State) => {
      const x = cx(c, s, "owner");
      return tms.map((t) =>
        t.kind
          ? Object.fromEntries(s.by[t.kind].map((r) => [r.id, run(x, t.node, r)]))
          : t.node.on
            ? months(x, t.node)
            : { all: run(x, t.node) },
      );
    };
    const onState = (i: number) => {
      const { s } = nodes[i],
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
      for (const k of sl.kinds)
        if (c.kinds[k].waits)
          for (const r of s.by[k])
            if (waiting(x, c.kinds[k], r)) {
              out.exercised.holder++;
              if (r.f[c.kinds[k].waits!.on] == null)
                report("holder", `kinds.${k}.waits`, `${r.id} is waiting and names nobody.`, () =>
                  trail(i),
                );
            }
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
        nodes.push({ s, prev, cmd, depth, ticks, undos, from: [], back: [], expanded: false }) - 1;
      index.set(key, i);
      if (lim.alike > 1 && key === like) index.set(like + J(s.by) + s.today, i);
      const o = outline(c, s, sl);
      if (outlines.has(o)) stale.push(i);
      else {
        outlines.add(o);
        fresh.push(i);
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
    // New outlines first, but every sixteenth turn takes the oldest look-alike so nothing starves.
    for (
      ;
      (fi < fresh.length || si < stale.length) &&
      nodes.length < cap &&
      !(turns % 16 === 0 && late());
      turns++
    ) {
      at =
        fi < fresh.length && (turns % 16 !== 15 || si >= stale.length) ? fresh[fi++] : stale[si++];
      const n = nodes[at],
        was = amounts(n.s),
        xb = cx(c, n.s, "owner"),
        figWas = figs
          .filter(([f]) => !moved.has(f))
          .map(([f, g]) => [f, J(run(xb, g.node))] as const);
      n.expanded = true;
      const try1 = (cmd: Cmd) => {
        out.tries++;
        const a = act(n.s, cmd);
        if ("no" in a) {
          bit.add(`${a.at ?? kindOfRule(cmd)}.${a.rule}`);
          return;
        }
        if ("ask" in a) {
          return;
        }
        const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
        used.add(cmd.do === "move" ? `${kind}.${cmd.by}` : `${kind}.${cmd.do}`);
        if (cmd.do === "add")
          for (const f of Object.values(c.kinds[kind].fields))
            if (f.ty.t === "choice" && sl.live[kind].has(f.name))
              used.add(`${kind}.${f.name}=${a.wrote[0].f[f.name]}`);
        const label = () => trail(at, say(c, n.s, cmd));
        const now = amounts(a.state),
          posting = c.kinds[kind].d.posted;
        tms.forEach((t, i) => {
          if (posting && t.node.kind === kind) {
            out.exercised.posted++;
            return;
          }
          for (const [k, v] of Object.entries(was[i])) {
            const w = now[i][k];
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
          if (!moved.has(f) && J(run(xa, c.figures[f].node)) !== v) moved.add(f);
        if (cmd.do === "add") {
          const again = decide(a.state, OWNER, cmd);
          out.exercised.resend++;
          if (!("ok" in again) || again.wrote.length)
            report(
              "resend",
              `kinds.${kind}`,
              "Sending the same request again writes a second record.",
              label,
            );
          const probe = `${kind}/${Object.values(c.kinds[kind].fields)
            .filter((f) => f.ty.t === "choice")
            .map((f) => a.wrote[0].f[f.name])
            .join()}`;
          if (posting && !alikeTried.has(probe)) {
            const twin: Cmd = { ...cmd, req: cmd.req + " again" },
              b = decide(a.state, OWNER, twin);
            if ("ok" in b)
              report(
                "alike",
                `kinds.${kind}.same`,
                "A second one just like it is taken without a question, so one real event entered by two people counts twice.",
                label,
              );
            else if ("no" in b && ["same", "unique", "apart"].includes(b.rule))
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
            (c.kinds[kind].unique || c.kinds[kind].apart) &&
            !(bit.has(`${kind}.unique`) || bit.has(`${kind}.apart`))
          ) {
            const b = decide(a.state, OWNER, { ...cmd, req: cmd.req + " again" });
            if ("no" in b) bit.add(`${b.at ?? kind}.${b.rule}`);
          }
        }
        const to = visit(
          a.state,
          at,
          cmd,
          n.depth + 1,
          n.ticks,
          n.undos + (cmd.do === "reverse" ? 1 : 0),
        );
        if (to !== at) nodes[to][cmd.do === "reverse" ? "back" : "from"].push(at);
      };
      for (const cmd of commands(c, n.s, sl)) {
        if (cmd.do === "reverse" && n.undos >= lim.undos) continue;
        try1(cmd);
      }
      if (sl.ticks && n.ticks < lim.ticks) {
        const to = laterDay(c, n.s, sl);
        if (to) {
          const s2 = { ...n.s, today: to },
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
          const j = visit(s2, at, { do: "day", to }, n.depth + 1, n.ticks + 1, n.undos);
          if (j !== at) nodes[j].from.push(at);
        }
      }
    }
    const full = fi >= fresh.length && si >= stale.length;
    return {
      nodes,
      trail,
      full,
      sl,
      index,
      outlines: outlines.size,
      outlinesLeft: fresh.length - fi,
      left: stale.length - si,
    };
  }
  const kindOfRule = (cmd: Cmd) => (cmd.do === "add" ? cmd.kind : kindOfId(cmd.id));

  /** Backwards from every state where a record is done. What is left is tried again, one record at a time, with more room. */
  function finishing(e: ReturnType<typeof explore>, law: Law, starts?: number) {
    const { nodes, sl } = e,
      ids = new Map<string, Set<number>>(),
      left = new Map<string, number[]>();
    nodes.forEach((n, i) => {
      const open = new Set(unfinished(c, n.s, sl.kinds).map((r) => r.id));
      for (const k of sl.kinds)
        if (c.kinds[k].done)
          for (const r of n.s.by[k]) {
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
            for (const p of nodes[q.pop()!].from)
              if (!good.has(p) && find(nodes[p].s, id)) {
                good.add(p);
                q.push(p);
              }
        };
      spread([...good]);
      for (const i of open) {
        if (good.has(i) || (starts !== undefined && i >= starts)) continue;
        if (late()) {
          out.unchecked.push(
            `${LAWS[law]}: time ran out with states of ${kindOfId(id)} left to try`,
          );
          return;
        }
        const o = id + outline(c, nodes[i].s, sl),
          t = tried.get(o) ?? 0;
        if (t >= 12 && starts === undefined) {
          trusted++;
          continue;
        }
        const lk = local(nodes[i].s, id);
        if (known.has(lk)) {
          good.add(i);
          spread([i]);
          continue;
        }
        tried.set(o, t + 1);
        searches++;
        const r = reach(nodes[i].s, id, sl, (k) => {
          const j = e.index.get(k);
          return j !== undefined && good.has(j);
        });
        if (r === "yes") {
          known.add(lk);
          good.add(i);
          spread([i]);
        } else if (r === "no") {
          const rec = find(nodes[i].s, id)!;
          report(
            law,
            `kinds.${rec.kind}${rec.stage ? `.stages.${rec.stage}` : ".done"}`,
            `${id}${rec.stage ? ` at "${rec.stage}"` : ""} is not done, and no order of steps we tried finishes it.`,
            () => e.trail(i),
          );
          break;
        } else {
          out.unchecked.push(
            `${LAWS[law]}: a search from one state of ${kindOfId(id)} hit its limit`,
          );
          break;
        }
      }
    }
    if (trusted)
      out.sampled.push(
        `${LAWS[law]}: 12 states of each combination were tried in ${sl.name}; ${trusted} that differ only in amounts or days were not`,
      );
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
    for (const r of allReads(c, c.kinds[kind].done!, kind))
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
      if (name === "stage" || Object.values(ck.d.moves ?? {}).some((m) => m.asks?.includes(name)))
        for (const w of when.get(`${k}.stage`) ?? []) hit.add(w.check);
      if (far.get(key) === "any") {
        for (const ch of all) if (ch.kind === k) hit.add(ch);
        for (const f of Object.keys(ck.fields))
          for (const w of when.get(`${k}.${f}`) ?? []) hit.add(w.check);
        for (const f of Object.values(ck.fields))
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
  const matters = (cmd: Cmd, m: Sway, id: string): boolean => {
    if (cmd.do === "reverse") return false;
    const k = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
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
    if (c.kinds[t.kind].done)
      for (const r of allReads(c, c.kinds[t.kind].done!, t.kind)) follow(s, t, r.steps, out);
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
    const links = Object.values(c.kinds[cmd.kind].fields)
      .filter((f) => f.ty.t === "link")
      .map((f) => cmd.with[f.name])
      .filter(Boolean);
    return links.length ? links.some((l) => near.has(l)) : !s.by[cmd.kind].some((r) => !r.undone);
  };
  /** Can this one record still be finished? Reversing something that truly happened is not a way to finish.
   *  First with every rule ignored: if even that fails, nothing can. Then for real, using only commands that could matter. */
  function reach(
    s: State,
    id: string,
    sl: Slice,
    known: (like: string) => boolean,
  ): "yes" | "no" | "cut" {
    const m = sway(kindOfId(id));
    sl = {
      ...sl,
      limit: Object.fromEntries(sl.kinds.map((k) => [k, Math.max(sl.limit[k], s.by[k].length)])),
    }; // room for two more, counted from what is already there
    return seek(s, id, sl, m.near, true, () => false) === "no"
      ? "no"
      : seek(s, id, sl, m.far, false, known);
  }
  function seek(
    s: State,
    id: string,
    sl: Slice,
    m: Sway,
    loose: boolean,
    known: (like: string) => boolean,
  ): "yes" | "no" | "cut" {
    const kind = c.kinds[kindOfId(id)],
      ps = parts(kind.done!),
      stages = new Set<string>();
    const seen = new Set([likeness(c, s, sl)]),
      q: { s: State; d: number }[][] = [[{ s, d: 0 }]];
    let n = 0,
      turns = 0;
    for (;;) {
      const b = q.findIndex((x) => x?.length);
      if (b < 0) return "no";
      const { s: a, d } = q[b].shift()!;
      const near = around(a, id),
        nexts: State[] = commands(c, a, sl, 2, "x").flatMap((cmd) => {
          if (!matters(cmd, m, id) || !touches(cmd, a, near)) return [];
          if (loose) {
            const r = draft(c, a, OWNER, cmd);
            return "now" in r ? [put(r.s1, r.now, !r.was)] : [];
          }
          const r = act(a, cmd);
          return "ok" in r && r.wrote.length ? [r.state] : [];
        });
      const day = d < 6 && sl.ticks && laterDay(c, a, sl);
      if (day) nexts.push({ ...a, today: day });
      for (const t of nexts) {
        const r = find(t, id)!,
          x = cx(c, t, "owner");
        if (r.undone) continue;
        if (isDone(x, kind, r)) return "yes";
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
        if (++n > (loose ? 300 : lim.deep)) return "cut";
      }
      if (++turns % 8 === 0 && late()) return "cut";
    }
  }

  /** Looks for a way to make a move nobody has made yet, then hands the state after it back to the explorer. */
  function unlock(e: ReturnType<typeof explore>): Start[] {
    const { nodes, sl } = e,
      out2: Start[] = [];
    for (const k of sl.kinds)
      for (const [m, d] of Object.entries(c.kinds[k].d.moves ?? {})) {
        if (used.has(`${k}.${m}`)) continue;
        const from = nodes.flatMap((n, i) =>
          n.s.by[k].filter((r) => d.from.includes(r.stage)).map((r) => [i, r.id] as const),
        );
        let found = false;
        for (const [i, id] of sample(from, 3)) {
          if (found || late()) break;
          type P = { s: State; d: number; steps: string[] };
          const seen = new Set<string>(),
            q: P[][] = [[{ s: nodes[i].s, d: 0, steps: [] }]];
          let n = 0;
          while (!found && n < lim.deep) {
            const b = q.findIndex((x) => x?.length);
            if (b < 0) break;
            const { s: a, d: depth, steps } = q[b].shift()!,
              near = around(a, id),
              alike = likeness(c, a, sl, near);
            if (seen.has(alike)) continue;
            seen.add(alike);
            for (const cmd of commands(c, a, sl, 0, "u")) {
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
            if (late()) break;
          }
        }
      }
    return out2;
  }

  // 1. Every law except the readers', world by world.
  let t = performance.now();
  const sls = slices(c, lim.room),
    done: ReturnType<typeof explore>[] = [];
  const each = Math.ceil(lim.states / sls.length);
  for (const sl of sls) {
    const e = explore(sl, each);
    done.push(e);
    for (let i = 0, last = e; i < 4 && !late(); i++) {
      const starts = unlock(last);
      if (!starts.length) break;
      done.push((last = explore(sl, Math.ceil(each / 4), starts)));
    }
    if (!e.full) {
      if (e.outlinesLeft) {
        cut = true;
        out.unchecked.push(
          `The world ${sl.name} was cut: ${e.outlinesLeft} combinations of records, steps, choices and empty fields were never followed`,
        );
      } else
        out.sampled.push(
          `In the world ${sl.name} all ${e.outlines} combinations of records, steps, choices and empty fields were followed, but ${e.left} states that differ only in amounts or days were not`,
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
  ms.explore = performance.now() - t;
  t = performance.now();
  share = 0.75;
  for (const e of done) finishing(e, "finish");
  ms.finish = performance.now() - t;
  t = performance.now();
  // 2. Totals and pages.
  for (const e of done)
    for (const n of sample(e.nodes, 120)) {
      const all = view(n.s, OWNER),
        one = view(n.s, OWNER, 1);
      for (const l of c.lists) {
        if (all.lists[l.id].count < 2) continue;
        out.exercised.paging++;
        if (
          J(all.lists[l.id].total) !== J(one.lists[l.id].total) ||
          all.lists[l.id].count !== one.lists[l.id].count ||
          J(all.figures) !== J(one.figures)
        )
          report(
            "paging",
            `screens.${l.id}`,
            `With one row on screen it says ${J(one.lists[l.id].total)}, with all rows ${J(all.lists[l.id].total)}.`,
            () => e.trail(e.nodes.indexOf(n)),
          );
      }
    }
  ms.paging = performance.now() - t;
  t = performance.now();
  // 3. Parts nobody can use.
  const dead: [string, string][] = [];
  for (const k of Object.values(c.kinds)) {
    if (!sls.some((s) => s.kinds.includes(k.name))) continue;
    if (!used.has(`${k.name}.add`)) {
      dead.push([`kinds.${k.name}`, `No ${k.name} can ever be added.`]);
      continue;
    }
    for (const m of Object.keys(k.d.moves ?? {}))
      if (!used.has(`${k.name}.${m}`))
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
          `It never refuses anything.`,
        ]);
  }
  for (const f of Object.keys(c.figures))
    if (!moved.has(f)) dead.push([`figures.${f}`, "Nothing anybody does changes it."]);
  out.exercised.dead += used.size;
  for (const [at, why] of dead)
    if (cut)
      out.unchecked.push(`${LAWS.dead}: ${at} was never seen working before the world was cut`);
    else report("dead", at, why, () => []);
  void first;
  share = 1; // 4. What each role sees and is told, against a world where the hidden records don't exist.
  for (const role of Object.keys(c.roles)) {
    const own = Object.entries(c.roles[role]),
      who: Person = { name: "ana", role };
    const extra = own.flatMap(([k, g]) => [
      ...(g.see ? [{ node: g.see, kind: k }] : []),
      ...(g.show
        ? [...g.show]
            .filter((v) => c.kinds[k].values[v])
            .map((v) => ({ node: c.kinds[k].values[v].node, kind: k }))
        : []),
    ]);
    const ks = closure(c, [
      ...own.map(([k]) => k),
      ...extra.flatMap((x) => allReads(c, x.node, x.kind).map((r) => r.kind)).filter(Boolean),
    ]);
    const sl = slice(
      c,
      `${role}`,
      ks,
      extra,
      own.some(([, g]) => g.see) ? ["ana", "ben"] : ["ana"],
      0,
    );
    for (const k of ks) sl.limit[k] = 1;
    for (const x of extra)
      for (const r of allReads(c, x.node, x.kind)) sl.live[r.kind]?.add(r.name);
    for (const [k, g] of own)
      for (const f of g.show ?? []) {
        const v = c.kinds[k].values[f],
          h = v && hiddenKinds(role, v.node, k);
        if (h) notice(`${role} will see ${k}.${f}, worked out from ${h} they can't open`);
      }
    // Every rule this role can run into that also reads something it can't open. Each can leak one yes or no.
    const tells = new Set<string>(),
      { when } = checksOf(c);
    for (const [key, ws] of when) {
      const [k, f] = key.split("."),
        g = grantOf(c, role, k);
      if (!g) continue;
      const acts = [...g.do].filter(
        (a) =>
          a === "add" ||
          a === "reverse" ||
          (a === "edit"
            ? f !== "stage"
            : f === "stage" || c.kinds[k].d.moves?.[a]?.asks?.includes(f)),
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
        listOpen(c, role, l) &&
        hiddenKinds(role, l.where, l.kind) &&
        !mayRead(c, role, allReads(c, l.where, l.kind))
      )
        notice(
          `${role}'s list ${l.id} is filtered by something worked out from ${hiddenKinds(role, l.where, l.kind)} they can't open`,
        );
    // One of everything first, then two of each kind the role sees only some of: one theirs, one hidden.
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
      for (const n of sample(e.nodes, lim.states > 5000 ? 20000 : 250)) {
        if (late()) {
          out.unchecked.push(`${LAWS.hidden}: time ran out for ${role}`);
          break;
        }
        const see = seer(c, n.s, who)!,
          bare: State = {
            ...n.s,
            by: Object.fromEntries(
              Object.entries(n.s.by).map(([k, rs]) => [k, rs.filter((r) => see(r))]),
            ),
          };
        if (Object.entries(bare.by).every(([k, rs]) => rs.length === n.s.by[k].length)) continue;
        out.exercised.hidden++;
        const steps = () => e.trail(e.nodes.indexOf(n));
        const a = view(n.s, who),
          b = view(bare, who);
        for (const f of Object.keys(a.figures))
          if (J(a.figures[f]) !== J(b.figures[f]) || J(a.months[f]) !== J(b.months[f]))
            report(
              "hidden",
              `figures.${f}`,
              `${role} can't open some records, but they change it from ${J(b.figures[f])} to ${J(a.figures[f])}.`,
              steps,
            );
        for (const [k, rs] of Object.entries(a.records)) {
          if (J(rs.map((r) => r.id)) !== J(b.records[k].map((r) => r.id))) {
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
              if (J(r[f]) !== J(b.records[k][i][f])) {
                const g = grantOf(c, role, k);
                if (g?.show?.has(f) && c.kinds[k].values[f]) {
                  /* named by the owner, and on the card above */
                } else
                  report(
                    "hidden",
                    `kinds.${k}.${f}`,
                    `${role} sees it change from ${J(b.records[k][i][f])} to ${J(r[f])} because of a record they can't open.`,
                    steps,
                  );
              }
          });
        }
        for (const l of Object.keys(a.lists))
          if (a.lists[l].count !== b.lists[l].count) {
            const d = c.lists.find((q) => q.id === l)!;
            if (!(d.where && !mayRead(c, role, allReads(c, d.where, d.kind))))
              report(
                "hidden",
                `screens.${l}`,
                `${role} counts ${a.lists[l].count}, but can open only ${b.lists[l].count}.`,
                steps,
              );
          }
        for (const cmd of commands(c, n.s, sl)) {
          const k = kindOfRule(cmd),
            g = grantOf(c, role, k);
          if (!g || (cmd.do !== "add" && !see(find(n.s, cmd.id)!))) continue;
          const p = decide(n.s, who, cmd);
          if ("no" in p && p.rule === "role") continue;
          const q = decide(bare, who, cmd);
          const cls = (x: Answer) => ("ok" in x ? "ok" : "ask" in x ? "ask " + x.ask : x.no);
          if (cls(p) === cls(q)) continue;
          out.exercised.told++;
          if (
            ("no" in p && p.no === PLAIN && "ok" in q) ||
            ("ok" in p && "no" in q && q.no === PLAIN)
          ) {
            const x = ("no" in p ? p : q) as { rule: string; at?: string };
            if (!tells.has(`${x.at}.${x.rule}`))
              report(
                "told",
                `roles.${role}.${k}`,
                `A refusal by ${x.at}.${x.rule} rests on hidden records and is not on the card.`,
                () => [...steps(), say(c, n.s, cmd)],
              );
          } else if (!("no" in p && "no" in q && (p.no === PLAIN || q.no === PLAIN)))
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
  function isPart(k: string) {
    return !!c.kinds[k].part;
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
  // 5. The version that is live now, with records in it, then this one.
  share = 1.5;
  if (opts.before) {
    const old = compile(opts.before);
    if (old.problems.length)
      out.unchecked.push(`${LAWS.version}: the live version no longer reads`);
    else {
      const from = check(opts.before, {
          limits: { ...lim, ms: Math.max(300, lim.ms / 3) },
        }).reached,
        starts: Start[] = [];
      for (const s of from) {
        let ok = true;
        for (const k of Object.keys(s.by))
          for (const r of s.by[k]) {
            const nk = c.kinds[k];
            const lost = !nk
              ? `kinds.${k}`
              : r.stage && !nk.stages.includes(r.stage)
                ? `kinds.${k}.stages.${r.stage}`
                : undefined;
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
      for (const sl of sls) {
        const seeds = sample(starts, 250),
          e = explore(sl, seeds.length + Math.max(400, Math.ceil(lim.states / 20)), seeds, true);
        finishing(e, "version", seeds.length);
      }
    }
    ms.version = performance.now() - t;
  }
  out.reached = done.flatMap((e) => e.nodes.map((n) => n.s));
  for (const l of Object.keys(LAWS) as Law[])
    if (!out.exercised[l] && (l !== "version" || opts.before)) out.idle.push(l);
  ms.total = performance.now() - t0;
  return out;
}
export const sample = <X>(xs: X[], n: number): X[] =>
  xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]);
