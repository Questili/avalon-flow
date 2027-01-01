import type { C, CList } from "./lang.ts";
import { isPast } from "./service/shapes.ts";
import { allReads, type Asker, canHave, usualSort } from "./sight.ts";

/**
 * Whether a list is only what is finished. One that asks more of a finished record may be work
 * still to do, such as the accepted quotes that have no invoice yet.
 */
export const isHistory = (c: C, list: CList): boolean =>
  isPast(c, list) &&
  allReads(c, list.where!, list.kind).every(
    ({ name, steps }) =>
      steps.length === 0 && ["stage", "stage_since", "today", "now"].includes(name),
  );

/**
 * How a list comes where nobody chose: in its own order, or what is finished with the newest first.
 * That goes by the last step of it this person's history shows, never by the moment it finished,
 * which history keeps from whoever couldn't open it then. Undefined is the order they were added in.
 */
export const usualOrder = (
  c: C,
  who: Asker,
  list: CList,
): { readonly name: string; readonly down: boolean } | "newest step" | undefined => {
  if (list.sort !== undefined) {
    const name = usualSort(c, who, list);
    return name === undefined ? undefined : { name, down: list.down === true };
  }
  return isHistory(c, list) && canHave(c, who, list.kind, "stage") ? "newest step" : undefined;
};
