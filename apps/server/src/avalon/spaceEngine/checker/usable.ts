// usable.ts: whether the people of a Space can use it and do their own job in it, by the pages it draws
// and by its own examples. All of it is known in a moment, so it is asked before the long search.
import { AVALON_DEFAULT_HOME_CURRENCY as HOME } from "@t3tools/contracts/avalonCurrency";

import type { Source } from "../types.ts";
import { easeOf } from "./ease.ts";
import type { Read } from "./read.ts";
import { asTold, leansOn } from "./stories.ts";
import { unread } from "./unread.ts";
import { walked, type Hard } from "./walk.ts";

/** `block` keeps a Space from going live. `hard` is only told to whoever builds it. */
export type Usable = { readonly block: ReadonlyArray<Hard>; readonly hard: ReadonlyArray<Hard> };

/**
 * `made` is what these were made from, and `was` the same as one company: a gap that was there already
 * stops nobody from changing something else. What an owner changes by hand stops at none: they decide,
 * and nobody is there to write the examples or lists this would ask for.
 */
export function usable(input: {
  readonly now: Read;
  readonly sources: ReadonlyArray<Source>;
  readonly was: Read | undefined;
  readonly made: ReadonlyArray<Source>;
  readonly byHand: boolean;
}): Usable {
  const { now, sources, was, made, byHand } = input;
  const block: Array<Hard> = [];
  const hard: Array<Hard> = [];
  const tell = (one: Hard, stops: boolean, wasSo: boolean) => {
    if (stops && !wasSo && !byHand) block.push(one);
    else hard.push(wasSo ? { ...one, before: true } : one);
  };
  for (const { at, say, blocks, wasSo } of easeOf(sources, made)) tell({ at, say }, blocks, wasSo);

  const isChanged = ({ space, body }: Source) =>
    !made.some((one) => one.space === space && one.body === body);
  const changed = new Set(sources.filter(isChanged).map((one) => one.space));
  for (const def of [now.defs].flat()) {
    const isMine = changed.has(def.space);
    if (!isMine && !leansOn(def, changed)) continue;
    const named = ({ at, say }: Hard): Hard => ({ at: `${def.space}: ${at}`, say });
    const old = was && [was.defs].flat().find((one) => one.space === def.space);
    const { taken, broken } = asTold(now.c, sources, def, HOME);
    const had = was && old && asTold(was.c, made, old, HOME);
    for (const one of broken)
      tell(named(one), true, had?.broken.some(({ same }) => same === one.same) === true);
    if (!isMine) continue;
    for (const one of unread(now.c, def, old, [now.defs].flat()))
      tell(named(one), one.blocks, false);
    const were = was && old && had ? walked(was.c, old, had.taken) : [];
    for (const one of walked(now.c, def, taken))
      tell(
        one,
        false,
        were.some(({ at, say }) => at === one.at && say === one.say),
      );
  }
  // What the change itself brings is read first, and is what stays when there are too many.
  return {
    block,
    hard: [...hard.filter((one) => !one.before), ...hard.filter((one) => one.before)],
  };
}
