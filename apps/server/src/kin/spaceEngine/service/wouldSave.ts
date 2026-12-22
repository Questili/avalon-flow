import { eyes, fieldFor } from "../engine.ts";
import type { C } from "../lang.ts";
import type { Rec, State } from "../reader.ts";
import type { Raw, RawRow, Who } from "../types.ts";

/**
 * What a dry run would save, as the asker may read it. Fields only: a worked-out value may stand on
 * records the store didn't load. An amount kept in a linked record's currency is its bare number.
 */
export const wouldSave = (
  c: C,
  state: State,
  who: Who,
  wrote: ReadonlyArray<Rec>,
): ReadonlyArray<RawRow> => {
  const at = eyes(c, state, who);
  return wrote.map((rec) => {
    const kind = c.kinds[rec.kind]!;
    const cells: Record<string, Raw> = {};
    for (const name of [...(kind.stages.length ? ["stage"] : []), ...Object.keys(kind.fields)]) {
      const value = fieldFor(at, rec, name);
      if (value !== undefined) cells[name] = value;
    }
    return {
      id: rec.id,
      kind: rec.kind,
      rev: rec.rev,
      stage: "stage" in cells ? rec.stage || null : null,
      currency: kind.cur === "home" ? null : rec.cur,
      cells,
    };
  });
};
