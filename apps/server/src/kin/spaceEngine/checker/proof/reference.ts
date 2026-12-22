// reference.ts: the slow way to learn what is wrong with a tiny definition: do everything anybody could do,
// remember every exact situation, and look at each. It shares the engine's formulas and moves with the
// checker and nothing else: no slices, no likeness, no pairs, no trusted samples.
import type { Def, Node, T } from "../../lang.ts";
import { compile, type C, type CKind, type Field } from "../../lang.ts";
import {
  addDate,
  counted,
  decide,
  empty,
  find,
  cx,
  isDone,
  kindOfId,
  run,
  seer,
  topAggs,
  view,
  waitsFor,
  type Answer,
  type Cell,
  type Cmd,
  type State,
  type Who,
} from "../../engine.ts";

export type Bounds = {
  /** The most records of each kind, reversed ones included. A kind left out has none. */
  readonly most: Readonly<Record<string, number>>;
  /** How many more of each kind may be added when looking for a way to finish. */
  readonly room?: number;
  /** What a field may hold, as "kind.field", where the edges of the formulas say too little. */
  readonly values?: Readonly<Record<string, ReadonlyArray<Cell>>>;
  readonly people?: ReadonlyArray<string>;
  /** How many times the day may change. */
  readonly days?: number;
  /** Past this many situations a definition isn't tiny, and the search stops loudly instead of looking complete. */
  readonly states?: number;
};
export type RefLaw =
  | "finish"
  | "posted"
  | "period"
  | "alike"
  | "holder"
  | "dead"
  | "hidden"
  | "told";
export type Finding = {
  readonly law: RefLaw;
  /** Written as the checker writes places. */
  readonly at: string;
  readonly say: string;
  readonly steps: ReadonlyArray<string>;
};
export type Searched = {
  readonly found: ReadonlyArray<Finding>;
  readonly states: number;
  /** Every situation met, as the live records of a next version. */
  readonly met: ReadonlyArray<State>;
};

const START = "2026-12-22";
const OWNER: Who = { id: "owner", owner: true, roles: [] };
type Did = Cmd | { readonly do: "day"; readonly to: string };
type Edge = { readonly from: number; readonly did: Did };
type Seen = {
  readonly s: State;
  readonly days: number;
  /** The first way here, which is also a shortest one. */
  readonly via?: Edge;
  readonly into: Edge[];
};

const parts = (n: Node): Node[] =>
  Object.values(n).filter((v): v is Node => !!v && typeof v === "object" && "op" in v);
const everyNode = (n: Node): Node[] => [n, ...parts(n).flatMap(everyNode)];
const formulasOf = (c: C): Node[] => [
  ...Object.values(c.figures).map((f) => f.node),
  ...Object.values(c.kinds).flatMap((k) => [
    ...Object.values(k.values).map((v) => v.node),
    ...k.rules.map((r) => r.node),
    ...Object.values(k.only).flatMap((rs) => rs.map((r) => r.node)),
    ...(k.done ? [k.done] : []),
    ...(k.unique?.where ? [k.unique.where] : []),
  ]),
];
const product = (of: ReadonlyArray<readonly [string, ReadonlyArray<Cell | undefined>]>) =>
  of.reduce<Array<Record<string, Cell>>>(
    (all, [name, values]) =>
      all.flatMap((one) => values.map((v) => (v === undefined ? one : { ...one, [name]: v }))),
    [{}],
  );

/** Every single thing a person could ask for in this situation. `wide` adds to the chosen values all the others. */
function askers(c: C, bounds: Bounds, wide = false) {
  const people = bounds.people ?? ["ana", "ben"];
  const nodes = formulasOf(c).flatMap(everyNode);
  const numbers = new Set([0, 1]);
  for (const n of nodes)
    if (n.op === "lit" && typeof n.v === "number")
      for (const x of [n.v - 1, n.v, n.v + 1]) if (x >= 0) numbers.add(x);
  const filled = (ty: T, s: State): ReadonlyArray<Cell> => {
    const timed = (days: Array<string | null>) =>
      days.flatMap((d) => (d ? [ty.t === "date" && ty.time ? `${d}T10:00` : d] : []));
    switch (ty.t) {
      case "num":
      case "money":
        return [...numbers];
      case "choice":
        return ty.of;
      case "date":
        return timed([
          ...new Set([
            addDate(START, -1, "days"),
            START,
            addDate(START, 1, "days"),
            s.today,
            "2027-01-01",
          ]),
        ]);
      case "person":
        return people;
      case "people":
        return [[], ...people.map((p) => [p]), [...people]];
      case "link":
        return s.by[ty.to]!.filter((r) => !r.undone).map((r) => r.id);
      case "links":
      case "texts":
      case "files":
        return [[]];
      default:
        return ["words"];
    }
  };
  const valuesOf = (k: CKind, f: Field, s: State): ReadonlyArray<Cell> => {
    const chosen = bounds.values?.[`${k.name}.${f.name}`];
    const given = wide
      ? [...new Set([...(chosen ?? []), ...filled(f.ty, s)])]
      : (chosen ?? filled(f.ty, s));
    return f.d.need ? given : [...given, null];
  };
  return (s: State, most: Readonly<Record<string, number>>): Cmd[] => {
    const out: Cmd[] = [];
    for (const k of Object.values(c.kinds)) {
      const open = Object.values(k.fields).filter((f) => f.d.type !== "serial" && !f.d.auto);
      const all = (fields: ReadonlyArray<Field>, left: boolean) =>
        product(
          fields.map((f) => [
            f.name,
            [...valuesOf(k, f, s), ...(left && f.start ? [undefined] : [])],
          ]),
        );
      if (s.by[k.name]!.length < (most[k.name] ?? 0))
        for (const given of all(open, true)) out.push({ do: "add", kind: k.name, with: given });
      for (const r of s.by[k.name]!) {
        if (r.undone) continue;
        if (k.d.posted) {
          out.push({ do: "reverse", id: r.id });
          continue;
        }
        for (const given of all(
          open.filter((f) => !f.d.part),
          false,
        )) {
          const now = Object.entries(given).filter(
            ([f, v]) => JSON.stringify(v) !== JSON.stringify(r.f[f] ?? null),
          );
          if (now.length) out.push({ do: "edit", id: r.id, with: Object.fromEntries(now) });
        }
        for (const [by, move] of Object.entries(k.d.moves ?? {}))
          if (move.from.includes(r.stage))
            for (const given of all(
              (move.asks ?? []).map((f) => k.fields[f]!),
              false,
            ))
              out.push({ do: "move", id: r.id, by, with: given });
      }
    }
    return out;
  };
}

const told = (did: Did): string => {
  if (did.do === "day") return `The day is now ${did.to}`;
  if (did.do === "reverse") return `Reverse ${did.id}`;
  const given = Object.entries(did.with ?? {})
    .map(([f, v]) => `${f} ${v === null ? "left empty" : String(v)}`)
    .join(", ");
  const what =
    did.do === "add"
      ? `Add ${did.kind}`
      : did.do === "edit"
        ? `Change ${did.id}`
        : `${did.by} ${did.id}`;
  return given ? `${what} (${given})` : what;
};
/** A person who is asked "is it the same one?" says that it is another. */
const act = (c: C, s: State, who: Who, cmd: Cmd): Answer => {
  const a = decide(c, s, who, [cmd]);
  return "ask" in a && cmd.do === "add" ? decide(c, s, who, [{ ...cmd, notSameAs: a.ask }]) : a;
};
const nothing = (v: Cell | undefined) =>
  v == null || v === 0 || (typeof v === "object" && Object.values(v).every((x) => x === 0));
const sameAmount = (a: Cell | undefined, b: Cell | undefined) =>
  (nothing(a) && nothing(b)) || JSON.stringify(a) === JSON.stringify(b);

/** Whether a formula is nothing but posted amounts added up, however many values it passes through; and which kinds post them. */
function postedIn(c: C, n: Node): ReadonlySet<string> | undefined {
  if (n.op === "value") return postedIn(c, c.kinds[n.kind]!.values[n.name]!.node);
  if (n.op === "round") return postedIn(c, n.a);
  if (n.op === "bin" && (n.o === "+" || n.o === "-")) {
    const [a, b] = [postedIn(c, n.a), postedIn(c, n.b)];
    return a && b ? new Set([...a, ...b]) : undefined;
  }
  if (n.op !== "agg" || n.fn !== "sum") return undefined;
  return c.kinds[n.kind]!.d.posted ? new Set([n.kind]) : postedIn(c, n.item!);
}

/** `live` are records an earlier version left behind: anything could be there when this one starts. */
export function reference(
  def: Def | ReadonlyArray<Def>,
  bounds: Bounds,
  live: ReadonlyArray<State> = [],
): Searched {
  const { c, problems } = compile(def);
  if (problems.length) throw new Error(problems.map((p) => `${p.place}: ${p.message}`).join("\n"));
  const every = askers(c, bounds);
  // Fewer values may hide a fault, but must never invent one: a way out may use any.
  const anything = askers(c, bounds, true);
  const mostStates = bounds.states ?? 60_000;
  const kinds = Object.values(c.kinds);
  const readsFacts = formulasOf(c)
    .flatMap(everyNode)
    .some((n) => n.op === "fact");
  const exactly = (s: State) =>
    s.today +
    JSON.stringify(
      Object.values(s.by).map((rs) =>
        rs.map((r) => [
          r.stage,
          !!r.undone,
          r.cur,
          Object.entries(r.f)
            .filter(([, v]) => v !== null)
            .toSorted(),
          readsFacts ? [r.by, r.at, r.changed, r.since] : 0,
        ]),
      ),
    );
  const seen: Seen[] = [];
  const index = new Map<string, number>();
  const found = new Map<string, Finding>();
  const trail = (i: number, last?: Did): string[] => {
    const steps = last ? [told(last)] : [];
    let at = seen[i]!;
    for (; at.via; at = seen[at.via.from]!) steps.unshift(told(at.via.did));
    const began = Object.values(at.s.by).flat();
    if (began.length)
      steps.unshift(`Live already: ${began.map((r) => `${r.id} ${r.stage}`).join(", ")}`);
    return steps;
  };
  const report = (law: RefLaw, at: string, say: string, steps: () => string[]) => {
    const key = `${law} ${at}`;
    if (!found.has(key)) found.set(key, { law, at, say, steps: steps() });
  };

  type Total = { at: string; kind?: string; node: Node; from: ReadonlySet<string> };
  const totals: Total[] = [];
  const watch = (at: string, node: Node, kind?: string) => {
    for (const n of new Set([node, ...topAggs(node)])) {
      const from = postedIn(c, n);
      if (from) totals.push({ at, node: n, from, ...(kind ? { kind } : {}) });
    }
  };
  for (const [f, { node }] of Object.entries(c.figures)) watch(`figures.${f}`, node);
  for (const k of kinds)
    for (const v of Object.values(k.values))
      watch(`kinds.${k.name}.values.${v.name}`, v.node, k.name);
  const amounts = (s: State) => {
    const x = cx(c, s, OWNER.id);
    return totals.map((t): Record<string, Cell> =>
      t.kind
        ? Object.fromEntries(s.by[t.kind]!.map((r) => [r.id, run(x, t.node, r)]))
        : { all: run(x, t.node) },
    );
  };

  const happened = new Set<string>();
  const enter = (s: State, days: number, via?: Edge): void => {
    const key = exactly(s);
    const had = index.get(key);
    if (had !== undefined) {
      if (via && had !== via.from) seen[had]!.into.push(via);
      return;
    }
    if (seen.length >= mostStates)
      throw new Error(`More than ${mostStates} situations: make the definition or bounds smaller.`);
    index.set(key, seen.length);
    seen.push({ s, days, into: via ? [via] : [], ...(via ? { via } : {}) });
    for (const r of Object.values(s.by).flat())
      if (r.stage) happened.add(`kinds.${r.kind}.stages.${r.stage}`);
    const x = cx(c, s, OWNER.id);
    for (const [f, { node }] of Object.entries(c.figures)) {
      if (!nothing(run(x, node))) happened.add(`figures.${f}`);
      for (const a of topAggs(node))
        if (a.on)
          for (const r of counted(x, a, {} as never))
            if (run(x, a.on, r) === null && !(a.item && nothing(run(x, a.item, r))))
              report("period", `figures.${f}`, `${r.id} is in the total and in no period.`, () =>
                trail(seen.length - 1),
              );
    }
  };
  enter(empty(c, START), 0);
  for (const s of live) enter({ ...s, by: { ...empty(c, START).by, ...s.by } }, 0);
  for (let i = 0; i < seen.length; i++) {
    const { s, days } = seen[i]!;
    const was = amounts(s);
    const before = cx(c, s, OWNER.id);
    const moved = (now: State, did: Did, posting?: string) => {
      for (const [n, after] of amounts(now).entries()) {
        const t = totals[n]!;
        if (posting && t.from.has(posting)) continue;
        for (const [id, v] of Object.entries(was[n]!))
          if (!sameAmount(v, after[id]))
            report(
              "posted",
              t.at,
              `It goes from ${JSON.stringify(v)} to ${JSON.stringify(after[id])}, and nothing was added or reversed.`,
              () => trail(i, did),
            );
      }
    };
    for (const cmd of every(s, bounds.most)) {
      const a = act(c, s, OWNER, cmd);
      if ("no" in a) {
        happened.add(`${a.at ?? (cmd.do === "add" ? cmd.kind : kindOfId(cmd.id))}!${a.rule}`);
        continue;
      }
      if (!("ok" in a)) continue;
      const now = a.wrote[0]!;
      const k = c.kinds[now.kind]!;
      if (cmd.do === "add") happened.add(`kinds.${k.name}`);
      if (cmd.do === "move") happened.add(`kinds.${k.name}.moves.${cmd.by}`);
      moved(a.state, cmd, k.d.posted ? k.name : undefined);
      const after = cx(c, a.state, OWNER.id);
      for (const w of kinds.flatMap((o) =>
        a.state.by[o.name]!.flatMap((r) =>
          waitsFor(after, o, r).map((one) => ({ ...one, kind: o, rec: r })),
        ),
      )) {
        const old = find(s, w.id);
        const had = old && waitsFor(before, w.kind, old).some((o) => o.wait === w.wait);
        if (w.who === null && !had)
          report("holder", `kinds.${w.kind.name}.waits`, `${w.id} waits on nobody.`, () =>
            trail(i, cmd),
          );
      }
      if (cmd.do === "add" && k.d.posted) {
        const again = decide(c, a.state, OWNER, [cmd]);
        const sure = "ask" in again && act(c, a.state, OWNER, cmd);
        const oneEach = k.unique?.fields.every((f) => k.fields[f]!.ty.t === "link");
        if ("ok" in again)
          report("alike", `kinds.${k.name}.same`, "Entered twice, it counts twice.", () =>
            trail(i, cmd),
          );
        for (const no of [again, sure])
          if (no && "no" in no && ["same", "unique", "apart"].includes(no.rule) && !oneEach)
            report("alike", `kinds.${k.name}.${no.rule}`, "A second, real one is refused.", () =>
              trail(i, cmd),
            );
      }
      enter(a.state, days, { from: i, did: cmd });
    }
    if (days < (bounds.days ?? 0)) {
      const to = addDate(s.today, 1, "days")!;
      const later = { ...s, today: to };
      moved(later, { do: "day", to });
      enter(later, days + 1, { from: i, did: { do: "day", to } });
    }
  }

  // Backwards from every situation where a record is finished. Taking back what truly happened is not a way to finish.
  const roomy = Object.fromEntries(
    kinds.map((k) => [k.name, (bounds.most[k.name] ?? 0) + (bounds.room ?? 1)]),
  );
  const canFinish = (from: State, id: string, good: ReadonlySet<number>): boolean => {
    const k = c.kinds[kindOfId(id)]!;
    const met = new Set([exactly(from)]);
    const queue = [from];
    const waits = [1, 2, 3]
      .map((n) => addDate(from.today, n, "days")!)
      .concat("2027-01-02", "2099-01-01");
    for (const s of queue) {
      for (const today of bounds.days ? waits : [])
        if (today > s.today) {
          const later = { ...s, today };
          if (isDone(cx(c, later, OWNER.id), k, find(later, id)!)) return true;
          const key = exactly(later);
          if (!met.has(key)) queue.push(later);
          met.add(key);
        }
      for (const cmd of anything(s, roomy)) {
        if (cmd.do === "reverse") continue;
        const a = act(c, s, OWNER, cmd);
        if (!("ok" in a)) continue;
        if (isDone(cx(c, a.state, OWNER.id), k, find(a.state, id)!)) return true;
        const key = exactly(a.state);
        const known = index.get(key);
        if (known !== undefined && good.has(known)) return true;
        if (met.has(key)) continue;
        if (met.size >= mostStates)
          throw new Error(`Looking for a way to finish ${id} is too big.`);
        met.add(key);
        queue.push(a.state);
      }
    }
    return false;
  };
  for (const k of kinds) {
    if (!k.done) continue;
    for (let n = 1; n <= (bounds.most[k.name] ?? 0); n++) {
      const id = `${k.name}:${n}`;
      const good = new Set<number>();
      const spread = (from: number[]) => {
        for (let at = from.pop(); at !== undefined; at = from.pop())
          for (const e of seen[at]!.into)
            if (e.did.do !== "reverse" && !good.has(e.from) && find(seen[e.from]!.s, id)) {
              good.add(e.from);
              from.push(e.from);
            }
      };
      const open: number[] = [];
      for (const [i, { s }] of seen.entries()) {
        const r = find(s, id);
        if (r && isDone(cx(c, s, OWNER.id), k, r)) good.add(i);
        else if (r) open.push(i);
      }
      spread([...good]);
      for (const i of open) {
        if (good.has(i)) continue;
        const { stage } = find(seen[i]!.s, id)!;
        const at = `kinds.${k.name}${stage ? `.stages.${stage}` : ".done"}`;
        if (found.has(`finish ${at}`)) continue;
        if (canFinish(seen[i]!.s, id, good)) {
          good.add(i);
          spread([i]);
        } else report("finish", at, `Nothing anybody can do finishes ${id}.`, () => trail(i));
      }
    }
  }

  const unused = (at: string, say: string) => report("dead", at, say, () => []);
  for (const k of kinds) {
    if (!bounds.most[k.name]) continue;
    const at = `kinds.${k.name}`;
    for (const place of [
      at,
      ...k.stages.map((stage) => `${at}.stages.${stage}`),
      ...Object.keys(k.d.moves ?? {}).map((by) => `${at}.moves.${by}`),
    ])
      if (!happened.has(place)) unused(place, "It never happens.");
    for (const rule of [
      ...k.rules.map((r) => r.name),
      ...(k.unique ? ["unique"] : []),
      ...(k.apart ? ["apart"] : []),
    ])
      if (!happened.has(`${k.name}!${rule}`))
        unused(
          `${at}.${rule === "unique" || rule === "apart" ? rule : `rules.${rule}`}`,
          "It never refuses anything.",
        );
  }
  for (const f of Object.keys(c.figures))
    if (!happened.has(`figures.${f}`)) unused(`figures.${f}`, "It is never anything but nothing.");

  readers(c, seen, every, bounds, report, trail);
  return { found: [...found.values()], states: seen.length, met: seen.map((one) => one.s) };
}

/** Each role, and each two roles one person may hold, against the same company without the records that person can't open. */
function readers(
  c: C,
  seen: ReadonlyArray<Seen>,
  every: (s: State, most: Bounds["most"]) => Cmd[],
  bounds: Bounds,
  report: (law: RefLaw, at: string, say: string, steps: () => string[]) => void,
  trail: (i: number, last?: Did) => string[],
) {
  const names = Object.keys(c.roles);
  const holdings = names.flatMap((a, i) => [[a], ...names.slice(i + 1).map((b) => [a, b])]);
  for (const roles of holdings) {
    const who: Who = { id: "ana", owner: false, roles };
    const by = roles.join("+");
    for (const [i, { s }] of seen.entries()) {
      const see = seer(c, s, who)!;
      const bare: State = {
        ...s,
        by: Object.fromEntries(Object.entries(s.by).map(([k, rs]) => [k, rs.filter(see)])),
      };
      if (Object.keys(s.by).every((k) => s.by[k]!.length === bare.by[k]!.length)) continue;
      // A hidden record that decides which others they see is one fault, and it would show up in every answer.
      const still = seer(c, bare, who)!;
      const comes = Object.values(bare.by)
        .flat()
        .find((r) => !still(r));
      if (comes) {
        report(
          "hidden",
          `roles.${by}.${comes.kind}.see`,
          `They see ${comes.id} only because of a record they can't open.`,
          () => trail(i),
        );
        continue;
      }
      const [full, less] = [view(c, s, who), view(c, bare, who)];
      for (const part of ["figures", "months", "lists", "records"] as const)
        for (const [name, v] of Object.entries(full[part]))
          if (JSON.stringify(v) !== JSON.stringify(less[part][name]))
            report(
              "hidden",
              `roles.${by}.${name}`,
              `${JSON.stringify(v)} with the hidden records, ${JSON.stringify(less[part][name])} without.`,
              () => trail(i),
            );
      for (const cmd of every(s, bounds.most)) {
        if (cmd.do !== "add" && !see(find(s, cmd.id)!)) continue;
        const [a, b] = [act(c, s, who, cmd), act(c, bare, who, cmd)];
        const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
        const answer = (x: Answer) => ("ok" in x ? "Yes." : "no" in x ? x.no : "The same one?");
        if (answer(a) !== answer(b)) {
          const refused = "ok" in a ? act(c, bare, OWNER, cmd) : act(c, s, OWNER, cmd);
          const rule = "no" in refused ? `${refused.at ?? kind}.${refused.rule}` : kind;
          report(
            "told",
            `roles.${by}.${rule}`,
            `"${answer(a)}" with, "${answer(b)}" without.`,
            () => trail(i, cmd),
          );
        } else if ("ok" in a && "ok" in b) {
          // What the app filled in by itself, as this person then reads it.
          const id = a.wrote[0]!.id;
          const row = (x: State) => view(c, x, who).records[kind]?.find((r) => r.id === id) ?? {};
          const [x, y] = [row(a.state), row(b.state)];
          const start = row(s);
          const other = row(bare);
          for (const f of Object.keys(c.kinds[kind]!.fields))
            if (
              JSON.stringify(x[f]) !== JSON.stringify(y[f]) &&
              JSON.stringify(start[f]) === JSON.stringify(other[f])
            )
              report(
                "told",
                `roles.${by}.${kind}.${f}`,
                `The app fills in ${JSON.stringify(x[f])} with the hidden records, ${JSON.stringify(y[f])} without.`,
                () => trail(i, cmd),
              );
        }
      }
    }
  }
}
