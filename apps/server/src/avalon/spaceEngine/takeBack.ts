// takeBack(): which of some newly added records can go again, and why each of the others stays.
// Beside decide(), pure and in memory, and like it knows no business.
import { affected, closedBy, lockedBy } from "./engine.ts";
import type { C } from "./lang.ts";
import { cx, momentOf, type Rec, type State } from "./reader.ts";
import { eyes, showsLink, showsStep } from "./sight.ts";
import type { AddedRecord, Stayed, Who } from "./types.ts";

export type TakenBack = {
  readonly state: State;
  readonly wrote: ReadonlyArray<Rec>;
  readonly stayed: ReadonlyArray<Stayed>;
  /** How many this person can no longer open, still there or not. Never which. */
  readonly hidden: number;
};

/**
 * A record goes only as it was added: nobody changed it, nothing that stays links to it, and every rule
 * still holds without it. Records that break a rule together stay together. One that came in locked may
 * go again; what it is part of holds it only when that stays. One that came in beside a record stays
 * with it: a kept invoice keeps its payments.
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
  const e = eyes(c, state, who);
  const sees = (rec: Rec) => e.see === undefined || e.see(rec);
  // A posted record is never locked: it can always be reversed.
  const lockOf = (rec: Rec) => (c.kinds[rec.kind]!.d.posted ? undefined : lockedBy(c, state, rec));
  const isToldLocked = (lock: Rec | undefined) => lock !== undefined && showsStep(e, lock);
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
    if (rec === undefined) continue;
    // Counted whether it is still there or not: that it was removed is no longer theirs to know.
    if (!sees(rec)) hidden += 1;
    else if (rec.undone) continue;
    else if (rec.rev !== rev) stayed.set(id, isToldLocked(lockOf(rec)) ? "locked" : "changed");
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

  const mainOf = new Map(asked.map(({ id, of }) => [id, of]));
  const isBesideKept = (rec: Rec) => {
    const main = mainOf.get(rec.id);
    if (main === undefined || main === rec.kind) return false;
    return Object.values(c.kinds[rec.kind]!.fields).some((field) => {
      const to = field.ty.t === "link" ? all.get(String(rec.f[field.name])) : undefined;
      return to?.kind === main && mainOf.has(to.id) && !to.undone && !going.has(to.id);
    });
  };

  const said = (): ReadonlyArray<Stayed> =>
    [...stayed].map(([id, why]) => {
      const from = why === "linked" ? (linkedFrom.get(id) ?? []) : [];
      const seen = from.filter((rec) => showsLink(e, rec, id)).map((rec) => rec.id);
      return seen.length > 0 ? { id, why, from: seen } : { id, why };
    });

  const stamp = momentOf(state);
  while (going.size > 0) {
    const keep = new Map<string, Stayed["why"]>();
    for (const id of going) {
      const from = (linkedFrom.get(id) ?? []).filter((rec) => !going.has(rec.id));
      const lock = lockOf(all.get(id)!);
      if (lock && !going.has(lock.id)) keep.set(id, isToldLocked(lock) ? "locked" : "rule");
      else if (closedBy(c, state, all.get(id))) keep.set(id, "rule");
      else if (from.length > 0)
        keep.set(id, from.some((rec) => showsLink(e, rec, id)) ? "linked" : "rule");
      else if (isBesideKept(all.get(id)!)) keep.set(id, "rule");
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
    if (keep.size === 0) return { state: after, wrote: [...gone.values()], stayed: said(), hidden };
    for (const [id, why] of keep) {
      going.delete(id);
      stayed.set(id, why);
    }
  }
  return { state, wrote: [], stayed: said(), hidden };
}
