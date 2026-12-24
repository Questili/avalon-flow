import * as Effect from "effect/Effect";

import { asMet } from "../asleep.ts";
import { compileSources } from "../company.ts";
import { kindOfId } from "../engine.ts";
import { withHeldRoles } from "../roles.ts";
import { partLabel } from "../service/words.ts";
import { canHave } from "../sight.ts";
import type { Cmd, Refusal, SpaceStore, Who } from "../types.ts";

/**
 * What a field somebody sent was called, when it was there until a Space was published without it: a
 * form left open still has it. Undefined for one there never was, and for one they weren't shown when
 * it was last there, so they are told no more of it than of a field that is hidden from them.
 */
export const goneField = Effect.fn("SpaceHistory.goneField")(function* (input: {
  readonly orgId: string;
  readonly store: SpaceStore;
  readonly who: Who;
  readonly commands: ReadonlyArray<Cmd>;
  readonly outcome: Refusal;
}) {
  const { orgId, store, who, commands, outcome } = input;
  const cmd = commands[outcome.step];
  const { field } = outcome;
  if (cmd === undefined || field === undefined) return undefined;
  const kind = cmd.do === "add" ? cmd.kind : cmd.id.startsWith("$") ? "" : kindOfId(cmd.id);
  const { c, sources, asleep, details } = yield* store.company(orgId);
  const now = c.kinds[kind];
  if (now === undefined || Object.hasOwn(now.fields, field)) return undefined;
  // Another Space may have added it to this kind.
  const spaces = sources.filter(({ space, body }) => space === now.space || body.includes(kind));
  const earlier = (yield* Effect.forEach(spaces, ({ space, version }) =>
    Effect.map(store.versions(orgId, space), (all) =>
      all
        .filter((one) => one.version < version && one.body.includes(field))
        .map(({ at, body }) => ({ at, space, body })),
    ),
  ))
    .flat()
    .toSorted((a, b) => b.at - a.at);
  for (const { space, body } of earlier) {
    const was = compileSources([...sources.filter((one) => one.space !== space), { space, body }]);
    const then = asMet(withHeldRoles(was.c), asleep, details);
    const had = then.kinds[kind];
    if (had?.fields[field] === undefined) continue;
    return canHave(then, who, kind, field) ? partLabel(had, field) : undefined;
  }
  return undefined;
});
