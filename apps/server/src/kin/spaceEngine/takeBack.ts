// takeBack(): which of some newly added records can go again, and why each of the others stays.
// Beside decide(), pure and in memory, and like it knows no business.
import { affected } from "./engine.ts";
import type { C } from "./lang.ts";
import { cx, momentOf, type Rec, type State } from "./reader.ts";
import { eyes } from "./sight.ts";
import type { AddedRecord, Stayed, Who } from "./types.ts";

export type TakenBack = {
  readonly state: State;
  readonly wrote: ReadonlyArray<Rec>;
  readonly stayed: ReadonlyArray<Stayed>;
  /** How many stay that this person can no longer open. Never which. */
  readonly hidden: number;
};

/**
 * A record goes only as it was added: nobody changed it, it isn't locked, nothing that stays links to
 * it, and every rule still holds without it. Records that break a rule together stay together.
 */
export function takeBack(
  c: C,
  state: State,
  who: Who,
  asked: ReadonlyArray<AddedRecord>,
): TakenBack {
  const all = new Map(
    Object.values(state.by)
      .flat()
      .map((rec) => [rec.id, rec]),
  );
  const at = (id: unknown) => (typeof id === "string" ? all.get(id) : undefined);
  const e = eyes(c, state, who);
  const sees = (rec: Rec) => e.see === undefined || e.see(rec);
  const locked = (rec: Rec | undefined): boolean => {
    if (rec === undefined) return false;
    const k = c.kinds[rec.kind]!;
    if (k.d.posted) return false;
    return (
      k.d.stages?.[rec.stage]?.locks === true ||
      (k.part !== undefined && locked(at(rec.f[k.part.field])))
    );
  };
  const may = (rec: Rec) => {
    if (who.owner) return true;
    const k = c.kinds[rec.kind]!;
    const act = k.part ? "edit" : k.d.posted ? "reverse" : "add";
    return (k.d.posted || rec.by === who.id) && e.through(rec).some((grant) => grant.do.has(act));
  };

  let hidden = 0;
  const stayed = new Map<string, Stayed["why"]>();
  const going = new Set<string>();
  for (const { id, rev } of asked) {
    const rec = all.get(id);
    if (rec === undefined || rec.undone) continue;
    if (!sees(rec)) hidden += 1;
    else if (locked(rec)) stayed.set(id, "locked");
    else if (rec.rev !== rev) stayed.set(id, "changed");
    else if (!may(rec)) stayed.set(id, "not allowed");
    else going.add(id);
  }

  const linkedFrom = new Map<string, Array<Rec>>();
  for (const rec of all.values()) {
    if (rec.undone) continue;
    for (const field of Object.values(c.kinds[rec.kind]!.fields)) {
      if (field.ty.t !== "link" && field.ty.t !== "links") continue;
      for (const to of [rec.f[field.name]].flat())
        if (typeof to === "string" && going.has(to)) {
          const from = linkedFrom.get(to);
          if (from) from.push(rec);
          else linkedFrom.set(to, [rec]);
        }
    }
  }

  const stamp = momentOf(state);
  while (going.size > 0) {
    const keep = new Map<string, Stayed["why"]>();
    for (const id of going) {
      const from = (linkedFrom.get(id) ?? []).filter((rec) => !going.has(rec.id));
      if (from.length > 0) keep.set(id, from.some(sees) ? "linked" : "rule");
    }
    const gone = new Map(
      [...going].map((id) => {
        const rec = all.get(id)!;
        return [id, { ...rec, rev: rec.rev + 1, changed: stamp, undone: stamp }] as const;
      }),
    );
    const after: State = {
      ...state,
      by: Object.fromEntries(
        Object.entries(state.by).map(([kind, recs]) => [
          kind,
          recs.map((rec) => gone.get(rec.id) ?? rec),
        ]),
      ),
    };
    if (keep.size === 0) {
      const x = cx(c, after, who.id);
      for (const [id, now] of gone)
        for (const { check, rec } of affected(c, state, after, all.get(id), now)) {
          if (c.kinds[check.kind]!.d.posted && check.kind !== now.kind) continue;
          if (check.bad(x, rec)) keep.set(id, "rule");
        }
    }
    if (keep.size === 0)
      return { state: after, wrote: [...gone.values()], stayed: said(stayed), hidden };
    for (const [id, why] of keep) {
      going.delete(id);
      stayed.set(id, why);
    }
  }
  return { state, wrote: [], stayed: said(stayed), hidden };
}
const said = (stayed: ReadonlyMap<string, Stayed["why"]>): ReadonlyArray<Stayed> =>
  [...stayed].map(([id, why]) => ({ id, why }));
