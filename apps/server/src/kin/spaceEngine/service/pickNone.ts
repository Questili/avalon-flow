import * as Effect from "effect/Effect";

import type { Company } from "../types.ts";
import type { Drawing } from "./lists.ts";
import { kindWords } from "./words.ts";

/** More names than this and nobody reads them, so the rest are counted. */
const NAMED = 3;

/** "Asha, Dev or Rhea", and an owner when there are no names. */
const anyOf = (names: ReadonlyArray<string>) => {
  if (names.length === 0) return "An owner";
  const shown = names.length > NAMED ? names.slice(0, NAMED - 1) : names;
  const rest = names.length - shown.length;
  const all = rest === 0 ? shown : [...shown, `${rest} others`];
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(", ")} or ${all.at(-1)!}`;
};

/** Who can, said to someone who can't. Only the owners: naming anyone else tells what roles they hold. */
export const ownersOf = ({ staff }: Pick<Drawing, "staff">) =>
  Effect.map(staff ?? Effect.succeed([]), (all) =>
    anyOf(all.filter((one) => one.owner).map((one) => one.name)),
  );

/** What a picker says to someone who finds nothing to choose and may not add one: who can. */
export const pickNone = Effect.fn("SpacePages.pickNone")(function* (
  drawing: Drawing,
  company: Company,
  kind: string,
  /** The Space that holds the kind, when it is paused. */
  paused: string | undefined,
  search: string | undefined,
) {
  const many = kindWords(kind, company.c.kinds[kind]!.d as never).many.toLowerCase();
  const none = search?.trim() ? `No ${many} match.` : `No ${many} to choose yet.`;
  if (paused !== undefined) return `${none} ${paused} is paused, so none can be added now.`;
  return `${none} ${yield* ownersOf(drawing)} can add one.`;
});
