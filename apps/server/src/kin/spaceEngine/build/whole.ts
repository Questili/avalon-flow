import type { C, Def } from "../lang.ts";
import { composeCompany } from "../service/compose.ts";
import type { Source } from "../types.ts";
import { problem, readBody, treeOf, type ProblemLine } from "./body.ts";

/** A company with one Space drafted into it, and all that is wrong with that at once. */
export type Whole = {
  readonly sources: ReadonlyArray<Source>;
  /** The draft alone, as written; absent when its text can't be read. */
  readonly def?: Def;
  readonly c?: C;
  readonly problems: ReadonlyArray<ProblemLine>;
};

export const defsOf = (sources: ReadonlyArray<Source>): ReadonlyMap<string, Def> =>
  new Map(
    sources.flatMap((source) => {
      const { def } = readBody(source.space, source.body);
      return def === undefined ? [] : [[source.space, def] as const];
    }),
  );

export const withDraft = (
  live: ReadonlyArray<Source>,
  draft: { readonly space: string; readonly body: string },
): ReadonlyArray<Source> => {
  const was = live.find((source) => source.space === draft.space);
  return [
    ...live.filter((source) => source.space !== draft.space),
    { space: draft.space, version: (was?.version ?? 0) + 1, body: draft.body },
  ];
};

/** What the join itself would otherwise overwrite or skip without a word. */
const joinProblems = (def: Def, others: ReadonlyMap<string, Def>): ReadonlyArray<ProblemLine> => {
  const out: ProblemLine[] = [];
  const homes = new Map(
    [...others].flatMap(([space, other]) =>
      Object.keys(other.kinds).map((kind) => [kind, space] as const),
    ),
  );
  for (const kind of Object.keys(def.kinds)) {
    const home = homes.get(kind);
    if (home !== undefined)
      out.push(
        problem(
          `kinds.${kind}`,
          `The company already has ${kind}, in the Space ${others.get(home)!.name}. Link to them, or add to them under uses.`,
          [`uses: {${kind}: {fields: {...}}}`, `{type: link, to: ${kind}}`],
        ),
      );
  }
  const uses = treeOf(treeOf(def).uses);
  for (const [kind, adds] of Object.entries(uses)) {
    const home = homes.get(kind);
    if (home === undefined) {
      if (def.kinds[kind] === undefined)
        out.push(
          problem(`uses.${kind}`, `No other Space has "${kind}".`, [...homes.keys()].sort()),
        );
      continue;
    }
    const there = others.get(home)!.kinds[kind]!;
    for (const part of ["fields", "values"] as const)
      for (const name of Object.keys(treeOf(treeOf(adds)[part])))
        if (there.fields[name] !== undefined || there.values?.[name] !== undefined)
          out.push(
            problem(
              `uses.${kind}.${part}.${name}`,
              `${kind} already has "${name}", from the Space ${others.get(home)!.name}. Use that one.`,
              [`clear uses.${kind}.${part}.${name}`],
            ),
          );
  }
  return out;
};

export function readWhole(
  live: ReadonlyArray<Source>,
  draft: { readonly space: string; readonly body: string },
): Whole {
  const sources = withDraft(live, draft);
  const own = readBody(draft.space, draft.body);
  if (own.def === undefined) return { sources, problems: own.problems };
  const others = defsOf(live.filter((source) => source.space !== draft.space));
  const problems = [...joinProblems(own.def, others)];
  // The compiler knows figures and screens as "space__name"; the author wrote only the name.
  const plain = (text: string) => text.replaceAll(`${draft.space}__`, "");
  const added = treeOf(treeOf(own.def).uses);
  const isOwn = (place: string) => {
    const [part, name = "", ...rest] = place.split(".");
    if (part === "kinds")
      return (
        own.def.kinds[name] !== undefined ||
        treeOf(treeOf(added[name])[rest[0] ?? ""])[rest[1] ?? ""] !== undefined
      );
    if (part === "figures" || part === "screens") return name.startsWith(`${draft.space}__`);
    return treeOf(own.def.roles?.[name])[rest[0] ?? ""] !== undefined;
  };
  try {
    const { c, problems: found } = composeCompany(sources);
    for (const one of found) {
      const place = plain(one.place);
      const mine = isOwn(one.place);
      problems.push(
        problem(
          mine && place.startsWith("kinds.") && own.def.kinds[place.split(".")[1]!] === undefined
            ? place.replace(/^kinds/, "uses")
            : place,
          mine ? plain(one.message) : `This stops working in another Space: ${one.message}`,
          one.fits.map(plain),
        ),
      );
    }
    return problems.length ? { sources, def: own.def, problems } : { sources, def: own.def, c, problems };
  } catch (error) {
    if (!problems.length)
      problems.push(
        problem(
          "the text",
          `This can't be read as a Space: ${error instanceof Error ? error.message : "unknown"}`,
          ["Compare each part with the example in space_guide."],
        ),
      );
    return { sources, def: own.def, problems };
  }
}
