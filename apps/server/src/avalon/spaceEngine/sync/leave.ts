// leave() and comeBack(): records going when their service no longer lists them, and here again when
// it does. Beside decide(), pure and in memory.
import type { C } from "../lang.ts";
import { putBack } from "../many/putBack.ts";
import { momentOf, type Rec, type State } from "../reader.ts";
import type { TakenBack } from "../takeBack.ts";
import type { AddedRecord, Who } from "../types.ts";

/** What these records are made of, each level down. */
const partsOf = (c: C, state: State, of: Iterable<string>, fits: (part: Rec) => boolean) => {
  const all = new Set(of);
  const found: Array<Rec> = [];
  const parts = Object.values(c.kinds).flatMap(({ name, part }) =>
    part ? (state.by[name] ?? []).map((rec) => ({ rec, up: rec.f[part.field] })) : [],
  );
  for (let more = true; more;) {
    more = false;
    for (const { rec, up } of parts)
      if (typeof up === "string" && all.has(up) && !all.has(rec.id) && fits(rec)) {
        all.add(rec.id);
        found.push(rec);
        more = true;
      }
  }
  return found;
};

/**
 * These go whatever links to them, whatever step they are at and whatever a rule says: where they
 * are kept they are no longer, and nothing here can make that untrue. Their parts go along.
 */
export const leave = (
  c: C,
  state: State,
  _who: Who,
  asked: ReadonlyArray<AddedRecord>,
): TakenBack => {
  const ids = new Set(asked.map((one) => one.id));
  const here = Object.values(state.by)
    .flat()
    .filter((rec) => ids.has(rec.id) && !rec.undone);
  const stamp = momentOf(state);
  const gone = new Map(
    [
      ...here,
      ...partsOf(
        c,
        state,
        here.map((rec) => rec.id),
        (part) => !part.undone,
      ),
    ].map((rec) => [rec.id, { ...rec, rev: rec.rev + 1, changed: stamp, undone: stamp }]),
  );
  const by = Object.fromEntries(
    Object.entries(state.by).map(([kind, recs]) => [
      kind,
      recs.map((rec) => gone.get(rec.id) ?? rec),
    ]),
  );
  return { state: { ...state, by }, wrote: [...gone.values()], stayed: [], hidden: 0 };
};

/** These come back as `putBack` has it, with the parts that went when they did. */
export const comeBack = (
  c: C,
  state: State,
  who: Who,
  asked: ReadonlyArray<AddedRecord>,
): TakenBack => {
  const went = new Map<string, string>();
  for (const rec of Object.values(state.by).flat()) if (rec.undone) went.set(rec.id, rec.undone);
  const parts = partsOf(
    c,
    state,
    asked.map((one) => one.id),
    (part) => asked.some(({ id }) => went.get(id) === part.undone),
  );
  return putBack(c, state, who, [...asked, ...parts.map(({ id, rev }) => ({ id, rev }))]);
};
