import { stableStringify } from "@t3tools/shared/relaySigning";

import { sha256Hex } from "../../shortHash.ts";
import { print } from "../formula.ts";
import { alsoIn, type C, type CGrant, type Def, type Node } from "../lang.ts";
import { heldIn, withAlso } from "../roles.ts";
import { directReads, givenBy, maySet, shows } from "../sight.ts";
import { covers, whichOf } from "./ruleWords.ts";

// Which of some roles gives least, and exactly what a role gives, worked out from the rules themselves.

/** One role in the Spaces it is given in together. */
export type RoleIn = { readonly role: string; readonly spaces: ReadonlyArray<string> };
const grantsIn = (c: C, { role, spaces }: RoleIn) =>
  withAlso(
    c,
    spaces.map((space) => heldIn(space, role)),
  ).flatMap((one) => givenBy(c, one));

const namesOf = (c: C, kind: string) => [
  "stage",
  ...Object.keys(c.kinds[kind]!.fields),
  ...Object.keys(c.kinds[kind]!.values),
];
const isWithin = (some: ReadonlySet<string>, all: ReadonlySet<string>) =>
  [...some].every((one) => all.has(one));
const settable = (c: C, kind: string, grant: CGrant) =>
  new Set(
    grant.do.has("add") || grant.do.has("edit")
      ? Object.keys(c.kinds[kind]!.fields).filter((name) => maySet(c, grant, kind, name))
      : [],
  );

/** Whether every record one grant opens is opened by another too. */
export const opensNoMore = (c: C, kind: string, one: CGrant, other: CGrant): boolean => {
  if (other.see === undefined) return true;
  if (one.see === undefined) return false;
  if (print(one.see) === print(other.see)) return true;
  const [narrow, wide] = [whichOf(c, kind, one.see), whichOf(c, kind, other.see)];
  // A rule no sentence can say is never taken to be the narrower one.
  return narrow !== undefined && wide !== undefined && covers(wide, narrow);
};
/** Whether one grant opens nothing, shows nothing and lets nothing be done that another doesn't. */
const grantWithin = (c: C, kind: string, one: CGrant, other: CGrant) => {
  const shown = (grant: CGrant) =>
    new Set(namesOf(c, kind).filter((name) => !grant.show || grant.show.has(name)));
  return (
    isWithin(one.do, other.do) &&
    isWithin(one.full, other.full) &&
    isWithin(shown(one), shown(other)) &&
    isWithin(settable(c, kind, one), settable(c, kind, other)) &&
    opensNoMore(c, kind, one, other)
  );
};
const roleWithin = (c: C, one: RoleIn, other: RoleIn) => {
  const wide = grantsIn(c, other);
  return grantsIn(c, one).every(([kind, grant]) =>
    wide.some(([on, has]) => on === kind && grantWithin(c, kind, grant, has)),
  );
};

/**
 * The one role that gives nothing any of the others doesn't. Undefined when each gives something of
 * its own, or two give the same: that is for a person to choose, never for the order they stand in.
 */
export const leastOf = (c: C, roles: ReadonlyArray<RoleIn>): string | undefined => {
  const some = roles.filter((one) => grantsIn(c, one).length > 0);
  const least = some.filter((one) =>
    some.every((other) => other === one || roleWithin(c, one, other)),
  );
  return least.length === 1 ? least[0]!.role : undefined;
};

/** What a Space calls the role meant for the whole team, as the guide for building one teaches. */
const TEAM = "team";
/** The role a teammate ordinarily gets: the one a Space keeps for its team, else the least there is. */
export const usualRole = (c: C, roles: ReadonlyArray<RoleIn>): string | undefined =>
  roles.some(({ role }) => role === TEAM) ? TEAM : leastOf(c, roles);

/**
 * These roles without any that gives just what another does while some Space sleeps, as whoever may
 * also say which client a task is for before there are clients. Two written alike are both kept:
 * that is how someone wanted them.
 */
export const withoutTwins = <One extends RoleIn>(
  c: C,
  defs: ReadonlyMap<string, Def>,
  asleep: ReadonlySet<string>,
  roles: ReadonlyArray<One>,
): ReadonlyArray<One> => {
  if (asleep.size === 0) return roles;
  const written = ({ role, spaces }: RoleIn) =>
    stableStringify(
      spaces.map((space) => {
        const own = defs.get(space);
        return own && [role, ...alsoIn(own, role)].map((one) => own.roles?.[one] ?? null);
      }),
    );
  const isTwin = (one: RoleIn, other: RoleIn) =>
    one.spaces.length === other.spaces.length &&
    one.spaces.every((space) => other.spaces.includes(space)) &&
    roleWithin(c, one, other) &&
    roleWithin(c, other, one) &&
    written(one) !== written(other);
  // Only one that stays can stand in for another, and the team's own always stays.
  const kept: Array<One> = [];
  for (const one of roles.toSorted((a, b) => Number(b.role === TEAM) - Number(a.role === TEAM)))
    if (!kept.some((other) => isTwin(one, other))) kept.push(one);
  return roles.filter((one) => kept.includes(one));
};

/**
 * Exactly what these roles give now, as one mark: every grant, and every formula one stands on in
 * whichever Space keeps it. It changes when a right does, even where its words and the versions of
 * these Spaces don't.
 */
export const grantsMark = (
  c: C,
  gives: ReadonlyArray<{ readonly space: string; readonly role: string }>,
): string => {
  const formulas = new Map<string, string>();
  const follow = (node: Node, kind: string): void => {
    for (const read of directReads(c, node, kind)) {
      const value = c.kinds[read.kind]?.values[read.name];
      const key = `${read.kind}.${read.name}`;
      if (value === undefined || formulas.has(key)) continue;
      formulas.set(key, print(value.node));
      follow(value.node, read.kind);
    }
  };
  const grants = gives.flatMap(({ space, role }) =>
    grantsIn(c, { role, spaces: [space] }).map(([kind, grant]) => {
      const shown = namesOf(c, kind).filter(
        (name) => name === "stage" || shows(c, grant, kind, name),
      );
      if (grant.see !== undefined) follow(grant.see, kind);
      for (const name of shown) {
        const value = c.kinds[kind]!.values[name];
        if (value === undefined) continue;
        formulas.set(`${kind}.${name}`, print(value.node));
        follow(value.node, kind);
      }
      return {
        space,
        role,
        kind,
        see: grant.see === undefined ? null : print(grant.see),
        shown: grant.show === undefined ? shown : shown.filter((name) => grant.show!.has(name)),
        do: [...grant.do].toSorted(),
        set: [...settable(c, kind, grant)].toSorted(),
        full: [...grant.full].toSorted(),
      };
    }),
  );
  return sha256Hex(stableStringify([grants, [...formulas].toSorted()]));
};
