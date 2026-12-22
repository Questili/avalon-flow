// join.ts: several Spaces read as one company, remembering which Space each part came from.
import type { Def } from "../lang.ts";
import type { CheckReport, Source } from "../types.ts";
import { yaml } from "../yaml.ts";

export type Joined = { readonly def: Def; readonly place: (at: string) => string };
type Bad = { readonly problems: CheckReport["problems"] };
type Loose = Record<string, any>;

export function joinSources(sources: ReadonlyArray<Source>): Joined | Bad {
  const problems: Array<CheckReport["problems"][number]> = [];
  const bad = (space: string, say: string) => problems.push({ place: space, say, fits: [] });
  const spaces: Array<{ space: string; def: Loose }> = [];
  for (const { space, body } of sources)
    try {
      const def = (body.trimStart().startsWith("{") ? JSON.parse(body) : yaml(body)) as Loose;
      if (def === null || typeof def !== "object" || !def.kinds) bad(space, "This has no kinds.");
      else spaces.push({ space, def });
    } catch (error) {
      bad(space, error instanceof Error ? error.message : "This can't be read.");
    }
  if (problems.length) return { problems };
  const home = new Map<string, string>();
  const all: Loose = { space: "company", name: "Company", kinds: {}, figures: {}, roles: {}, screens: {}, examples: [] };
  for (const { space, def } of spaces)
    for (const [kind, k] of Object.entries(def.kinds)) {
      if (home.has(kind)) bad(space, `${home.get(kind)} already has ${kind}. Use that one, or name this differently.`);
      home.set(kind, space);
      all.kinds[kind] = structuredClone(k);
    }
  const added = new Map<string, string>();
  for (const { space, def } of spaces)
    for (const [kind, extra] of Object.entries<Loose>(def.uses ?? {}))
      for (const part of ["fields", "values"])
        for (const [name, value] of Object.entries(extra?.[part] ?? {})) {
          if (!all.kinds[kind]) bad(space, `This uses ${kind}, which no Space here has.`);
          else if (all.kinds[kind][part]?.[name] !== undefined)
            bad(space, `This adds ${name} to ${kind}, which already has it.`);
          else {
            (all.kinds[kind][part] ??= {})[name] = value;
            added.set(`kinds.${kind}.${part}.${name}`, space);
          }
        }
  const one = spaces.length === 1;
  const named = (space: string, name: string) => (one ? name : `${space}__${name}`);
  for (const { space, def } of spaces) {
    for (const [f, text] of Object.entries(def.figures ?? {})) all.figures[named(space, f)] = text;
    for (const [role, grants] of Object.entries<Loose>(def.roles ?? {}))
      all.roles[role] = { ...all.roles[role], ...grants };
    for (const [screen, blocks] of Object.entries<Loose>(def.screens ?? {}))
      all.screens[named(space, screen)] = Object.fromEntries(
        Object.entries<Loose>(blocks).map(([id, block]) => [
          id,
          block?.figures
            ? { ...block, figures: block.figures.map((f: string) => named(space, f)) }
            : block,
        ]),
      );
    for (const example of def.examples ?? [])
      all.examples.push({
        ...example,
        say: one ? example.say : `${space}: ${example.say}`,
        steps: example.steps.map((s: Loose) =>
          s.expect
            ? {
                expect: Object.fromEntries(
                  Object.entries(s.expect).map(([n, v]) => [n.includes(".") ? n : named(space, n), v]),
                ),
              }
            : s,
        ),
      });
  }
  if (problems.length) return { problems };
  const place = (at: string) => {
    for (const [prefix, space] of added) if (at.startsWith(prefix)) return `${space}: ${at}`;
    const [part, first = "", second = ""] = at.split(".");
    const space =
      part === "kinds"
        ? home.get(first)
        : part === "roles"
          ? home.get(second)
          : first.includes("__")
            ? first.slice(0, first.indexOf("__"))
            : one
              ? spaces[0]?.space
              : undefined;
    return `${space ?? "company"}: ${at.replace(`${space}__`, "")}`;
  };
  return { def: all as Def, place };
}
