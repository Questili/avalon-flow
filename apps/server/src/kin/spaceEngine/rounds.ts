// What a day brings: the next of a repeating record whose `when` has come to be so with nobody doing anything.
import { decide, find, type State, type Who } from "./engine.ts";
import type { C, CKind } from "./lang.ts";

/** Whether its next one can come of the day alone. */
export const goesByDay = (k: CKind): boolean =>
  !!k.repeat?.every && k.repeat.reads.some((r) => r.name === "today");

/** Every next one this day brings, those that no rule refuses. `since`: from when the Space has repeated so. */
export function rounds(c: C, state: State, who: Who, since: string): State {
  let s = state;
  for (const k of Object.values(c.kinds)) {
    if (!goesByDay(k)) continue;
    for (const { id } of s.by[k.name]!) {
      if (find(s, id)!.repeated) continue;
      const answer = decide(c, s, who, [], undefined, { id, since });
      if ("ok" in answer) s = answer.state;
    }
  }
  return s;
}
