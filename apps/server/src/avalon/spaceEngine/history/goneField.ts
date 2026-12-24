import * as Effect from "effect/Effect";

import { kindOfId } from "../engine.ts";
import { partLabel } from "../service/words.ts";
import { canHave } from "../sight.ts";
import type { Cmd, Refusal, SpaceStore, Who } from "../types.ts";
import { lastWith } from "./earlier.ts";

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
  const { c, sources } = yield* store.company(orgId);
  const now = c.kinds[kind];
  if (now === undefined || Object.hasOwn(now.fields, field)) return undefined;
  const then = yield* lastWith({
    orgId,
    store,
    // Another Space may have added it to this kind.
    spaces: sources.flatMap(({ space, body }) =>
      space === now.space || body.includes(kind) ? [space] : [],
    ),
    word: field,
    what: `${kind}.${field}`,
    has: (one) => one.kinds[kind]?.fields[field] !== undefined,
  });
  return then !== undefined && canHave(then, who, kind, field)
    ? partLabel(then.kinds[kind]!, field)
    : undefined;
});
