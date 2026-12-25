// roleNeeds.ts: what a role can't show by itself, because its records follow others it doesn't open.
import type { C } from "./lang.ts";
import { heldIn, withAlso } from "./roles.ts";
import { grantsBy, topKind } from "./sight.ts";

/** The first kind on the way up that is closed, and whether every record needs one. */
type Closed = { readonly on: string; readonly all: boolean };
const closedAbove = (c: C, held: ReadonlyArray<string>, kind: string): Closed | undefined => {
  const at = c.kinds[kind]!;
  let some: Closed | undefined;
  for (const link of at.follows) {
    const { to, need } = at.fields[link]!.d;
    const up = topKind(c, to!);
    const closed = held.some((role) => grantsBy(c, role, up).length > 0)
      ? closedAbove(c, held, up)
      : { on: up, all: true };
    if (closed === undefined) continue;
    if (need && closed.all) return closed;
    // A record that names none is still shown.
    some ??= { on: closed.on, all: false };
  }
  return some;
};

/** Whether these roles open at least some of a kind. */
export const opens = (c: C, held: ReadonlyArray<string>, kind: string): boolean =>
  held.some((role) => grantsBy(c, role, kind).length > 0) &&
  closedAbove(c, held, kind)?.all !== true;

export type RoleNeed = {
  /** The kind that has to be open to them, whichever Space keeps it. */
  readonly on: string;
  /** What this role shows none of without it, and what it shows only when it names none. */
  readonly none: ReadonlyArray<string>;
  readonly some: ReadonlyArray<string>;
};
/** What this role of a Space can't show someone who holds these other roles besides. */
export const needsOf = (
  c: C,
  space: string,
  role: string,
  besides: ReadonlyArray<string> = [],
): ReadonlyArray<RoleNeed> => {
  const own = withAlso(c, [heldIn(space, role)]);
  const held = [...own, ...withAlso(c, besides)];
  const kinds = new Set(own.flatMap((one) => Object.keys(c.roles[one] ?? {})));
  const found = [...kinds].flatMap((kind) => {
    const closed = c.kinds[kind]?.space === space ? closedAbove(c, held, kind) : undefined;
    return closed === undefined ? [] : [{ kind, ...closed }];
  });
  return [...Map.groupBy(found, (one) => one.on)].map(([on, same]) => ({
    on,
    none: same.filter((one) => one.all).map((one) => one.kind),
    some: same.filter((one) => !one.all).map((one) => one.kind),
  }));
};

/**
 * Kinds of a Space its role may add and never can: each needs a link to a record another Space
 * keeps, and nothing they hold opens those.
 */
export const cantAdd = (
  c: C,
  space: string,
  role: string,
  besides: ReadonlyArray<string> = [],
): ReadonlyArray<{ readonly on: string; readonly kind: string }> => {
  const own = withAlso(c, [heldIn(space, role)]);
  const held = [...own, ...withAlso(c, besides)];
  // Whoever edits a record adds its parts, such as the lines of a bill.
  const added = Object.keys(c.kinds).filter((kind) => {
    const { space: kept, part } = c.kinds[kind]!;
    const top = topKind(c, kind);
    return (
      kept === space &&
      own.some((one) => grantsBy(c, one, top).some((grant) => grant.do.has(part ? "edit" : "add")))
    );
  });
  return added.flatMap((kind) =>
    Object.values(c.kinds[kind]!.fields).flatMap(({ d }) => {
      if (d.type !== "link" || !d.need || d.auto || d.start !== undefined) return [];
      const on = topKind(c, d.to!);
      return c.kinds[on]!.space === space || opens(c, held, on) ? [] : [{ on, kind }];
    }),
  );
};

/** Sorts roles of a Space that open these records: those that open all of them, and of those the ones that give least. */
export const leastFirst = (c: C, space: string, on: string, roles: ReadonlyArray<string>) => {
  const gives = (role: string) => {
    const held = withAlso(c, [heldIn(space, role)]);
    const grants = Object.keys(c.kinds).flatMap((kind) =>
      held.flatMap((one) => grantsBy(c, one, kind).map((grant) => ({ kind, grant }))),
    );
    const total = (of: (one: (typeof grants)[number]) => number) =>
      grants.reduce((sum, one) => sum + of(one), 0);
    return [
      grants.some(({ kind, grant }) => kind === on && grant.see === undefined) ? 0 : 1,
      new Set(grants.map((one) => one.kind)).size,
      total(({ grant }) => grant.do.size),
      total(({ kind, grant }) => grant.show?.size ?? Object.keys(c.kinds[kind]!.fields).length),
    ];
  };
  return roles
    .map((role) => ({ role, gives: gives(role) }))
    .toSorted((a, b) => a.gives.map((one, at) => one - b.gives[at]!).find((by) => by !== 0) ?? 0)
    .map((one) => one.role);
};

/** What a Space calls the role meant for the whole team, as the guide for building one teaches. */
const TEAM = "team";
/**
 * The role a teammate ordinarily gets: the one a Space keeps for its team, else the one that gives
 * least. Whoever lets them in is shown what it gives and can pick another.
 */
export const usualRole = (
  c: C,
  roles: ReadonlyArray<{ readonly role: string; readonly spaces: ReadonlyArray<string> }>,
): string | undefined => {
  if (roles.some(({ role }) => role === TEAM)) return TEAM;
  const gives = ({ role, spaces }: (typeof roles)[number]) => {
    const held = withAlso(
      c,
      spaces.map((space) => heldIn(space, role)),
    );
    const all = Object.keys(c.kinds).flatMap((kind) =>
      held.flatMap((one) => grantsBy(c, one, kind).map((grant) => ({ kind, grant }))),
    );
    const shown = all.flatMap(({ kind, grant }) =>
      [...(grant.show ?? Object.keys(c.kinds[kind]!.fields))].map((name) => `${kind}.${name}`),
    );
    return [
      new Set(all.map((one) => one.kind)).size,
      new Set(shown).size,
      all.reduce((sum, { grant }) => sum + grant.do.size, 0),
    ];
  };
  return roles
    .map((one) => ({ role: one.role, gives: gives(one) }))
    .filter((one) => one.gives[0]! > 0)
    .toSorted((a, b) => a.gives.map((n, at) => n - b.gives[at]!).find((by) => by !== 0) ?? 0)[0]
    ?.role;
};
