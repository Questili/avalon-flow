// touched.ts: which parts of a company differ from the live one, by what they compile to rather than by which file they are in.
import { topAggs } from "../engine.ts";
import type { C } from "../lang.ts";

export type Touched = {
  /** Records whose definition, access or place in a changed figure or list differs. */
  readonly kinds: ReadonlySet<string>;
  /** Changed kinds and figures, as places: `kinds.x`, `figures.y`. */
  readonly places: ReadonlySet<string>;
  /** Whether what a role is shown of a value could differ: `role`, `kind`, `value`. */
  readonly shown: (role: string, kind: string, value: string) => boolean;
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
  const lists = new Map(was.lists.map((list) => [list.id, written(list)]));
  for (const list of now.lists) if (lists.get(list.id) !== written(list)) kinds.add(list.kind);
  const shown = (role: string, kind: string, value: string) =>
    written(now.roles[role]) !== written(was.roles[role]) ||
    written(now.kinds[kind]?.values[value]) !== written(was.kinds[kind]?.values[value]);
  return { kinds, places, shown };
}
