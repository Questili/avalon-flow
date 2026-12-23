import { eyes, fieldFor, nextNumber } from "../engine.ts";
import type { C } from "../lang.ts";
import type { Rec, State } from "../reader.ts";
import { numberFields } from "../serials.ts";
import { canHave } from "../sight.ts";
import type { Raw, RawRow, Shown, Who } from "../types.ts";

/** The number each field of these kinds gives next, where the asker may be shown one. */
export const numbersNext = (c: C, state: State, who: Who, kinds: ReadonlySet<string>) =>
  Object.fromEntries(
    [...kinds].flatMap((name) => {
      const kind = c.kinds[name]!;
      return numberFields(kind).flatMap((field) =>
        canHave(c, who, name, field.name)
          ? [[`${name}.${field.name}`, nextNumber(kind, field, state).text] as const]
          : [],
      );
    }),
  );

/**
 * What a dry run would save, as the asker may read it. Fields, and of the worked-out values only
 * those in `shown`: any other may stand on records the store didn't load. An amount kept in a linked record's currency is its bare number.
 */
export const wouldSave = (
  c: C,
  state: State,
  who: Who,
  wrote: ReadonlyArray<Rec>,
  shown: Shown = {},
): ReadonlyArray<RawRow> => {
  const at = eyes(c, state, who);
  return wrote.map((rec) => {
    const kind = c.kinds[rec.kind]!;
    const cells: Record<string, Raw> = {};
    for (const name of [
      ...(kind.stages.length ? ["stage"] : []),
      ...Object.keys(kind.fields),
      ...(shown[rec.kind] ?? []),
    ]) {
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
