import { compileSources } from "../company.ts";
import type { C, Def, Problem } from "../lang.ts";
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

/** Leaves out what is only wrong because something else is, so nobody fixes the wrong place. */
const firstCauses = (found: ReadonlyArray<Problem>): ReadonlyArray<Problem> => {
  const broken = new Set(found.map((one) => one.place.split(".").at(-1)));
  return found.filter((one) => {
    const missing = / has no "(\w+)"|no figure "(\w+)/.exec(one.message);
    const name = missing?.[1] ?? missing?.[2];
    return name === undefined || !broken.has(name) || one.place.endsWith(`.${name}`);
  });
};

export function readWhole(
  live: ReadonlyArray<Source>,
  draft: { readonly space: string; readonly body: string },
): Whole {
  const sources = withDraft(live, draft);
  const own = readBody(draft.space, draft.body);
  if (own.def === undefined) return { sources, problems: own.problems };
  const { def } = own;
  // The compiler knows figures and screens as "space__name"; the author wrote only the name.
  const plain = (text: string) => text.replaceAll(`${draft.space}__`, "");
  const added = treeOf(def.uses);
  const placed = (at: string) => {
    const [, home, inside] = /^([a-z][a-z0-9_]*): (.*)$/.exec(at) ?? [];
    if (home !== undefined) return { mine: home === draft.space, place: plain(inside ?? "") };
    const place = plain(at);
    const [part, name = "", group = "", item = ""] = place.split(".");
    if (part === "figures" || part === "screens") return { mine: place !== at, place };
    if (part === "roles") return { mine: def.kinds[group] !== undefined, place };
    if (def.kinds[name] !== undefined) return { mine: true, place };
    const mine = treeOf(treeOf(added[name])[group])[item] !== undefined;
    return { mine, place: mine ? place.replace(/^kinds/, "uses") : place };
  };
  try {
    const { c, problems: found } = compileSources(sources);
    const problems = firstCauses(found).map((one) => {
      const { mine, place } = placed(one.place);
      return problem(
        place,
        mine ? plain(one.message) : `This stops working in another Space: ${one.message}`,
        one.fits.map(plain),
      );
    });
    return problems.length ? { sources, def, problems } : { sources, def, c, problems };
  } catch (error) {
    return {
      sources,
      def,
      problems: [
        problem(
          "the text",
          `This can't be read as a Space: ${error instanceof Error ? error.message : "unknown"}`,
          ["Compare each part with the example in space_guide."],
        ),
      ],
    };
  }
}
