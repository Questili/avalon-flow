import type { AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";

import { awakeSources } from "../asleep.ts";
import type { C, Def } from "../lang.ts";
import type { Source } from "../types.ts";
import { yamlOf } from "../yaml.ts";
import { iconPart } from "./icons.ts";

export type SpaceOutline = {
  readonly space: string;
  readonly name: string;
  readonly version: number;
  readonly icon?: AvalonEngineIcon;
  readonly kinds: ReadonlyArray<string>;
  /** Kinds of other Spaces it says it works with. */
  readonly uses: ReadonlyArray<string>;
  /** Other Spaces kept in this one's place, in tab order. */
  readonly holds: ReadonlyArray<string>;
  /** Screen names without the Space in front, as the author wrote them. */
  readonly screens: Readonly<Record<string, Record<string, unknown>>>;
};

/** What each of these definitions calls itself and brings, live or put away. */
export const outlineOf = (sources: ReadonlyArray<Source>): ReadonlyArray<SpaceOutline> =>
  sources.map((source) => {
    const space = yamlOf(source) as unknown as Def;
    return {
      space: space.space,
      name: space.name ?? space.space,
      version: source.version,
      ...iconPart(space),
      kinds: Object.keys(space.kinds ?? {}),
      uses: Object.keys(space.uses ?? {}),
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
  readonly asleep: ReadonlySet<string>;
}) => {
  let held = outlines.get(company.c);
  if (held === undefined) {
    held = outlineOf(awakeSources(company));
    outlines.set(company.c, held);
  }
  return held;
};

/** Collects every Space whose version governs these kinds: their own Spaces plus Spaces that use them. */
export const governingSpaces = (
  company: Parameters<typeof outlinesFor>[0],
  kinds: ReadonlySet<string>,
  purpose: "write" | "export" = "write",
) => {
  const touched = new Set<string>();
  for (const kind of kinds) {
    const held = company.c.kinds[kind];
    if (held === undefined) continue;
    touched.add(held.space);
    // Only the export takes its columns from computed values as well as writable fields.
    if (purpose === "export")
      for (const value of Object.values(held.values))
        if (value.from !== undefined) touched.add(value.from);
    // A Space that adds a field here, or keeps the kind a field links to.
    for (const field of Object.values(held.fields)) {
      if (field.from !== undefined) touched.add(field.from);
      if (field.ty.t === "link" || field.ty.t === "links") {
        const targetSpace = company.c.kinds[field.ty.to]?.space;
        if (targetSpace !== undefined) touched.add(targetSpace);
      }
    }
  }
  for (const held of Object.values(company.c.kinds))
    for (const rule of held.rules)
      if (rule.reads.some((read) => kinds.has(read.kind))) touched.add(held.space);
  return outlinesFor(company)
    .filter((outline) => touched.has(outline.space))
    .map((outline) => ({ space: outline.space, name: outline.name, version: outline.version }));
};

export const exportVersion = (company: Parameters<typeof outlinesFor>[0], kind: string) =>
  JSON.stringify(
    governingSpaces(company, new Set([kind]), "export").map(({ space, version }) => [
      space,
      version,
    ]),
  );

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
