import type { KinSpaceIcon } from "@t3tools/contracts";

import type { C, Def } from "../lang.ts";
import type { Source } from "../types.ts";
import { yaml } from "../yaml.ts";

export type SpaceOutline = {
  readonly space: string;
  readonly name: string;
  readonly icon?: KinSpaceIcon | undefined;
  readonly version: number;
  readonly kinds: ReadonlyArray<string>;
  /** Other Spaces kept in this one's place, in tab order. */
  readonly holds: ReadonlyArray<string>;
  /** Screen names without the Space in front, as the author wrote them. */
  readonly screens: Readonly<Record<string, Record<string, unknown>>>;
};

/** What a Space picked to stand for it. Only screens read it, so the company it joins never holds it. */
export const iconOf = (def: Def) => (def as { readonly icon?: KinSpaceIcon }).icon;

const outlineOf = (sources: ReadonlyArray<Source>): ReadonlyArray<SpaceOutline> =>
  sources.map((source) => {
    const space = yaml(source.body) as unknown as Def;
    return {
      space: space.space,
      name: space.name ?? space.space,
      icon: iconOf(space),
      version: source.version,
      kinds: Object.keys(space.kinds ?? {}),
      holds: space.holds ?? [],
      screens: Object.fromEntries(
        Object.entries(space.screens ?? {}).map(([name, screen]) => [name, screen ?? {}]),
      ),
    };
  });

const outlines = new WeakMap<C, ReadonlyArray<SpaceOutline>>();
/** What each Space is called and which kinds and screens it brought. */
export const outlinesFor = (company: {
  readonly c: C;
  readonly sources: ReadonlyArray<Source>;
}) => {
  let held = outlines.get(company.c);
  if (held === undefined) {
    held = outlineOf(company.sources);
    outlines.set(company.c, held);
  }
  return held;
};

/** Where each Space sits now. A paused holder keeps nothing in it, so its parts stay in reach. */
export const holdersOf = (
  outlines: ReadonlyArray<SpaceOutline>,
  paused: ReadonlySet<string>,
): ReadonlyMap<string, SpaceOutline> =>
  new Map(
    outlines
      .filter((one) => !paused.has(one.space))
      .flatMap((one) => one.holds.map((part) => [part, one] as const)),
  );
