import { named, type C } from "./lang.ts";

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
  return { ...c, roles };
};
