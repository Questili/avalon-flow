import * as Effect from "effect/Effect";

import { asMet } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { C } from "../lang.ts";
import { withHeldRoles } from "../roles.ts";
import type { SpaceStore } from "../types.ts";

/** Versions looked back through: each is the whole company compiled once more. */
const FURTHEST = 10;
const REMEMBERED = 8;
/** The last answers, since a form or a watch that is refused is mostly refused again. */
const kept = new WeakMap<SpaceStore, Map<string, C | null>>();

/**
 * The company as it was when something was last there, in the words people read then: with the newest
 * earlier version of one of these Spaces that names `word` and `has` it. Undefined when it never was, or was
 * too long ago. `what` names what `has` looks for.
 */
export const lastWith = Effect.fn("SpaceHistory.lastWith")(function* (input: {
  readonly orgId: string;
  readonly store: SpaceStore;
  readonly spaces: ReadonlyArray<string>;
  readonly word: string;
  readonly what: string;
  readonly has: (c: C) => boolean;
}) {
  const { orgId, store, spaces, word, what, has } = input;
  const { sources, asleep, details, definition } = yield* store.company(orgId);
  const met = (c: C) => asMet(withHeldRoles(c), asleep, details);
  const answers = kept.get(store) ?? new Map<string, C | null>();
  kept.set(store, answers);
  const key = [orgId, definition, ...spaces, what].join("\0");
  const known = answers.get(key);
  if (known !== undefined) return known === null ? undefined : met(known);
  const earlier = (yield* Effect.forEach(
    sources.filter(({ space }) => spaces.includes(space)),
    ({ space, version }) =>
      Effect.map(store.versions(orgId, space), (all) =>
        all
          .filter((one) => one.version < version && one.body.includes(word))
          .map(({ at, body }) => ({ at, space, body })),
      ),
  ))
    .flat()
    .toSorted((a, b) => b.at - a.at)
    .slice(0, FURTHEST);
  let found: C | null = null;
  for (const { space, body } of earlier) {
    const others = sources.filter((one) => one.space !== space);
    const { c } = compileSources([...others, { space, body }]);
    if (!has(c)) continue;
    found = c;
    break;
  }
  const [oldest] = answers.keys();
  if (answers.size >= REMEMBERED && oldest !== undefined) answers.delete(oldest);
  answers.set(key, found);
  return found === null ? undefined : met(found);
});
