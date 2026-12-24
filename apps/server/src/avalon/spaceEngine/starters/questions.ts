import { neededDrafts } from "../build/whole.ts";
import type { CheckAsk, Source } from "../types.ts";
import { starterSources } from "./starters.ts";

const namesOf = (sources: ReadonlyArray<Source>) =>
  sources
    .map((one) => one.space)
    .toSorted()
    .join("+");

/**
 * Every check a company can ask for while it only takes ready-made Spaces as they are: each with what
 * it can't be read without, from nothing, and each one more beside those it has by then.
 */
export const starterQuestions = (): ReadonlyArray<{
  readonly name: string;
  readonly ask: CheckAsk;
}> => {
  const all = starterSources();
  const asks = new Map<string, CheckAsk>();
  const met = new Map<string, ReadonlyArray<Source>>([["", []]]);
  // A map grows while it is read.
  for (const live of met.values())
    for (const one of all) {
      if (live.some(({ space }) => space === one.space)) continue;
      const sources = [...live, ...neededDrafts(live, one, all), one];
      met.set(namesOf(sources), met.get(namesOf(sources)) ?? sources);
      for (const before of [[], live])
        asks.set(`${namesOf(before) || "nothing"} -> ${namesOf(sources)}`, {
          sources,
          before,
          was: sources.filter(({ space }) => !before.some((had) => had.space === space)),
          depth: "full",
        });
    }
  return [...asks].map(([name, ask]) => ({ name, ask }));
};
