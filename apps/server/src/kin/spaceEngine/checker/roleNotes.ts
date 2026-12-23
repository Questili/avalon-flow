// roleNotes.ts: what a role is shown that rests on something it can't open. Not wrong, but worth an owner's knowing.
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { ANY, type C, type Node, type Read } from "../lang.ts";
import type { Who } from "../types.ts";
import type { RoleProof } from "./roleProof.ts";
import { needsOf, opens } from "../roleNeeds.ts";
import { withAlso, withHeldRoles } from "../roles.ts";
import {
  allReads,
  directReads,
  givenBy,
  grantsBy,
  listOpen,
  shows,
  standsOnFull,
  topKind,
  totalsOf,
} from "../sight.ts";

type Proved = { readonly c: C; readonly proof: RoleProof };

/** What there is to tell about a role, without what was already so in the version that is live. */
export function roleNotes(c: C, role: string, proof: RoleProof, live?: Proved): string[] {
  const out = new Set<string>();
  const notice = (say: string) => out.add(say);
  const who: Who = { id: "ana", owner: false, roles: [role] };
  const own = givenBy(c, role);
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
          `${role} will see ${k}.${f} counting only the ${h} they can open, so an owner's may differ. To show them the same figure as an owner, put ${f} in ${g.at}.in_full`,
        );
    }
  for (const [k, g] of own) {
    // Another of the role's grants on the same records, or on all of them, may show it.
    const shown = c.roles[role]![k]!.filter((one) => !one.see || Equal.equals(one.see, g.see));
    const { title } = c.kinds[k]!;
    const read = title.filter((name) => shown.some(({ show }) => !show || show.has(name)));
    const isNamed = read.length > 0;
    // Called only by records they can't open, each reads "Private".
    const shut = read.flatMap((name) => {
      const ty = c.kinds[k]!.fields[name]?.ty;
      return (ty?.t === "link" || ty?.t === "links") &&
        ty.to !== ANY &&
        grantsBy(c, role, ty.to).length === 0
        ? [ty.to]
        : [];
    });
    if (isNamed && shut.length === read.length)
      notice(
        `${role} will see every one of the ${k} called “Private” until they also hold a role that opens ${[...new Set(shut)].join(" or ")}. Tell the owner to give both, or add something they can read to kinds.${k}.title`,
      );
    if (title.length > 0 && !isNamed)
      notice(
        `${role} will see ${k} and not what each is called, so every one reads the same. Unless that is meant, add ${title.join(" and ")} to ${g.at}.show`,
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
  for (const rule of toldBy(c, proof.rests))
    notice(`${role} is told why by ${rule} even when it is about records they can't open`);
  const silent = silentIn(c, rests);
  if (rests.length)
    notice(
      `A refusal can tell ${role} one yes or no about records they can't open: ${rests.join(", ")}${silent.length ? `. ${silent.length === rests.length ? "It" : `For ${silent.join(", ")} it`} only says a rule doesn't allow it. If they may know which, add \`tell: true\` beside its \`say\`` : ""}`,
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
  // Said every time: an owner asks what a role can see long after it went live.
  const { whole, partly } = totalsOf(c, [role]);
  if (whole.length) notice(`${role} sees the totals over every record of ${whole.join(", ")}`);
  if (partly.length)
    notice(`${role} sees ${partly.join(", ")} counted over only the records they can open`);
  return [...out];
}
/**
 * Roles that would show nothing by themselves, because what they give follows records they don't
 * open. Said to whoever builds it, with what to paste or what to tell the owner.
 */
export function needNotes(bare: C): string[] {
  const c = withHeldRoles(bare);
  const parts = new Set(Object.values(c.also).flat());
  const chosen = Object.keys(c.roles).filter((one) => one.includes("/") && !parts.has(one));
  return chosen.flatMap((one) => {
    const [space, role] = one.split("/") as [string, string];
    return needsOf(c, space, role).map(({ on, none, some }) => {
      const keeper = c.kinds[on]!.space;
      const kinds = [...none, ...some];
      const shows = [
        ...(none.length ? [`no ${none.join(" or ")}`] : []),
        ...(some.length ? [`only ${some.join(" and ")} with no ${on}`] : []),
      ].join(", and ");
      const says = `By itself ${role} shows ${shows}: they follow ${on}, and ${role} doesn't open ${on}.`;
      if (keeper === space)
        return `${says} Open them to it too: {"set": {"roles.${role}.${on}": {"see": "all", "show": ["${(c.kinds[on]!.title.length ? c.kinds[on]!.title : ["name"]).join(`", "`)}"], "do": []}}}.`;
      const held = withAlso(c, [one]);
      const fits = chosen.filter(
        (other) =>
          other.startsWith(`${keeper}/`) &&
          !needsOf(c, space, role, [other]).some((left) => left.on === on),
      );
      const clear = kinds.filter((kind) => stays(c, held, kind).length === 0);
      const set = kinds.filter((kind) => !clear.includes(kind));
      const paste = {
        ...(clear.length ? { clear: clear.map((kind) => `kinds.${kind}.follows`) } : {}),
        ...(set.length
          ? {
              set: Object.fromEntries(
                set.map((kind) => [`kinds.${kind}.follows`, stays(c, held, kind)]),
              ),
            }
          : {}),
      };
      return `${says} ${
        fits.length
          ? `Whoever gets ${role} needs a role in ${keeper} too (${fits.map((other) => other.slice(keeper.length + 1)).join(", ")}). Giving ${role} offers that in the same tap, so tell the owner to expect it.`
          : `No role in ${keeper} opens them either, so add one there.`
      } If ${role} should see them without it, even for ${on} nobody showed them: ${toJson(paste)}.`;
    });
  });
}
/** Fields a Space adds to another's kind that every role there leaves out, so only owners could use them. */
export const addedNotes = (c: C): string[] =>
  Object.values(c.kinds).flatMap((kind) => {
    const roles = Object.keys(c.roles).filter((role) => grantsBy(c, role, kind.name).length > 0);
    return Object.values(kind.fields).flatMap(({ name, from, d }) =>
      from === undefined ||
      d.auto ||
      roles.length === 0 ||
      roles.some((role) => grantsBy(c, role, kind.name).some((g) => shows(c, g, kind.name, name)))
        ? []
        : [
            `Only owners will see or fill in ${kind.name}.${name}, which ${from} adds: no role in ${kind.space} shows it. Unless that is meant, draft ${kind.space} again with ${name} in ${roles.map((role) => `roles.${role.split("/").at(-1)}.${kind.name}.show`).join(" or ")}`,
          ],
    );
  });
/** The links a kind can still follow for these roles. */
const stays = (c: C, held: ReadonlyArray<string>, kind: string) => {
  const { follows, fields } = c.kinds[kind]!;
  return follows.filter((link) => opens(c, held, topKind(c, fields[link]!.d.to!)));
};
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The rules among these that `tell` everyone they stop, as `kind.rule`. */
const toldBy = (c: C, rests: ReadonlySet<string>) => [
  ...new Set(
    Object.values(c.kinds).flatMap((k) =>
      [
        ...k.rules,
        ...Object.values(k.only).flat(),
        ...k.closings.map((one) => one.rule),
        ...(k.unique ? [{ name: "unique", tell: k.unique.tell }] : []),
        ...(k.apart ? [{ name: "apart", tell: k.apart.tell }] : []),
      ].flatMap(({ name, tell }) => {
        const at = `${k.name}.${name}`;
        return tell && rests.has(at) ? [at] : [];
      }),
    ),
  ),
];

/** Those of these refusals whose own words nobody hears who can't open what they are about. */
const silentIn = (c: C, rests: ReadonlyArray<string>) => {
  const told = toldBy(c, new Set(rests));
  return rests.filter((at) => {
    const [kind = "", name = ""] = at.split(".");
    return (
      !told.includes(at) && !["needs", "once", "same", "currency"].includes(name) && !!c.kinds[kind]
    );
  });
};

/** What a formula reads: `whole` through a value this role is shown worked out over everything. */
function readsOf(c: C, role: string, n: Node, k: string): { whole: Read[]; some: Read[] } {
  const whole: Read[] = [];
  const some: Read[] = [];
  for (const r of directReads(c, n, k)) {
    const value = c.kinds[r.kind]?.values[r.name];
    if (!value) some.push(r);
    else if (grantsBy(c, role, r.kind).some((g) => g.full.has(r.name)))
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
            !grantsBy(c, role, r.kind).some((g) => !g.see && (!g.show || g.show.has(r.name))),
        )
        .map((r) => r.kind),
    ),
  ].join(", ");
}
