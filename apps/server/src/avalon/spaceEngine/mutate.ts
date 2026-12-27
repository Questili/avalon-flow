// mutate.ts: breaks a definition one small way at a time and asks whether its own examples notice.
// A break nobody could ever meet is left out: only one that changes an answer in a situation the explorer reached counts.
import { compile, type C, type Def, type Node } from "./lang.ts";
import { CLOSED } from "./closes.ts";
import {
  checksOf,
  closedBy,
  cx,
  DECIMALS,
  homeOf,
  isDone,
  run,
  type Rec,
  type State,
} from "./engine.ts";
import { major, playExamples, trueStories } from "./examples.ts";
import { print } from "./formula.ts";
import { allReads } from "./sight.ts";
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
  readonly node?: { readonly path: Path; readonly now: Node | ReadonlyArray<string[]> };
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
    case "workdays": {
      const one: Node = { op: "lit", v: 1, ty: { t: "num", unit: "days" } };
      return [became({ op: "bin", o: "+", a: { ...n, op: "days" }, b: one, ty: n.ty })];
    }
    case "add_workdays":
      return [became({ ...n, op: "bin", o: "+" })];
    case "add_workhours": {
      const hours = { ...n.b, ty: { ...n.b.ty, unit: "hours" } } as Node;
      return [became({ ...n, op: "bin", o: "+", b: hours })];
    }
    case "workhours":
      return [became({ ...n, a: n.b, b: n.a })];
    case "agg": {
      const out = n.where && !accepts(n.where) ? [became({ ...n, where: undefined })] : [];
      if (n.from && n.to) out.push(became({ ...n, from: undefined, to: undefined }));
      return out;
    }
    default:
      return [];
  }
}
const inside = (n: Node, path: Path, out: Array<{ path: Path; n: Node }>) => {
  out.push({ path, n });
  for (const k of [
    "a",
    "b",
    "c",
    "x",
    "item",
    "on",
    "from",
    "to",
    "where",
    "by",
    "alsoBy",
    "each",
  ]) {
    const m = (n as Record<string, any>)[k];
    if (m && typeof m === "object" && "op" in m) inside(m, [...path, k], out);
  }
  return out;
};

/**
 * Two that only touch: one's last day is the other's first. A guest leaves the day the next arrives,
 * but two people can't both have the 15th off, so the author says which it is.
 */
const touching = ({ from, to }: NonNullable<C["kinds"][string]["apart"]>) => {
  if ([from, to].some(({ ty }) => ty.t !== "date" || ty.time)) return undefined;
  if (to.op === "bin" && to.o === "+" && to.b.op === "lit" && to.b.v === 1)
    return { now: to.a, say: "one could start on the last day of another" };
  const one: Node = { op: "lit", v: 1, ty: { t: "num", unit: "days" } };
  return {
    now: { op: "bin", o: "+", a: to, b: one, ty: to.ty } as Node,
    say: `one couldn't start on the day another ends (when it shouldn't, write \`to: "${print(to)} + 1"\`)`,
  };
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
    k.rules.forEach((r, i) => {
      const rule = [...base, "rules", String(i)];
      // Which stage an `always` stands at was never a formula, so nobody could have slipped in it.
      const path = [...rule, "node", ...(r.while ? ["b"] : [])];
      out.push({ at: `kinds.${kind}.${r.at}`, path, kind, rule: r.name });
    });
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
function breaks(c: C): Break[] {
  const out: Break[] = [];
  for (const place of places(c)) {
    if (place.rule && !["unique", "apart"].includes(place.rule))
      out.push({ at: place.at, say: "the rule were left out", place });
    for (const { path, n } of inside(at(c, place.path), place.path, []))
      for (const { now, say } of changes(n))
        out.push({ at: place.at, say, place, node: { path, now } });
  }
  for (const [kind, k] of Object.entries(c.kinds)) {
    const slipped = k.apart && touching(k.apart);
    if (slipped) {
      const path = ["kinds", kind, "apart", "to"];
      const place = { at: `kinds.${kind}.apart`, path, kind, rule: "apart" };
      out.push({ at: place.at, say: slipped.say, place, node: { path, now: slipped.now } });
    }
    const by = k.apart?.by ?? [];
    if (by.length > 1)
      for (const shared of by) {
        const place = { at: `kinds.${kind}.apart`, path: [], kind, rule: "apart" };
        const now = by.filter((other) => other !== shared);
        const node = { path: ["kinds", kind, "apart", "by"], now };
        out.push({
          at: place.at,
          say: `"${shared.join()}" were left out of \`each\``,
          place,
          node,
        });
      }
    for (const one of k.closings) {
      const at = `kinds.${one.by}.stages.${one.stage}.closes`;
      const place = { at, path: [one.by, one.stage], kind, rule: CLOSED };
      out.push({ at, say: `it didn't close ${kind}`, place });
    }
    for (const rule of ["unique", "apart"] as const)
      if (k[rule])
        out.push({
          at: `kinds.${kind}.${rule}`,
          say: "the rule were left out",
          place: { at: `kinds.${kind}.${rule}`, path: ["kinds", kind, rule], kind, rule },
        });
  }
  return out;
}
/** Give a slip its own path through the compiled company. All other formulas can be shared. */
const broken = (original: C, b: Break): C => {
  const c = { ...original };
  const path =
    b.node?.path ?? (b.place.rule === CLOSED ? ["kinds", b.place.kind!, "closings"] : b.place.path);
  let parent: Record<string, unknown> = c;
  for (const name of path.slice(0, -1)) {
    const child = parent[name];
    const copy = Array.isArray(child)
      ? child.slice()
      : Object.assign(Object.create(Object.getPrototypeOf(child)), child);
    parent[name] = copy;
    parent = copy;
  }
  const key = path.at(-1)!;
  if (b.node) {
    parent[key] = b.node.now;
    // Without an explicit `when`, a repeat shares the done formula. A change inside it reaches both.
    if (path[2] === "done" && path.length > 3) {
      const k = c.kinds[path[1]!]!;
      if (k.repeat && k.repeat.when === original.kinds[k.name]!.done)
        k.repeat = { ...k.repeat, when: k.done! };
    }
  } else if (b.place.rule === CLOSED) {
    const k = c.kinds[b.place.kind!]!;
    const [by, stage] = b.place.path;
    k.closings = k.closings.filter((one) => one.by !== by || one.stage !== stage);
  } else if (b.place.rule === "unique" || b.place.rule === "apart") {
    delete c.kinds[b.place.kind!]![b.place.rule];
  } else {
    parent[key] = TRUE(parent[key] as Node);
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
  if (rule === CLOSED)
    return s.by[kind]!.find((r) => !r.undone && !!closedBy(c, s, r) !== !!closedBy(d, s, r));
  if (rule) {
    const bad = (of: C) => checksOf(of).all.find((q) => q.kind === kind && q.name === rule)?.bad;
    const [p, q] = [bad(c), bad(d)];
    return s.by[kind]!.find((r) => !r.undone && (p?.(x, r) ?? false) !== (q?.(y, r) ?? false));
  }
  return s.by[kind]!.find(
    (r) => !r.undone && !same(run(x, at(c, path), r), run(y, at(d, path), r)),
  );
}
/** The records a break turns on, with only the facts its formula reads. */
const describe = (c: C, s: State, only: Rec | "figure", place: Place): string => {
  const from = place.rule === CLOSED ? undefined : at(c, place.path);
  const reads = from?.op ? allReads(c, from, place.kind ?? "") : [];
  const read = new Map<string, Set<string>>();
  for (const r of reads) {
    if (!r.kind) continue;
    read.set(r.kind, (read.get(r.kind) ?? new Set()).add(r.name));
  }
  const near = Object.values(s.by)
    .flat()
    .filter((r) => !r.undone && (only === "figure" || r.id !== only.id) && read.has(r.kind));
  return (only === "figure" ? near : [only, ...near])
    .slice(0, 5)
    .map((r) => {
      const { fields } = c.kinds[r.kind]!;
      const facts = Object.entries(r.f)
        .filter(([f, v]) => {
          const t = fields[f]?.ty.t;
          if (v === null || t === undefined || t === "text" || t === "file") return false;
          return !reads.length || read.get(r.kind)?.has(f);
        })
        .map(([f, v]) => `${f} ${fields[f]!.ty.t === "money" ? (Number(v) / 100).toFixed(2) : v}`);
      return [`${r.id}${r.stage ? ` at "${r.stage}"` : ""}`, ...facts].join(", ");
    })
    .join("; ");
};

const YAML_SAFE = /^[A-Za-z_][A-Za-z0-9_.-]*$|^\d{4}-\d\d-\d\d$/;
const YAML_WORD = /^(?:yes|no|true|false|null|on|off|y|n|~)$/i;
const yamlScalar = (v: unknown): string => {
  if (v === null) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = String(v);
  return YAML_SAFE.test(s) && !YAML_WORD.test(s) ? s : JSON.stringify(s);
};
const yamlFlow = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(yamlFlow).join(", ")}]`;
  if (v !== null && typeof v === "object")
    return `{${Object.entries(v as Record<string, unknown>)
      .map(([k, val]) => `${yamlScalar(k.replace(/^[a-z][a-z0-9_]*__/, ""))}: ${yamlFlow(val)}`)
      .join(", ")}}`;
  return yamlScalar(v);
};
/** Renders a verified example as ready-to-paste YAML under `examples:`. */
const formatExampleYaml = (ex: Example): string =>
  [
    `- say: ${yamlScalar(ex.say)}`,
    `  today: ${yamlScalar(ex.today)}`,
    ...(ex.me ? [`  me: ${yamlScalar(ex.me)}`] : []),
    ...(ex.people ? [`  people: ${yamlFlow(ex.people)}`] : []),
    ...(ex.company ? [`  company: ${yamlFlow(ex.company)}`] : []),
    `  steps:`,
    ...ex.steps.map((step) => `    - ${yamlFlow(step)}`),
  ].join("\n");

/** A Space can't play a story that fills in a field another one adds to its kinds, so that one keeps it. */
const examplesOf = (c: C, examples: ReadonlyArray<Example>) => {
  const [adder] = examples.flatMap(({ steps }) =>
    steps.flatMap((step) =>
      Object.keys((step.add && step.with) || {}).flatMap(
        (field) => c.kinds[step.add!]?.fields[field]?.from ?? [],
      ),
    ),
  );
  return adder === undefined ? "examples" : `examples of ${adder}`;
};

const asId = (id: string) => id.replace(":", "_");
const pathSteps = (c: C, seen: Seen): Array<Record<string, unknown>> | undefined => {
  const path = seen.path();
  if (!path) return undefined;
  const major1 = (kind: string, given: Record<string, unknown> = {}) =>
    Object.fromEntries(
      Object.entries(given)
        .filter(([, v]) => v !== undefined)
        .map(([f, v]) => {
          const t = c.kinds[kind]!.fields[f]?.ty.t;
          if (v === null) return [f, null];
          if (t === "money") {
            const cur = typeof given.currency === "string" ? given.currency : homeOf(seen.s);
            return [f, Number(v) / 10 ** (DECIMALS[cur] ?? 2)];
          }
          if (t === "link") return [f, asId(String(v))];
          if (t === "links" && Array.isArray(v)) return [f, v.map((one) => asId(String(one)))];
          return [f, v];
        }),
    );
  const count: Record<string, number> = {};
  return path.map((cmd) => {
    if (cmd.do === "add") {
      count[cmd.kind] = (count[cmd.kind] ?? 0) + 1;
      const fields = major1(cmd.kind, cmd.with);
      return {
        add: cmd.kind,
        as: `${cmd.kind}_${count[cmd.kind]}`,
        ...(Object.keys(fields).length ? { with: fields } : {}),
      };
    }
    const kind = cmd.id.slice(0, cmd.id.lastIndexOf(":"));
    if (cmd.do === "edit") return { edit: asId(cmd.id), with: major1(kind, cmd.with) };
    if (cmd.do === "move") {
      const fields = major1(kind, cmd.with);
      return {
        move: asId(cmd.id),
        by: cmd.by,
        ...(Object.keys(fields).length ? { with: fields } : {}),
      };
    }
    return { reverse: asId(cmd.id) };
  });
};

/** Stages no example ever reaches, or reaches without saying whether the record is finished there. */
function unshownStages(
  c: C,
  reached: ReadonlyArray<Seen>,
  examples: ReadonlyArray<Example>,
): Unnoticed[] {
  const said = new Set<string>();
  for (const ex of examples) {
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
          .map((stage) => {
            let ready: Example | undefined;
            let done: boolean | undefined;
            for (const seen of reached) {
              const hit = seen.s.by[k.name]?.find((r) => !r.undone && r.stage === stage);
              if (!hit) continue;
              const isIt = isDone(cx(c, seen.s, "owner"), k, hit);
              done ??= isIt;
              const steps = pathSteps(c, seen);
              if (!steps) continue;
              const candidate: Example = {
                say: `${k.name} at ${stage} is ${isIt ? "finished" : "not finished"}`,
                today: seen.s.today,
                steps: [...steps, { expect: { [`${asId(hit.id)}.done`]: isIt } }],
              };
              if (!playExamples(c, { ...c.def, examples: [candidate] }).length) {
                ready = candidate;
                break;
              }
            }
            const snippet = ready
              ? `\nPaste under ${examplesOf(c, [ready])} (check the expected answer):\n${formatExampleYaml(ready)}`
              : `\nAdd an expect step once a record reaches "${stage}"${done === undefined ? ", saying whether its `done` is true or false." : `, such as this (check the answer):\n  - {expect: {${k.name}_1.done: ${done}}}`}`;
            return {
              at: `kinds.${k.name}.stages.${stage}`,
              say: `No example says whether one of the ${k.name} at "${stage}" is finished.${snippet}`,
              steps: [],
            };
          })
      : [],
  );
}

const reader = (c: C, x: ReturnType<typeof cx>) => {
  const words = (kind: string, name: string, r: Rec) => {
    const value = c.kinds[kind]!.values[name];
    const ty = (value?.node ?? c.kinds[kind]!.fields[name])!.ty;
    if (value && ty.t === "link") {
      const to = run(x, value.node, r);
      return to === null ? null : asId(String(to));
    }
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
  const steps = pathSteps(c, seen);
  if (!steps) return undefined;
  const base = {
    say: `Settles ${b.at.replace(/^[a-z][a-z0-9_]*__/, "")}`,
    today: seen.s.today,
    ...(seen.s.company ? { company: { ...seen.s.company } } : {}),
  };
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
    if (value) put(`${asId(hit.id)}.${value}`, read.words(hit.kind, value, hit));
    if (!value || all) put(`${asId(hit.id)}.done`, isDone(x, k!, hit));
    if (all)
      for (const v of Object.keys(k!.values))
        put(`${asId(hit.id)}.${v}`, read.words(hit.kind, v, hit));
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
  // One that is untrue unbroken would be untrue of every slip, and so notice none.
  const sound = trueStories(c);
  const ordered = sound.slice();
  const open = new Map<
    string,
    {
      at: string;
      says: string[];
      examples: Example[];
      fallback: string;
      steps: string[];
    }
  >();
  const drafts: Example[] = [];
  let caught = 0;
  for (const [i, b] of all.entries()) {
    opts.onBreak?.(i, all.length);
    const d = broken(c, b);
    const told = (examples: Example[] | undefined) =>
      playExamples(d, { ...c.def, examples: examples ?? [] }).length > 0;
    // Nearby slips often fail the same example. Try it first next time.
    const hit = ordered.findIndex((ex) => told([ex]));
    if (hit !== -1) {
      if (hit > 0) ordered.unshift(...ordered.splice(hit, 1));
      caught++;
      continue;
    }
    const alreadyForPlace = told(open.get(b.at)?.examples);
    let where: { s: State; hit: Rec | "figure"; steps: string[] } | undefined;
    let drafted: Example | undefined;
    let tries = 0;
    const maxTries = opts.draft ? 60 : 15;
    const look = (seen: Seen, isRefused: boolean): boolean => {
      if (b.place.only && !isRefused) {
        const last = seen.path()?.at(-1);
        if (!last || (last.do === "move" ? last.by : last.do) !== b.place.only) return false;
      }
      const hit = differs(c, d, b, seen.s);
      if (!hit) return false;
      where ??= { s: seen.s, hit, steps: seen.steps() };
      if (alreadyForPlace || ++tries > maxTries) return true;
      const example = draftExample(c, b, seen, hit, isRefused, opts.draft === true);
      if (!example || playExamples(c, { ...c.def, examples: [example] }).length || !told([example]))
        return false;
      drafts.push(example);
      drafted = example;
      return true;
    };
    const wrong = `${b.place.kind ?? ""}.${b.place.rule ?? ""}`;
    if (!(refused.get(wrong) ?? []).some((seen) => look(seen, true)))
      reached.some((seen) => look(seen, false));
    if (!where) continue;
    const have = open.get(b.at);
    if (have) {
      if (!have.says.includes(b.say)) have.says.push(b.say);
      if (drafted) have.examples.push(drafted);
    } else
      open.set(b.at, {
        at: b.at,
        says: [b.say],
        examples: drafted ? [drafted] : [],
        fallback: `Add one that settles it, such as on ${where.s.today}: ${describe(c, where.s, where.hit, b.place)}.`,
        steps: where.steps,
      });
  }
  const canShow = ({ at: place }: Unnoticed) => {
    const [, kind, , stage] = place.split(".");
    return asksAbout(place) && !opts.liveOnly?.has(`${kind}.${stage}`);
  };
  const found: Unnoticed[] = [
    ...unshownStages(c, reached, sound).filter(canShow),
    ...[...open.values()].map(({ at: place, says, examples, fallback, steps }) => {
      const lead =
        says.length === 1
          ? `No example would notice if ${says[0]}.`
          : says.length <= 3
            ? `No example would notice if ${says.join("; or if ")}.`
            : `No example would notice any of these ${says.length} slips:\n${says.map((one) => `  - if ${one}`).join("\n")}`;
      const tail = examples.length
        ? `\nPaste under ${examplesOf(c, examples)} (check the expected answers):\n${examples.map(formatExampleYaml).join("\n")}`
        : ` ${fallback}`;
      return { at: place, say: `${lead}${tail}`, steps };
    }),
  ];
  return { found, tried: all.length, caught, drafts };
}
