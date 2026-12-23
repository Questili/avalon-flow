import type { CKind } from "../lang.ts";
import { numberFields } from "../serials.ts";

/**
 * The fewest moves that take a new record to a step, or undefined when this person has no such way.
 * One that brings numbers goes by the moves that give them (`giving`): it was there already, so it
 * can't start before them. What a move asks for the sheet has to say, so it is only taken where all of
 * that can be a column (`said`), and never where it would be given a number of today's.
 */
export const wayTo = (
  kind: CKind,
  may: (move: string) => boolean,
  to: string | undefined,
  giving: ReadonlyArray<string>,
  said: (field: string) => boolean,
): ReadonlyArray<string> | undefined => {
  const start = kind.stages[0] ?? "";
  const numbered = numberFields(kind).map(({ d }) => d.at);
  const moves = Object.entries(kind.d.moves ?? {}).filter(([name, { asks = [] }]) => {
    if (!may(name)) return false;
    return (
      giving.includes(name) || asks.length === 0 || (asks.every(said) && !numbered.includes(name))
    );
  });
  const seen = new Set<string>();
  const ways = [{ at: start, by: [] as ReadonlyArray<string>, been: [start], left: giving }];
  for (const way of ways) {
    if (way.left.length === 0 && (to === undefined || way.at === to)) return way.by;
    const here = JSON.stringify([way.at, way.left]);
    if (seen.has(here)) continue;
    seen.add(here);
    for (const [name, move] of moves) {
      const gives = way.left.includes(name);
      if (!move.from.includes(way.at) || move.to === "previous") continue;
      if (!gives && way.been.includes(move.to)) continue;
      ways.push({
        at: move.to,
        by: [...way.by, name],
        been: [...way.been, move.to],
        left: way.left.filter((one) => one !== name),
      });
    }
  }
  return undefined;
};
