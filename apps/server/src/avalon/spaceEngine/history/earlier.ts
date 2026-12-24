import * as Effect from "effect/Effect";

import { asMet } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { C } from "../lang.ts";
import { withHeldRoles } from "../roles.ts";
import type { SpaceStore } from "../types.ts";

/**
 * The company as it was when something was last there, in the words people read then: with the newest
 * earlier version of one of these Spaces that names `word` and `has` it. Undefined when it never was.
 */
export const lastWith = Effect.fn("SpaceHistory.lastWith")(function* (input: {
  readonly orgId: string;
  readonly store: SpaceStore;
  readonly spaces: ReadonlyArray<string>;
  readonly word: string;
  readonly has: (c: C) => boolean;
}) {
  const { orgId, store, spaces, word, has } = input;
  const { sources, asleep, details } = yield* store.company(orgId);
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
    .toSorted((a, b) => b.at - a.at);
  for (const { space, body } of earlier) {
    const others = sources.filter((one) => one.space !== space);
    const { c } = compileSources([...others, { space, body }]);
    if (has(c)) return asMet(withHeldRoles(c), asleep, details);
  }
  return undefined;
});
