// touched.ts: which parts of a company differ from the live one, by what they compile to rather than by which file they are in.
import { topAggs } from "../engine.ts";
import type { C } from "../lang.ts";

export type Touched = {
  /** Records whose definition, access or place in a changed figure or list differs. */
  readonly kinds: ReadonlySet<string>;
  /** Changed kinds and figures, as places: `kinds.x`, `figures.y`. */
  readonly places: ReadonlySet<string>;
};
const written = (part: unknown) =>
  JSON.stringify(part, (_, value: unknown) =>
    value instanceof Set ? [...value].toSorted() : value,
  );

export function touchedBy(was: C, now: C): Touched {
  const kinds = new Set<string>();
  const places = new Set<string>();
  for (const [name, kind] of Object.entries(now.kinds))
    if (written(kind) !== written(was.kinds[name])) {
      kinds.add(name);
      places.add(`kinds.${name}`);
    }
  for (const [name, figure] of Object.entries(now.figures))
    if (written(figure) !== written(was.figures[name])) {
      places.add(`figures.${name}`);
      for (const agg of topAggs(figure.node)) kinds.add(agg.kind);
    }
  for (const role of new Set([...Object.keys(was.roles), ...Object.keys(now.roles)]))
    for (const name of Object.keys(now.kinds))
      if (written(now.roles[role]?.[name]) !== written(was.roles[role]?.[name])) kinds.add(name);
  for (const key of new Set([...Object.keys(was.doors), ...Object.keys(now.doors)]))
    if (written(now.doors[key]) !== written(was.doors[key]))
      for (const name of Object.keys(now.doors[key]?.grants ?? {})) kinds.add(name);
  const lists = new Map(was.lists.map((list) => [list.id, written(list)]));
  for (const list of now.lists) if (lists.get(list.id) !== written(list)) kinds.add(list.kind);
  return { kinds, places };
}
