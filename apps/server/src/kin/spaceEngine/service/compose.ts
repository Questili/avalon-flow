import { parse } from "yaml";

import { compile, type C, type Def } from "../lang.ts";
import type { Source } from "../types.ts";

type Part = Record<string, unknown>;
type Written = {
  readonly space: string;
  readonly name?: string;
  readonly kinds?: Record<string, Part>;
  readonly uses?: Record<string, Record<string, Record<string, unknown>> | null>;
  readonly figures?: Record<string, string>;
  readonly roles?: Record<string, Part>;
  readonly screens?: Record<string, Record<string, unknown>>;
};

const written = (source: Source) => parse(source.body) as Written;

const screenOf = (space: string, screen: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(screen).map(([block, held]) => {
      const figures = (held as { figures?: ReadonlyArray<string> } | null)?.figures;
      if (figures === undefined) return [block, held];
      return [
        block,
        { ...(held as object), figures: figures.map((figure) => `${space}__${figure}`) },
      ];
    }),
  );

/** Every Space as one definition: what one Space adds to another's kind joins that kind. */
export const composeCompany = (sources: ReadonlyArray<Source>) => {
  const spaces = sources.map(written);
  const def = {
    space: "company",
    name: "Company",
    kinds: {} as Record<string, Record<string, Record<string, unknown>>>,
    figures: {} as Record<string, string>,
    roles: {} as Record<string, Part>,
    screens: {} as Record<string, Record<string, unknown>>,
  };
  for (const space of spaces) Object.assign(def.kinds, structuredClone(space.kinds ?? {}));
  for (const space of spaces) {
    for (const [kind, adds] of Object.entries(space.uses ?? {})) {
      const home = def.kinds[kind];
      if (home === undefined) continue;
      for (const part of ["fields", "values"])
        home[part] = { ...home[part], ...adds?.[part] };
    }
    for (const [name, formula] of Object.entries(space.figures ?? {}))
      def.figures[`${space.space}__${name}`] = formula;
    for (const [role, grants] of Object.entries(space.roles ?? {}))
      def.roles[role] = { ...def.roles[role], ...grants };
    for (const [name, screen] of Object.entries(space.screens ?? {}))
      def.screens[`${space.space}__${name}`] = screenOf(space.space, screen);
  }
  return compile(def as unknown as Def);
};

export type SpaceOutline = {
  readonly space: string;
  readonly name: string;
  readonly version: number;
  readonly kinds: ReadonlyArray<string>;
  /** Screen names without the Space in front, as the author wrote them. */
  readonly screens: Readonly<Record<string, Record<string, unknown>>>;
};

/** What each Space is called and which kinds and screens it brought. */
export const outlineOf = (sources: ReadonlyArray<Source>): ReadonlyArray<SpaceOutline> =>
  sources.map((source) => {
    const space = written(source);
    return {
      space: space.space,
      name: space.name ?? space.space,
      version: source.version,
      kinds: Object.keys(space.kinds ?? {}),
      screens: space.screens ?? {},
    };
  });

const outlines = new WeakMap<C, ReadonlyArray<SpaceOutline>>();
export const outlinesFor = (company: { readonly c: C; readonly sources: ReadonlyArray<Source> }) => {
  let held = outlines.get(company.c);
  if (held === undefined) {
    held = outlineOf(company.sources);
    outlines.set(company.c, held);
  }
  return held;
};
