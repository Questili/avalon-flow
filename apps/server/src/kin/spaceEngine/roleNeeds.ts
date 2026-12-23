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
