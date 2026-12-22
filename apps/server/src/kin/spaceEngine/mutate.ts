// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// mutate.ts: breaks a definition one small way at a time and asks who notices: the types, its own stories, or the laws.
import { compile, type Def } from "./lang.ts";
import { check, QUICK } from "./check.ts";
import { playExamples } from "./examples.ts";
type M = { say: string; make: (d: any) => void };
const terms = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0,
    from = 0,
    q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'") q = !q;
    if (q) continue;
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (!depth && i && (ch === "+" || ch === "-") && s[i - 1] === " ") {
      out.push(s.slice(from, i));
      from = i;
    }
  }
  out.push(s.slice(from));
  return out.map((x) => x.trim());
};
function texts(s: string): [string, string][] {
  const out: [string, string][] = [],
    at = (re: RegExp, to: (m: string) => string, what: string) => {
      for (const m of s.matchAll(re))
        out.push([
          `${what} "${m[0].trim()}"`,
          s.slice(0, m.index) + to(m[0]) + s.slice(m.index! + m[0].length),
        ]);
    };
  at(/ where [^()]*(\([^()]*\)[^()]*)*(?=\))/g, () => "", "drop the filter");
  at(/ < /g, () => " <= ", "edge");
  at(/ <= /g, () => " < ", "edge");
  at(/ > /g, () => " >= ", "edge");
  at(/ >= /g, () => " > ", "edge");
  at(/ = /g, () => " != ", "opposite");
  at(/ != /g, () => " = ", "opposite");
  at(/ and /g, () => " or ", "and/or");
  at(/ or /g, () => " and ", "or/and");
  const ts = terms(s);
  if (ts.length > 1)
    ts.forEach((t, i) => {
      const rest = ts
        .filter((_, j) => j !== i)
        .join(" ")
        .replace(/^\+ /, "");
      if (!rest.startsWith("-")) out.push([`drop the part "${t.slice(0, 40)}"`, rest]);
    });
  return out;
}
export function mutants(def: Def): M[] {
  const out: M[] = [],
    text = (path: string[], what: string) => {
      const get = (d: any) => path.slice(0, -1).reduce((o, k) => o[k], d),
        last = path.at(-1)!;
      for (const [say, s] of texts(get(def)[last]))
        out.push({
          say: `${what}: ${say}`,
          make: (d) => {
            get(d)[last] = s;
          },
        });
    };
  for (const f of Object.keys(def.figures ?? {})) text(["figures", f], `figures.${f}`);
  for (const [k, d] of Object.entries(def.kinds)) {
    for (const v of Object.keys(d.values ?? {})) text(["kinds", k, "values", v], `${k}.${v}`);
    for (const r of Object.keys(d.rules ?? {})) {
      text(["kinds", k, "rules", r, "is"], `${k} rule ${r}`);
      out.push({
        say: `${k}: drop the rule ${r}`,
        make: (x) => {
          delete x.kinds[k].rules[r];
        },
      });
    }
    if (d.done) text(["kinds", k, "done"], `${k}.done`);
    for (const q of ["unique", "same", "apart"] as const)
      if (d[q])
        out.push({
          say: `${k}: drop ${q}`,
          make: (x) => {
            delete x.kinds[k][q];
          },
        });
    for (const [s, x] of Object.entries(d.stages ?? {}))
      if (x?.locks)
        out.push({
          say: `${k}: ${s} no longer locks`,
          make: (y) => {
            delete y.kinds[k].stages[s].locks;
          },
        });
    for (const [m, x] of Object.entries(d.moves ?? {})) {
      for (const a of x.asks ?? [])
        out.push({
          say: `${k}.${m} no longer asks ${a}`,
          make: (y) => {
            y.kinds[k].moves[m].asks = x.asks!.filter((b) => b !== a);
          },
        });
      if (x.from.length > 1)
        for (const f of x.from)
          out.push({
            say: `${k}.${m} no longer starts from ${f}`,
            make: (y) => {
              y.kinds[k].moves[m].from = x.from.filter((b) => b !== f);
            },
          });
    }
  }
  return out;
}
export function whoNotices(def: Def, laws = true) {
  const base = new Set(
      check(def, { limits: { ...QUICK, ms: 5000 } }).found.map((f) => f.law + f.at),
    ),
    out = { all: 0, types: 0, stories: 0, laws: 0, either: 0, none: [] as string[], storyMs: 0 };
  for (const m of mutants(def)) {
    const d = structuredClone(def);
    m.make(d);
    out.all++;
    const { c, problems } = compile(d);
    if (problems.length) {
      out.types++;
      continue;
    }
    const t = performance.now(),
      s = playExamples(c).length > 0;
    out.storyMs += performance.now() - t;
    const l = laws && check(d, { limits: QUICK }).found.some((f) => !base.has(f.law + f.at));
    if (s) out.stories++;
    if (l) out.laws++;
    if (s || l) out.either++;
    else out.none.push(m.say);
  }
  return out;
}
if (import.meta.main) {
  const { load } = await import("./plants.ts");
  for (const f of (
    process.argv[2] ?? "defs/tasks,defs/invoices,defs/clinic,defs/shop,defs/admissions"
  ).split(",")) {
    const r = whoNotices(load(f + ".json"));
    console.log(
      `${f}: ${r.all} breaks; types ${r.types}; of the other ${r.all - r.types}: stories ${r.stories}, laws ${r.laws}, either ${r.either}, nobody ${r.none.length}; stories took ${r.storyMs.toFixed(0)} ms in all`,
    );
    if (process.argv.includes("-v")) for (const x of r.none) console.log("   nobody:", x);
  }
}
