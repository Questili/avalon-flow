// putBack(): the other way from takeBack(). Which removed records can be here again, and why each of
// the others stays gone. Pure and in memory.
import { isListed } from "../asleep.ts";
import { affected, closedBy, find, lockedBy, sharesNumber } from "../engine.ts";
import type { C, CKind } from "../lang.ts";
import { cx, momentOf, placesOf, type Rec, type State } from "../reader.ts";
import { numberFields } from "../serials.ts";
import { eyes, showsLink, showsStep } from "../sight.ts";
import type { TakenBack } from "../takeBack.ts";
import type { AddedRecord, Stayed, Who } from "../types.ts";

/** A version since may have no such step, choice or decimals: it was held only to records that are here. */
const hasPlace = ({ stages, fields }: CKind, rec: Rec) =>
  (stages.length === 0 || stages.includes(rec.stage)) &&
  Object.values(fields).every(({ name, ty }) => {
    const value = rec.f[name] ?? null;
    if (value === null) return true;
    if (ty.t === "choice") return ty.of.includes(String(value));
    return typeof value !== "number" || Number(value.toFixed(placesOf(ty))) === value;
  });

/**
 * A record comes back only as it was removed: nobody touched it since, its Space still has a place
 * for it, everything it links to is here, what it belongs to isn't locked, no other has its number,
 * and every rule holds with it. It comes with its own parts or not at all. A posted record that was
 * reversed is never brought back: that is a new one.
 */
export function putBack(
  c: C,
  state: State,
  who: Who,
  asked: ReadonlyArray<AddedRecord>,
): TakenBack {
  const e = eyes(c, state, who);
  const sees = (rec: Rec) => e.see === undefined || e.see(rec);
  const may = (rec: Rec) =>
    who.owner ||
    e
      .through(rec)
      .some((grant) =>
        c.kinds[rec.kind]!.part ? grant.do.has("edit") : rec.by === who.id && grant.do.has("add"),
      );
  let hidden = 0;
  const stayed = new Map<string, Stayed["why"]>();
  const coming = new Map<string, Rec>();
  for (const { id, rev } of asked) {
    const rec = find(state, id);
    if (rec === undefined || !rec.undone) continue;
    // Its Space was put away meanwhile: told it is back, nobody would find it.
    if (!isListed(c, rec.kind) || !sees(rec)) hidden += 1;
    else if (rec.rev !== rev) stayed.set(id, "changed");
    else if (c.kinds[rec.kind]!.d.posted || !may(rec)) stayed.set(id, "not allowed");
    else coming.set(id, rec);
  }
  const stamp = momentOf(state);
  const parentOf = (rec: Rec) => {
    const part = c.kinds[rec.kind]!.part;
    const to = part && rec.f[part.field];
    return typeof to === "string" ? to : undefined;
  };
  while (coming.size > 0) {
    const back = new Map(
      [...coming].map(([id, rec]) => {
        const { undone: _, ...here } = rec;
        return [id, { ...here, rev: rec.rev + 1, changed: stamp } satisfies Rec] as const;
      }),
    );
    const after: State = {
      ...state,
      by: Object.fromEntries(
        Object.entries(state.by).map(([kind, recs]) => [
          kind,
          recs.map((rec) => back.get(rec.id) ?? rec),
        ]),
      ),
    };
    const keep = new Map<string, Stayed["why"]>();
    const isHere = (id: string) => {
      const to = find(after, id);
      return to !== undefined && !to.undone;
    };
    for (const [id, now] of back) {
      const links = Object.values(c.kinds[now.kind]!.fields).flatMap((field) =>
        field.ty.t === "link" || field.ty.t === "links"
          ? [now.f[field.name]].flat().filter((one) => typeof one === "string")
          : [],
      );
      const gone = links.filter((to) => !isHere(to));
      const up = parentOf(now);
      const lock =
        up === undefined || back.has(up) ? undefined : lockedBy(c, after, find(after, up));
      const isTold = (to: string) => {
        const rec = find(state, to);
        return rec !== undefined && sees(rec) && showsLink(e, now, to);
      };
      if (!hasPlace(c.kinds[now.kind]!, now)) keep.set(id, "rule");
      else if (gone.length > 0) keep.set(id, gone.some(isTold) ? "linked" : "rule");
      else if (lock) keep.set(id, showsStep(e, lock) ? "locked" : "rule");
      else if (closedBy(c, after, now)) keep.set(id, "rule");
    }
    const numbered = [...back.values()].map((rec) => {
      const kind = c.kinds[rec.kind]!;
      return { rec, kind, fields: numberFields(kind).map(({ name }) => name) };
    });
    for (const { rec } of sharesNumber(after, numbered))
      if (!keep.has(rec.id)) keep.set(rec.id, "rule");
    if (keep.size === 0) {
      const x = cx(c, after, who.id);
      // As a new one first, for its own rules, then as a change, for the rules of what reads it.
      for (const [id, now] of back)
        for (const was of [undefined, coming.get(id)!])
          for (const { check, rec } of affected(c, state, after, was, now)) {
            if (c.kinds[check.kind]!.d.posted && check.kind !== now.kind) continue;
            if (check.bad(x, rec)) keep.set(id, "rule");
          }
    }
    if (keep.size === 0) return { state: after, wrote: [...back.values()], stayed: said(), hidden };
    for (const [id, why] of keep) {
      let at: string | undefined = id;
      while (at !== undefined && coming.has(at)) {
        const rec: Rec = coming.get(at)!;
        stayed.set(at, why);
        coming.delete(at);
        at = parentOf(rec);
      }
    }
  }
  return { state, wrote: [], stayed: said(), hidden };

  function said(): ReadonlyArray<Stayed> {
    return [...stayed].map(([id, why]) => ({ id, why }));
  }
}
