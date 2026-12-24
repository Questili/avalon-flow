// read.ts: the asked Spaces as one compiled company, and which Space each place belongs to.
import { compileSources } from "../company.ts";
import type { C, Def } from "../lang.ts";
import type { CheckReport, Source } from "../types.ts";
import { yaml } from "../yaml.ts";

type Line = CheckReport["problems"][number];
export type Read = {
  readonly c: C;
  /** One Space alone, or all of them, as the language compiles them. */
  readonly defs: Def | ReadonlyArray<Def>;
  readonly place: (at: string) => string;
};

export function readCompany(
  sources: ReadonlyArray<Source>,
  problems: Array<Line>,
): Read | undefined {
  const { c, problems: found } = compileSources(sources);
  const spaces = new Set(sources.map((s) => s.space));
  const place = (at: string): string => {
    const named = at.split(":")[0]!;
    if (spaces.has(named)) return at;
    const [part, first = "", second = "", third = ""] = at.split(".");
    const owner = first.includes("__") ? first.slice(0, first.indexOf("__")) : undefined;
    const kind = c.kinds[part === "roles" ? second : first];
    const added = second === "fields" ? kind?.fields[third]?.from : undefined;
    const only = spaces.size === 1 ? sources[0]!.space : undefined;
    const space = added ?? kind?.space ?? owner ?? only ?? "company";
    return `${space}: ${at.replace(`${space}__`, "")}`;
  };
  for (const p of found)
    problems.push({ place: place(p.place), say: p.message, fits: [...p.fits].slice(0, 6) });
  if (found.length) return undefined;
  return { c, defs: sources.map((s) => yaml(s.body) as unknown as Def), place };
}
