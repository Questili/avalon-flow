// mutate.ts: breaks a definition one small way at a time and asks whether its own examples notice.
// A break nobody could ever meet is left out: only one that changes an answer in a situation the explorer reached counts.
import { compile, type C, type Def, type Node } from "./lang.ts";
import { checksOf, cx, DECIMALS, homeOf, isDone, run, type Rec, type State } from "./engine.ts";
import { major, playExamples } from "./examples.ts";
import { print } from "./formula.ts";
import type { Seen } from "./check.ts";

export type Example = NonNullable<Def["examples"]>[number];
type Path = ReadonlyArray<string>;
type Place = {
  readonly at: string;
  readonly path: Path;
  readonly kind?: string;
  readonly rule?: string;
  readonly only?: string;
};
export type Break = {
  readonly at: string;
  readonly say: string;
  readonly place: Place;
  /** The formula as it is and as the break has it; absent when a whole rule is dropped. */
  readonly node?: { readonly path: Path; readonly now: Node };
};
export type Unnoticed = { readonly at: string; readonly say: string; readonly steps: string[] };

const at = (root: unknown, path: Path): any => path.reduce((o: any, k) => o[k], root);
const TRUE = (like: Node): Node =>
  ({
    op: "not",
    a: { op: "blank", a: { op: "lit", v: 1, ty: { t: "num" } }, ty: { t: "bool" } },
    ty: like.ty,
  }) as Node;

/** The choices a comparison lets through, when it compares a choice or a stage with fixed words. */
const accepts = (n: Node): { on: Node; all: string[]; ok: Set<string> } | undefined => {
  if (n.op === "in" && n.a.ty.t === "choice") {
    const all = n.a.ty.of;
    return { on: n.a, all, ok: new Set(all.filter((x) => n.of.includes(x) !== n.not)) };
  }
  if (n.op !== "cmp" || (n.o !== "=" && n.o !== "!=")) return undefined;
  const [on, lit] = n.b.op === "lit" ? [n.a, n.b] : [n.b, n.a];
  if (lit.op !== "lit" || on.ty.t !== "choice" || on.op === "lit") return undefined;
  const all = on.ty.of;
  return { on, all, ok: new Set(all.filter((x) => (x === lit.v) === (n.o === "="))) };
};
const EDGE = { "<": "<=", "<=": "<", ">": ">=", ">=": ">" } as const;

function changes(n: Node): Array<{ now: Node; say: string }> {
  const became = (now: Node) => ({ now, say: `"${print(n)}" read "${print(now)}"` });
  const choice = accepts(n);
  if (choice)
    return choice.all.map((x) => {
      const ok = new Set(choice.ok);
      if (!ok.delete(x)) ok.add(x);
      const of = choice.all.filter((y) => ok.has(y));
      return became({ op: "in", not: false, a: choice.on, of, ty: n.ty });
    });
  switch (n.op) {
    case "cmp":
      return [
        became({
          ...n,
          o: n.o in EDGE ? EDGE[n.o as keyof typeof EDGE] : n.o === "=" ? "!=" : "=",
        }),
      ];
    case "and":
    case "or":
      return [became(n.a), became(n.b)];
    case "not":
      return [became(n.a)];
    case "if":
      return [became(n.a), became(n.b)];
    case "bin":
      return n.o === "+" || n.o === "-"
        ? [became({ ...n, o: n.o === "+" ? "-" : "+" })]
        : [became({ ...n.a, ty: n.ty })];
    case "agg":
      return n.where && !accepts(n.where) ? [became({ ...n, where: undefined })] : [];
    default:
      return [];
  }
}
const inside = (n: Node, path: Path, out: Array<{ path: Path; n: Node }>) => {
  out.push({ path, n });
  for (const k of ["a", "b", "c", "x", "item", "on", "where"]) {
    const m = (n as Record<string, any>)[k];
    if (m && typeof m === "object" && "op" in m) inside(m, [...path, k], out);
  }
  return out;
};

/** Every formula whose meaning an example can settle. */
function places(c: C): Place[] {
  const out: Place[] = [];
  for (const f of Object.keys(c.figures))
    out.push({ at: `figures.${f}`, path: ["figures", f, "node"] });
  for (const [kind, k] of Object.entries(c.kinds)) {
    const base = ["kinds", kind];
    for (const v of Object.keys(k.values))
      out.push({ at: `kinds.${kind}.values.${v}`, path: [...base, "values", v, "node"], kind });
    k.rules.forEach((r, i) =>
      out.push({
        at: `kinds.${kind}.rules.${r.name}`,
        path: [...base, "rules", String(i), "node"],
        kind,
        rule: r.name,
      }),
    );
    for (const [step, rs] of Object.entries(k.only))
      rs.forEach((r, i) =>
        out.push({
          at: `kinds.${kind}.${step === "add" ? "" : `moves.${step}.`}only_if`,
          path: [...base, "only", step, String(i), "node"],
          kind,
          rule: r.name,
          only: step,
        }),
      );
    if (k.done) out.push({ at: `kinds.${kind}.done`, path: [...base, "done"], kind });
    for (const rule of ["unique", "apart"] as const)
      if (k[rule]?.where)
        out.push({ at: `kinds.${kind}.${rule}`, path: [...base, rule, "where"], kind, rule });
  }
  return out;
}
export function breaks(c: C): Break[] {
  const out: Break[] = [];
  for (const place of places(c)) {
    if (place.rule && !["unique", "apart"].includes(place.rule))
      out.push({ at: place.at, say: "the rule were left out", place });
    for (const { path, n } of inside(at(c, place.path), place.path, []))
      for (const { now, say } of changes(n))
        out.push({ at: place.at, say, place, node: { path, now } });
  }
  for (const [kind, k] of Object.entries(c.kinds))
    for (const rule of ["unique", "apart"] as const)
      if (k[rule])
        out.push({
          at: `kinds.${kind}.${rule}`,
          say: "the rule were left out",
          place: { at: `kinds.${kind}.${rule}`, path: ["kinds", kind, rule], kind, rule },
        });
  return out;
}
const broken = (def: Def | ReadonlyArray<Def>, b: Break): C => {
  const { c } = compile(def);
  if (b.node) {
    const owner = at(c, b.node.path.slice(0, -1));
    owner[b.node.path.at(-1)!] = b.node.now;
  } else if (b.place.rule === "unique" || b.place.rule === "apart") {
    delete c.kinds[b.place.kind!]![b.place.rule];
  } else {
    const rule = at(c, b.place.path.slice(0, -1));
    rule.node = TRUE(rule.node);
  }
  return c;
};

/** Nothing of a currency is the same as not having it. */
const told = (v: unknown): string =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? JSON.stringify(
        Object.entries(v)
          .filter(([, x]) => x !== 0)
          .toSorted(),
      )
    : JSON.stringify(v === 0 ? [] : v);
const same = (a: unknown, b: unknown) => told(a) === told(b);
/** The record, or the figure, that the break gives another answer for in this state. */
function differs(c: C, d: C, b: Break, s: State): Rec | "figure" | undefined {
  const x = cx(c, s, "owner");
  const y = cx(d, s, "owner");
  const { kind, rule, path } = b.place;
  if (!kind) return same(run(x, at(c, path)), run(y, at(d, path))) ? undefined : "figure";
  if (b.place.only)
    return s.by[kind]!.find(
      (r) => !r.undone && (run(x, at(c, path), r) === true) !== (run(y, at(d, path), r) === true),
    );
  if (rule) {
    const bad = (of: C) => checksOf(of).all.find((q) => q.kind === kind && q.name === rule)?.bad;
    const [p, q] = [bad(c), bad(d)];
    return s.by[kind]!.find((r) => !r.undone && (p?.(x, r) ?? false) !== (q?.(y, r) ?? false));
  }
  return s.by[kind]!.find(
    (r) => !r.undone && !same(run(x, at(c, path), r), run(y, at(d, path), r)),
  );
}
const describe = (c: C, s: State, only: Rec | "figure"): string => {
  const near =
    only === "figure"
      ? Object.values(s.by).flat()
      : [
          only,
          ...Object.values(s.by)
            .flat()
            .filter((r) => r.id !== only.id),
        ];
  return near
    .filter((r) => !r.undone)
    .slice(0, 5)
    .map((r) => {
      const facts = Object.entries(r.f)
        .filter(([f, v]) => {
          const t = c.kinds[r.kind]!.fields[f]?.ty.t;
          return v !== null && t !== "text" && t !== "file" && t !== undefined;
        })
        .map(
          ([f, v]) =>
            `${f} ${c.kinds[r.kind]!.fields[f]!.ty.t === "money" ? (Number(v) / 100).toFixed(2) : v}`,
        );
      return [`${r.id}${r.stage ? ` at "${r.stage}"` : ""}`, ...facts].join(", ");
    })
    .join("; ");
};

/** Stages no example ever reaches, or reaches without saying whether the record is finished there. */
function unshownStages(c: C): Unnoticed[] {
  const said = new Set<string>();
  for (const ex of c.def.examples ?? []) {
    const kindOf = new Map<string, string>();
    const stageOf = new Map<string, string>();
    const prevStageOf = new Map<string, string>();
    for (const st of ex.steps) {
      if (st.add && st.as) {
        kindOf.set(st.as, st.add);
        stageOf.set(st.as, c.kinds[st.add]?.stages[0] ?? "");
      }
      if (st.move) {
        const k = c.kinds[kindOf.get(st.move) ?? ""];
        const rawTo = k?.d.moves?.[st.by]?.to;
        const was = stageOf.get(st.move);
        const to = rawTo === "previous" ? (prevStageOf.get(st.move) ?? k?.stages[0]) : rawTo;
        if (to) {
          if (was && to !== was) prevStageOf.set(st.move, was);
          stageOf.set(st.move, to);
        }
        const mk = k?.makes[st.by];
        if (st.as && mk) {
          kindOf.set(st.as, mk.kind);
          stageOf.set(st.as, c.kinds[mk.kind]?.stages[0] ?? "");
        } else if (st.as && k?.repeat?.every) {
          kindOf.set(st.as, k.name);
          stageOf.set(st.as, k.stages[0] ?? "");
        }
      }
      for (const name of Object.keys(st.expect ?? {})) {
        const [who, what] = name.split(".");
        if (what === "done") said.add(`${kindOf.get(who!)}.${stageOf.get(who!)}`);
      }
    }
  }
  return Object.values(c.kinds).flatMap((k) =>
    k.done
      ? k.stages
          .filter((stage) => !said.has(`${k.name}.${stage}`))
          .map((stage) => ({
            at: `kinds.${k.name}.stages.${stage}`,
            say: `No example says whether one of the ${k.name} at "${stage}" is finished. Add one that expects its "done" there.`,
            steps: [],
          }))
      : [],
  );
}

const reader = (c: C, x: ReturnType<typeof cx>) => {
  const words = (kind: string, name: string, r: Rec) => {
    const value = c.kinds[kind]!.values[name];
    const ty = (value?.node ?? c.kinds[kind]!.fields[name])!.ty;
    return major(ty, value ? run(x, value.node, r) : (r.f[name] ?? null), r.cur);
  };
  return {
    words,
    figure: (f: string) => {
      const { node } = c.figures[f]!;
      return major(node.ty, run(x, node), homeOf(x.s));
    },
  };
};
const plain = (v: unknown) => v === null || typeof v !== "object";

/** An example that plays this situation and states what the definition answers in it now. Its author has to agree with each answer. */
function draftExample(
  c: C,
  b: Break,
  seen: Seen,
  hit: Rec | "figure",
  isRefused: boolean,
  all: boolean,
): Example | undefined {
  const path = seen.path();
  if (!path) return undefined;
  const as = (id: string) => id.replace(":", "_");
  const major1 = (kind: string, given: Record<string, any> = {}) =>
    Object.fromEntries(
      Object.entries(given)
        .filter(([, v]) => v !== undefined)
        .map(([f, v]) => {
          const t = c.kinds[kind]!.fields[f]?.ty.t;
          if (v === null) return [f, null];
          return [
            f,
            t === "money" ? v / 10 ** (DECIMALS[homeOf(seen.s)] ?? 2) : t === "link" ? as(v) : v,
          ];
        }),
    );
  const count: Record<string, number> = {};
  const steps: Array<Record<string, any>> = path.map((cmd) => {
    if (cmd.do === "add") {
      count[cmd.kind] = (count[cmd.kind] ?? 0) + 1;
      return {
        add: cmd.kind,
        as: `${cmd.kind}_${count[cmd.kind]}`,
        with: major1(cmd.kind, cmd.with),
      };
    }
    const kind = cmd.id.slice(0, cmd.id.lastIndexOf(":"));
    if (cmd.do === "edit") return { edit: as(cmd.id), with: major1(kind, cmd.with) };
    if (cmd.do === "move") return { move: as(cmd.id), by: cmd.by, with: major1(kind, cmd.with) };
    return { reverse: as(cmd.id) };
  });
  const base = { say: `Settles ${b.at}`, today: seen.s.today };
  if (isRefused) {
    const { as: _name, ...last } = steps.at(-1)!;
    return { ...base, steps: [...steps.slice(0, -1), { refuse: last, because: b.place.rule }] };
  }
  const x = cx(c, seen.s, "owner");
  const read = reader(c, x);
  const expect: Record<string, unknown> = {};
  const put = (name: string, v: unknown) => {
    if (plain(v) && v !== undefined) expect[name] = v;
  };
  if (hit === "figure")
    put(b.at.slice("figures.".length), read.figure(b.at.slice("figures.".length)));
  else if (!b.place.rule) {
    const k = c.kinds[hit.kind];
    const value = b.at.split(".values.")[1];
    if (value) put(`${as(hit.id)}.${value}`, read.words(hit.kind, value, hit));
    if (!value || all) put(`${as(hit.id)}.done`, isDone(x, k!, hit));
    if (all)
      for (const v of Object.keys(k!.values))
        put(`${as(hit.id)}.${v}`, read.words(hit.kind, v, hit));
  }
  if (all) for (const f of Object.keys(c.figures)) if (read.figure(f)) put(f, read.figure(f));
  return { ...base, steps: Object.keys(expect).length ? [...steps, { expect }] : steps };
}

/** What the examples leave open. Each names a situation where the right answer and a wrong one part. */
export function unnoticed(
  def: Def | ReadonlyArray<Def>,
  reached: ReadonlyArray<Seen>,
  refused: ReadonlyMap<string, Seen[]>,
  opts: {
    readonly onBreak?: (done: number, of: number) => void;
    /** Leaves out the parts of a company that are live as they are. */
    readonly asksAbout?: (at: string) => boolean;
    /** `kind.stage` that no example can reach, because only records of the live version are there. */
    readonly liveOnly?: ReadonlySet<string>;
    /** Also write the missing examples, answered as the definition answers today. */
    readonly draft?: boolean;
  } = {},
): { found: Unnoticed[]; tried: number; caught: number; drafts: Example[] } {
  const { c } = compile(def);
  const asksAbout = opts.asksAbout ?? (() => true);
  const all = breaks(c).filter((b) => asksAbout(b.at));
  const open = new Map<string, Unnoticed & { says: string[]; more: number }>();
  const drafts: Example[] = [];
  let caught = 0;
  for (const [i, b] of all.entries()) {
    opts.onBreak?.(i, all.length);
    const d = broken(def, b);
    const told = (examples: Example[] | undefined) =>
      playExamples(d, { ...c.def, examples: examples ?? [] }).length > 0;
    if (told([...(c.def.examples ?? []), ...drafts])) {
      caught++;
      continue;
    }
    let where: { s: State; hit: Rec | "figure"; steps: string[] } | undefined;
    let tries = 0;
    const look = (seen: Seen, isRefused: boolean): boolean => {
      if (b.place.only && !isRefused) {
        const last = seen.path()?.at(-1);
        if (!last || (last.do === "move" ? last.by : last.do) !== b.place.only) return false;
      }
      const hit = differs(c, d, b, seen.s);
      if (!hit) return false;
      where ??= { s: seen.s, hit, steps: seen.steps() };
      if (!opts.draft || ++tries > 60) return true;
      const example = draftExample(c, b, seen, hit, isRefused, true);
      if (!example || playExamples(c, { ...c.def, examples: [example] }).length || !told([example]))
        return false;
      drafts.push(example);
      return true;
    };
    const wrong = `${b.place.kind ?? ""}.${b.place.rule ?? ""}`;
    if (!(refused.get(wrong) ?? []).some((seen) => look(seen, true)))
      reached.some((seen) => look(seen, false));
    if (!where) continue;
    const have = open.get(b.at);
    if (have) have.more++;
    else
      open.set(b.at, {
        at: b.at,
        says: [b.say],
        more: 0,
        say: `No example would notice if ${b.say}. Add one that settles it, such as on ${where.s.today}: ${describe(c, where.s, where.hit)}.`,
        steps: where.steps,
      });
  }
  const canShow = ({ at: place }: Unnoticed) => {
    const [, kind, , stage] = place.split(".");
    return asksAbout(place) && !opts.liveOnly?.has(`${kind}.${stage}`);
  };
  const found = [...unshownStages(c).filter(canShow), ...open.values()].map(
    ({ at: place, say, steps, ...rest }) => {
      const more = "more" in rest ? (rest.more as number) : 0;
      return {
        at: place,
        say: more ? `${say} ${more} other small mistakes here would also go unnoticed.` : say,
        steps,
      };
    },
  );
  return { found, tried: all.length, caught, drafts };
}
