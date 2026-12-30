import { compileSources } from "../company.ts";
import type { C, Def, Problem } from "../lang.ts";
import type { KeptSpace, Source } from "../types.ts";
import { problem, readBody, treeOf, type ProblemLine, type ReadBody } from "./body.ts";
import { lastRead } from "./lastRead.ts";
import { newlyRetired } from "./retired.ts";

/** A company with one Space drafted into it, and all that is wrong with that at once. */
export type Whole = {
  readonly sources: ReadonlyArray<Source>;
  /** The draft alone, as written; absent when its text can't be read. */
  readonly def?: Def;
  readonly c?: C;
  readonly problems: ReadonlyArray<ProblemLine>;
};

type Written = {
  readonly space: string;
  readonly body: string;
  /** The version it goes back to, which may say what a new one can't. */
  readonly back?: number | undefined;
};

const bodies = new WeakMap<Source, ReadBody>();
/** Live Spaces are the same sources from one draft to the next, so each is read once. */
const bodyOf = (source: Source) => {
  let had = bodies.get(source);
  if (had === undefined) bodies.set(source, (had = readBody(source.space, source.body)));
  return had;
};

export const defsOf = (sources: ReadonlyArray<Source>): ReadonlyMap<string, Def> =>
  new Map(
    sources.flatMap((source) => {
      const { def } = bodyOf(source);
      return def === undefined ? [] : [[source.space, def] as const];
    }),
  );

export const archivedKind = (kept: ReadonlyArray<KeptSpace>, kind: string) => {
  const away = defsOf(kept.filter((one) => !one.live || one.asleep));
  const home = [...away.values()].find((def) => def.kinds[kind]);
  return home && `${home.name} is archived. Bring it back first.`;
};

const drafted = lastRead<Source>();
/** The same source each time a draft is the same, as a live Space's is, so what was read of it holds. */
const sourceOf = (space: string, version: number, body: string) =>
  drafted(`${space}\0${version}\0${body}`, () => ({ space, version, body }));

/** `last` holds the newest version ever published of each Space, so an archived one counts on. */
const withDraft = (
  live: ReadonlyArray<Source>,
  draft: Written,
  last: ReadonlyMap<string, number> = new Map(),
): ReadonlyArray<Source> => {
  const { space, body } = draft;
  const was = last.get(space) ?? live.find((source) => source.space === space)?.version ?? 0;
  return [...live.filter((source) => source.space !== space), sourceOf(space, was + 1, body)];
};

/** What stays when a Space and everything that stands on it are taken out. */
export function withoutSpace(sources: ReadonlyArray<Source>, space: string): ReadonlyArray<Source> {
  const defs = defsOf(sources);
  const out = new Set([space]);
  for (const gone of out) {
    const kinds = Object.keys(defs.get(gone)?.kinds ?? {});
    for (const [other, def] of defs)
      if (kinds.some((kind) => def.uses !== undefined && kind in def.uses)) out.add(other);
  }
  return sources.filter((source) => !out.has(source.space));
}

/**
 * The other new drafts this one can't work without, and theirs in turn: those with a kind it names
 * under `uses` that nothing live has, or a Space it `holds` that isn't live yet. They are checked and
 * published with it, as one.
 */
export function neededDrafts<A extends Written>(
  live: ReadonlyArray<Source>,
  draft: Written,
  all: ReadonlyArray<A>,
): ReadonlyArray<A> {
  const has = new Set([...defsOf(live).values()].flatMap((def) => Object.keys(def.kinds)));
  const others = all.flatMap((one) => {
    if (one.space === draft.space) return [];
    const { def } = readBody(one.space, one.body);
    return def === undefined ? [] : [{ one, def }];
  });
  const needed = new Map<string, A>();
  const from: Array<Def | undefined> = [readBody(draft.space, draft.body).def];
  for (const def of from)
    for (const found of [
      ...Object.keys(def?.uses ?? {})
        .filter((kind) => !has.has(kind) && def?.kinds[kind] === undefined)
        .map((kind) => others.find((other) => other.def.kinds[kind] !== undefined)),
      ...(def?.holds ?? [])
        .filter((space) => !live.some((one) => one.space === space))
        .map((space) => others.find((other) => other.def.space === space)),
    ]) {
      if (found === undefined || needed.has(found.one.space)) continue;
      needed.set(found.one.space, found.one);
      from.push(found.def);
    }
  return [...needed.values()].toSorted((a, b) => a.space.localeCompare(b.space));
}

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
  draft: Written,
  beside: ReadonlyArray<Written> = [],
  last?: ReadonlyMap<string, number>,
): Whole {
  const sources = [...beside, draft].reduce((all, one) => withDraft(all, one, last), live);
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
    const { c, problems: found } = compileSources(sources, false, [
      ...live,
      ...[draft, ...beside].filter((one) => one.back !== undefined),
    ]);
    const retired =
      draft.back === undefined ? newlyRetired(def, defsOf(live).get(draft.space)) : [];
    const told = firstCauses(found).map((one) => {
      const { mine, place } = placed(one.place);
      return problem(
        place,
        mine
          ? plain(one.message)
          : beside.length
            ? `In another Space: ${one.message}`
            : `This stops working in another Space: ${one.message}`,
        one.fits.map(plain),
      );
    });
    const problems = [...retired, ...told];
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
