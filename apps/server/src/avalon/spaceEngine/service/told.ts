import * as Effect from "effect/Effect";

import type { C } from "../lang.ts";
import { find, type Rec, type State } from "../reader.ts";
import { eyes } from "../sight.ts";
import type { Cmd, SpaceStore, Who, Written } from "../types.ts";
import { rightsOf } from "./rights.ts";

/**
 * What came of these commands by itself and whoever asked can't open, before or after. A record they
 * named themselves is never one: they know of it, though the step they took may have put it out of sight.
 */
export const unseenOf = (
  c: C,
  who: Who,
  commands: ReadonlyArray<Cmd>,
  before: State,
  after: State,
  wrote: ReadonlyArray<Rec>,
): ReadonlySet<string> => {
  const now = eyes(c, after, who);
  if (now.see === undefined) return new Set();
  const { see } = eyes(c, before, who);
  const asked = new Set(commands.flatMap((cmd) => (cmd.do === "add" ? [] : [cmd.id])));
  return new Set(
    wrote.flatMap((rec) => {
      if (asked.has(rec.id) || now.see!(rec)) return [];
      const was = find(before, rec.id);
      return was !== undefined && see!(was) ? [] : [rec.id];
    }),
  );
};

/**
 * All anyone is told of what an Undo left on records they can't open: never how much, which or why.
 * No number beside it may tell either, so an answer that holds it leaves out how many went back.
 */
export const SOME_STAY = "Some changes stay.";

/** What a save wrote, as its answer names it to whoever asked. */
export const toldOf = <A extends { readonly unseen?: true | undefined }>(wrote: ReadonlyArray<A>) =>
  wrote.flatMap(({ unseen, ...one }) => (unseen ? [] : [one]));

/**
 * The same of one that was added, marking what whoever added it can't take back: a role may record a
 * payment and not reverse one. Any other record is theirs to remove while it is as they added it. It is
 * saved by now, so when this can't be read there is only no Undo.
 */
export const addedTo = (
  { store, org, who }: { readonly store: SpaceStore; readonly org: string; readonly who: Who },
  wrote: ReadonlyArray<Written>,
) => {
  const told: ReadonlyArray<Omit<Written, "unseen"> & { readonly final?: true }> = toldOf(wrote);
  const final = (one: (typeof told)[number]) => ({ ...one, final: true as const });
  if (who.owner) return Effect.succeed(told);
  return Effect.gen(function* () {
    const { c } = yield* store.company(org);
    const rights = rightsOf(c, who);
    return yield* Effect.forEach(told, (one) =>
      c.kinds[one.kind]?.d.posted
        ? Effect.map(store.record(org, who, one.id), (row) =>
            row !== undefined && rights.mayWith(row, "reverse") ? one : final(one),
          )
        : Effect.succeed(one),
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't read whether an add can be taken back", { cause }).pipe(
        Effect.as(told.map(final)),
      ),
    ),
    Effect.withSpan("SpaceEngine.addedTo"),
  );
};
