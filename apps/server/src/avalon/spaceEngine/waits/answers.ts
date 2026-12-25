// answers.ts: who can do something about what waits on them.
import type { C } from "../lang.ts";
import { barredAt } from "../service/stageSaid.ts";
import { allReads, grantsBy, topKind } from "../sight.ts";

/**
 * Whether these roles let someone answer what a record at this stage waits on them for: change it,
 * or what it takes to be done, as a payment does an invoice. Removing it answers nothing. Without
 * a stage, whether they could at any.
 */
export const mayAnswer = (
  c: C,
  held: ReadonlyArray<string>,
  name: string,
  stage?: string | null,
): boolean => {
  const kind = c.kinds[name]!;
  const { moves = {}, stages = {} } = kind.d;
  const fits = (act: string) => {
    if (act === "add" || act === "reverse") return false;
    if (stage == null) return true;
    return act === "edit"
      ? stages[stage]?.locks !== true
      : moves[act]?.from.includes(stage) === true;
  };
  const isOwn = held.some((role) =>
    grantsBy(c, role, name).some(
      ({ do: acts, see }) =>
        [...acts].some(fits) &&
        (stage == null || see === undefined || !barredAt(c, kind, see, stage)),
    ),
  );
  if (isOwn) return true;
  const beside = [kind.done, ...kind.waits.map((wait) => wait.while)].flatMap((node) =>
    node === undefined ? [] : allReads(c, node, name).map((read) => read.kind),
  );
  return beside.some(
    (of) =>
      c.kinds[of] !== undefined &&
      // Its own parts are changed by whoever changes it.
      topKind(c, of) !== name &&
      held.some((role) => grantsBy(c, role, of).some((grant) => grant.do.size > 0)),
  );
};
