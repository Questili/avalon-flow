import * as Effect from "effect/Effect";

import type { Company } from "../types.ts";
import type { Drawing } from "./pageBuilder.ts";
import { heldIn } from "../roles.ts";
import { rightsOf } from "./rights.ts";
import { addDoable } from "./shapes.ts";
import { kindWords } from "./words.ts";

/** More names than this and nobody reads them, so the rest are counted. */
const NAMED = 3;

const anyOf = (names: ReadonlyArray<string>) => {
  if (names.length === 0) return "An owner";
  const shown = names.length > NAMED ? names.slice(0, NAMED - 1) : names;
  const rest = names.length - shown.length;
  const all = rest === 0 ? shown : [...shown, `${rest} others`];
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(", ")} or ${all.at(-1)!}`;
};

/** What a picker says to someone who finds nothing to choose and may not add one: who can. */
export const pickNone = Effect.fn("SpacePages.pickNone")(function* (
  drawing: Drawing,
  company: Company,
  kind: string,
  /** The Space that holds the kind, when it is paused. */
  paused: string | undefined,
  search: string | undefined,
) {
  const { c } = company;
  const many = kindWords(kind, c.kinds[kind]!.d as never).many.toLowerCase();
  const none = search?.trim() ? `No ${many} match.` : `No ${many} to choose yet.`;
  if (paused !== undefined) return `${none} ${paused} is paused, so none can be added now.`;
  const held = Map.groupBy(yield* drawing.store.held(drawing.org), (one) => one.person);
  const lookup = { titles: new Map(), people: new Map(), files: new Map(), home: "" };
  const adds = (person: { readonly id: string; readonly owner: boolean }) => {
    const roles = (held.get(person.id) ?? []).map((one) => heldIn(one.space, one.role));
    const rights = rightsOf(c, { id: person.id, owner: person.owner, roles });
    return addDoable({ c, rights, me: person.id, today: drawing.today, lookup }, kind);
  };
  const staff = (yield* drawing.staff ?? Effect.succeed([])).filter((one) => adds(one));
  // Whoever holds a role for it works with it, so they come before the owners.
  const names = [...staff.filter((one) => !one.owner), ...staff.filter((one) => one.owner)];
  return `${none} ${anyOf(names.map((one) => one.name))} can add one.`;
});
