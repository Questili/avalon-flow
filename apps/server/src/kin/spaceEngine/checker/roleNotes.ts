// roleNotes.ts: what a role is shown that rests on something it can't open. Not wrong, but worth an owner's knowing.
import type { C, Node, Read } from "../lang.ts";
import type { Who } from "../types.ts";
import type { RoleProof } from "./roleProof.ts";
import { allReads, directReads, grantOf, listOpen, standsOnFull } from "../sight.ts";

type Proved = { readonly c: C; readonly proof: RoleProof };

/** What there is to tell about a role, without what was already so in the version that is live. */
export function roleNotes(c: C, role: string, proof: RoleProof, live?: Proved): string[] {
  const out = new Set<string>();
  const notice = (say: string) => out.add(say);
  const who: Who = { id: "ana", owner: false, roles: [role] };
  const own = Object.entries(c.roles[role]!);
  const unshown = [...proof.unshown].filter((at) => !live?.proof.unshown.has(at));
  // That something links to a record is all a refused removal can say, in any Space. It isn't news.
  const rests = [...proof.rests].filter(
    (at) => !live?.proof.rests.has(at) && !at.endsWith(".linked"),
  );
  const isPart = (k: string) => !!c.kinds[k]!.part;
  for (const [k, g] of own)
    for (const f of g.full) {
      const h = hiddenKinds(c, role, c.kinds[k]!.values[f]!.node, k);
      if (h) notice(`${role} will see ${k}.${f}, worked out from ${h} they can't open`);
    }
  for (const [k, g] of own)
    for (const f of g.show ?? []) {
      const v = c.kinds[k]!.values[f];
      if (!v || g.full.has(f)) continue;
      const { whole, some } = readsOf(c, role, v.node, k);
      const all = named(c, role, whole);
      if (all) notice(`${role} will see ${k}.${f}, worked out from ${all} they can't open`);
      const h = named(c, role, some);
      if (h)
        notice(
          `${role} will see ${k}.${f} counting only the ${h} they can open, so an owner's may differ`,
        );
    }
  for (const [k, from] of proof.access)
    if (!isPart(k))
      notice(
        `Which ${k} ${role} can open depends on ${from.join(", ")} they may not be able to open`,
      );
  for (const line of proof.copies) notice(line);
  if (unshown.length)
    notice(
      `A refusal can tell ${role} one yes or no about fields they aren't shown: ${unshown.join(", ")}`,
    );
  if (rests.length)
    notice(
      `A refusal can tell ${role} one yes or no about records they can't open: ${rests.join(", ")}`,
    );
  for (const l of c.lists)
    if (
      l.where &&
      listOpen(c, who, l) &&
      hiddenKinds(c, role, l.where, l.kind) &&
      standsOnFull(c, who, l.where, l.kind)
    )
      notice(
        `${role}'s list ${l.id} is filtered by something worked out from ${hiddenKinds(c, role, l.where, l.kind)} they can't open`,
      );

  if (live) for (const say of roleNotes(live.c, role, live.proof)) out.delete(say);
  return [...out];
}
/** What a formula reads: `whole` through a value this role is shown worked out over everything. */
function readsOf(c: C, role: string, n: Node, k: string): { whole: Read[]; some: Read[] } {
  const whole: Read[] = [];
  const some: Read[] = [];
  for (const r of directReads(c, n, k)) {
    const value = c.kinds[r.kind]?.values[r.name];
    if (!value) some.push(r);
    else if (grantOf(c, role, r.kind)?.full.has(r.name))
      whole.push(...allReads(c, value.node, r.kind));
    else {
      const under = readsOf(c, role, value.node, r.kind);
      whole.push(...under.whole);
      some.push(...under.some);
    }
  }
  return { whole, some };
}
function hiddenKinds(c: C, role: string, n: Node, k: string) {
  return named(c, role, allReads(c, n, k));
}
/** The kinds among these that this role can't open, or not all of. */
function named(c: C, role: string, from: ReadonlyArray<Read>) {
  return [
    ...new Set(
      from
        .filter(
          (r) =>
            r.kind &&
            (!grantOf(c, role, r.kind) ||
              grantOf(c, role, r.kind)!.see ||
              (grantOf(c, role, r.kind)!.show && !grantOf(c, role, r.kind)!.show!.has(r.name))),
        )
        .map((r) => r.kind),
    ),
  ].join(", ");
}
