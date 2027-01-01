import type { C, CList } from "./lang.ts";
import { isPast } from "./service/shapes.ts";
import { type Asker, canHave, usualSort } from "./sight.ts";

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
  return isPast(c, list) && canHave(c, who, list.kind, "stage") ? "newest step" : undefined;
};
