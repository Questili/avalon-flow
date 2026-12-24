// retired.ts: what a live definition may still say from before, and a new one may not.
import type { Block, Def } from "../lang.ts";
import { near } from "../parse.ts";
import { isTree, problem, type ProblemLine } from "./body.ts";

const VIEWS = ["rows", "board", "calendar"];
/** A phone shows two rows of three. */
const MOST_FIGURES = 6;

const retiredIn = (def: Def): ReadonlyArray<ProblemLine> =>
  Object.entries(def.screens ?? {}).flatMap(([screen, blocks]) =>
    Object.entries(blocks ?? {}).flatMap(([name, held]) => {
      if (!isTree(held)) return [];
      const { as, figures = [], instead_of, list }: Block & { instead_of?: string } = held;
      const at = `screens.${screen}.${name}`;
      const strange =
        list === undefined ? [] : [as ?? []].flat().filter((one) => !VIEWS.includes(one));
      const found: ProblemLine[] = [];
      if (instead_of !== undefined)
        found.push(
          problem(
            `${at}.instead_of`,
            "Lists of one kind on a screen are tabs in one place by themselves. Clear this.",
          ),
        );
      if (strange[0] !== undefined)
        found.push(
          problem(
            `${at}.as`,
            `A list is drawn as rows, board or calendar, not ${strange.join(" or ")}.`,
            near(strange[0], VIEWS),
          ),
        );
      if (figures.length > MOST_FIGURES)
        found.push(
          problem(
            `${at}.figures`,
            `A block shows up to ${MOST_FIGURES} figures and this has ${figures.length}. Keep the ones people act on.`,
          ),
        );
      return found;
    }),
  );

/** What a draft says that what is live doesn't already. */
export const newlyRetired = (def: Def, live: Def | undefined): ReadonlyArray<ProblemLine> => {
  const had = new Set((live === undefined ? [] : retiredIn(live)).map((one) => one.place));
  return retiredIn(def).filter((one) => !had.has(one.place));
};
