import type { C } from "../lang.ts";
import { find, type Rec, type State } from "../reader.ts";
import { eyes } from "../sight.ts";
import type { Cmd, Who } from "../types.ts";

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
