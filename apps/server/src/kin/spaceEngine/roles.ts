import { everyName } from "./asleep.ts";
import { alsoIn, named, type C, type CGrant, type Def, type Node } from "./lang.ts";
import { givenBy } from "./sight.ts";

/**
 * A role is held in one Space. Two Spaces may both have a "sales", and being given the one in Deals
 * opens nothing in Clients. A definition's own role names stay as they are beside these.
 */
export const heldIn = (space: string, role: string) => `${space}/${role}`;

export const withHeldRoles = (c: C): C => {
  const roles: C["roles"] = named(Object.entries(c.roles));
  for (const [role, grants] of Object.entries(c.roles))
    for (const [kind, grant] of Object.entries(grants)) {
      const held = heldIn(c.kinds[kind]!.space, role);
      (roles[held] ??= named())[kind] = grant;
    }
  // One that only brings others is held like any other.
  for (const role of Object.keys(c.also)) roles[role] ??= named();
  return { ...c, roles };
};

/** Everything someone holds: the roles they were given, then what each of those brings with it. */
export const withAlso = (c: C, given: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set([...given, ...given.flatMap((role) => c.also[role] ?? [])]),
];

/** Roles another role brings. They only make sense with it, so nobody is offered one by itself. */
const partsOf = (def: Pick<Def, "roles">): ReadonlySet<string> =>
  new Set(Object.keys(def.roles ?? {}).flatMap((role) => alsoIn(def, role)));
/**
 * The roles an owner chooses from, in the order they were written. With `c`, without those that open
 * nothing while another Space sleeps.
 */
export const offeredIn = (def: Pick<Def, "roles" | "kinds">, c?: C): ReadonlyArray<string> => {
  const parts = partsOf(def);
  const isShut = (role: string) => {
    const given = [role, ...alsoIn(def, role)].map((one) => c?.roles[one] ?? {});
    const isOwn = (kind: string) => Object.hasOwn(def.kinds ?? {}, kind);
    return (
      given.some((grants) => everyName(grants).some(isOwn)) &&
      !given.some((grants) => Object.keys(grants).some(isOwn))
    );
  };
  return Object.keys(def.roles ?? {}).filter((role) => !parts.has(role) && !isShut(role));
};
/** The roles people know this one by: itself, or those that bring it. */
export const knownBy = (def: Pick<Def, "roles">, role: string): ReadonlyArray<string> => {
  const by = Object.keys(def.roles ?? {}).filter((one) => alsoIn(def, one).includes(role));
  return by.length > 0 ? by : [role];
};

/** What some grants give between them. It forgets which records each gives which details of. */
export const joined = (grants: ReadonlyArray<CGrant>): CGrant =>
  grants.reduce((a, b) => {
    const see: Node | undefined = a.see &&
      b.see && { op: "or", a: a.see, b: b.see, ty: { t: "bool" } };
    const keeps = (g: CGrant, name: string) =>
      g.fixed.has(name) || g.do.size === 0 || (g.show !== undefined && !g.show.has(name));
    return {
      at: a.at,
      see,
      show: a.show && b.show && new Set([...a.show, ...b.show]),
      full: new Set([...a.full, ...b.full]),
      fixed: new Set([...a.fixed, ...b.fixed].filter((name) => keeps(a, name) && keeps(b, name))),
      do: new Set([...a.do, ...b.do]),
    };
  });
/** Whether some grants give this on every record they open, and not only where one of them does. */
export const isWhole = (grants: ReadonlyArray<CGrant>, gives: (grant: CGrant) => boolean) =>
  grants.every((one) => gives(one) || grants.some((other) => !other.see && gives(other)));
export const givesName =
  (name: string) =>
  ({ show, full }: CGrant) =>
    show === undefined || show.has(name) || full.has(name);
/**
 * What was already shown or done on some records, and now is on others as well. Only where either
 * side has several grants: with one, a change to its `see` says it all.
 */
export const widened = (
  before: ReadonlyArray<CGrant>,
  after: ReadonlyArray<CGrant>,
  names: ReadonlyArray<string>,
  spell: (see: Node) => string,
) => {
  const isWider = (gives: (grant: CGrant) => boolean) => {
    const [had, has] = [before, after].map((some) =>
      some.filter(gives).map(({ see }) => (see === undefined ? "all" : spell(see))),
    ) as [string[], string[]];
    return had.length > 0 && !had.includes("all") && has.some((one) => !had.includes(one));
  };
  if (before.length < 2 && after.length < 2) return { shows: [], does: [] };
  return {
    shows: names.filter((name) => isWider(givesName(name))),
    does: [...new Set(after.flatMap((grant) => [...grant.do]))].filter((act) =>
      isWider((grant) => grant.do.has(act)),
    ),
  };
};
/**
 * The same company with one entry for each role an owner chooses from, holding all it brings. Only
 * for saying what a change means.
 */
export const asOffered = (c: C): C => {
  const parts = new Set(Object.values(c.also).flat());
  const roles: C["roles"] = named();
  for (const role of new Set([...Object.keys(c.roles), ...Object.keys(c.also)])) {
    if (parts.has(role)) continue;
    const kinds = Map.groupBy(
      withAlso(c, [role]).flatMap((one) => givenBy(c, one)),
      ([kind]) => kind,
    );
    roles[role] = named(
      [...kinds].map(([kind, all]) => [kind, all.map(([, grant]) => grant)] as const),
    );
  }
  return { ...c, roles };
};
