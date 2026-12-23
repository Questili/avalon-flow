import type { CKind } from "../lang.ts";

/**
 * The moves that take a new record to a step, or undefined when this person has no such way. One that
 * brings numbers goes by the moves that give them (`giving`): it was there already, so it can't start
 * before them, and what those moves ask for the sheet has to say.
 */
export const wayTo = (
  kind: CKind,
  may: (move: string) => boolean,
  to: string | undefined,
  giving: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined => {
  const start = kind.stages[0] ?? "";
  const moves = Object.entries(kind.d.moves ?? {}).filter(
    ([name, move]) => may(name) && (giving.includes(name) || (move.asks ?? []).length === 0),
  );
  if (giving.length === 0) {
    if (to === undefined || to === start) return [];
    const one = moves.find(([, move]) => move.from.includes(start) && move.to === to);
    return one && [one[0]];
  }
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
