// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// Loads the four Spaces as one company, checks every name and type, runs their stories, then the access checks.
// Run: node work-definitions/check/run.ts   (engine files here are a copy of ../../../spike-engine, with one change: see roles.ts)
import { readFileSync } from "node:fs";
import { compile, type Def } from "./lang.ts";
import { playExamples } from "./examples.ts";
import { yaml } from "./yaml.ts";
import { access } from "./access.ts";
export const NAMES = ["clients", "projects", "tasks", "deals"];
const read = (n: string) =>
  yaml(readFileSync(`${import.meta.dirname}/../${n}.yaml`, "utf8")) as any;
export function company(names = NAMES): Def {
  const defs = names.map(read),
    all: any = {
      space: "company",
      name: "Company",
      kinds: {},
      figures: {},
      roles: {},
      screens: {},
      examples: [],
    };
  for (const d of defs) Object.assign(all.kinds, structuredClone(d.kinds));
  for (const d of defs)
    for (const [k, x] of Object.entries<any>(d.uses ?? {}))
      for (const part of ["fields", "values"])
        for (const [f, v] of Object.entries(x?.[part] ?? {})) {
          if (!all.kinds[k]) throw new Error(`${d.space} uses ${k}, which no Space has.`);
          if (all.kinds[k][part]?.[f] !== undefined)
            throw new Error(`${d.space} adds ${k}.${f}, which is already there.`);
          (all.kinds[k][part] ??= {})[f] = v;
        }
  for (const d of defs)
    for (const [f, src] of Object.entries(d.figures ?? {})) all.figures[`${d.space}__${f}`] = src;
  for (const d of defs)
    for (const [r, g] of Object.entries(d.roles ?? {}))
      all.roles[r] = { ...all.roles[r], ...(g as object) };
  for (const d of defs)
    for (const [s, x] of Object.entries<any>(d.screens ?? {}))
      all.screens[`${d.space}__${s}`] = Object.fromEntries(
        Object.entries<any>(x).map(([b, y]) => [
          b,
          y?.figures ? { ...y, figures: y.figures.map((f: string) => `${d.space}__${f}`) } : y,
        ]),
      );
  for (const d of defs)
    for (const e of d.examples ?? [])
      all.examples.push({
        ...e,
        say: `${d.space}: ${e.say}`,
        steps: e.steps.map((st: any) =>
          st.expect
            ? {
                expect: Object.fromEntries(
                  Object.entries(st.expect).map(([n, v]) => [
                    n.includes(".") ? n : `${d.space}__${n}`,
                    v,
                  ]),
                ),
              }
            : st,
        ),
      });
  return all;
}
if (process.argv[1] === import.meta.filename) {
  const def = company(),
    { c, problems } = compile(def);
  for (const p of problems)
    console.log("PROBLEM", p.place, p.message, p.fits.slice(0, 4).join(" | "));
  if (problems.length) process.exit(1);
  const steps = def.examples!.reduce((n, e) => n + e.steps.length, 0),
    wrong = playExamples(c, def);
  for (const w of wrong) console.log("WRONG", w);
  console.log(
    `${Object.keys(def.kinds).length} kinds, ${def.examples!.length} stories, ${steps} steps, ${wrong.length} wrong`,
  );
  const bad = access(c);
  console.log(`${bad.n} access checks, ${bad.wrong.length} wrong`);
  for (const w of bad.wrong) console.log("ACCESS", w);
  process.exit(wrong.length + bad.wrong.length ? 1 : 0);
}
