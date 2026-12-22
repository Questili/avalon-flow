import type { C, Def } from "../lang.ts";
import type { Source } from "../types.ts";
import { yaml } from "../yaml.ts";

export type SpaceOutline = {
  readonly space: string;
  readonly name: string;
  readonly version: number;
  readonly kinds: ReadonlyArray<string>;
  /** Screen names without the Space in front, as the author wrote them. */
  readonly screens: Readonly<Record<string, Record<string, unknown>>>;
};

const outlineOf = (sources: ReadonlyArray<Source>): ReadonlyArray<SpaceOutline> =>
  sources.map((source) => {
    const space = yaml(source.body) as unknown as Def;
    return {
      space: space.space,
      name: space.name ?? space.space,
      version: source.version,
      kinds: Object.keys(space.kinds ?? {}),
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
