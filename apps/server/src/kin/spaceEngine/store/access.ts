import { allReads, canHave, grantOf, listOpen, mayRead } from "../engine.ts";
import type { C, CList, Node } from "../lang.ts";
import type { Who } from "../types.ts";

/**
 * A way someone may be given an answer: the roles that show it, and `as` the roles whose records
 * it may be worked out from. Both are absent for an owner; `as` alone is absent when the owner
 * named the answer for the role, so it reads everything.
 */
export type Way = {
  readonly roles?: ReadonlyArray<string>;
  readonly as?: ReadonlyArray<string>;
};
const OWNER: ReadonlyArray<Way> = [{}];

/** The asker's roles that open any record of this kind. */
export const rolesOn = (c: C, who: Who, kind: string): ReadonlyArray<string> =>
  who.roles.filter((role) => c.roles[role] !== undefined && grantOf(c, role, kind) !== undefined);

/** Roles that read alike share one way, so the answer is written once for them. */
const grouped = (
  ways: ReadonlyArray<{ readonly role: string; readonly named: boolean }>,
): ReadonlyArray<Way> => {
  const out: Array<Way> = [];
  const open: Array<string> = [];
  for (const { role, named } of ways) {
    if (!named) out.push({ roles: [role], as: [role] });
    else {
      if (open.length === 0) out.push({ roles: open });
      open.push(role);
    }
  }
  return out;
};

export const waysTo = (c: C, who: Who, kind: string, name: string): ReadonlyArray<Way> => {
  if (who.owner) return OWNER;
  const k = c.kinds[kind];
  if (k === undefined) return [];
  if (name !== "stage" && !k.fields[name] && !k.values[name]) return [];
  return grouped(
    rolesOn(c, who, kind)
      .filter((role) => canHave(c, role, kind, name))
      .map((role) => ({
        role,
        named: !k.values[name] || (!!grantOf(c, role, kind)?.show && !k.part),
      })),
  );
};

export const waysToList = (c: C, who: Who, list: CList): ReadonlyArray<Way> => {
  if (who.owner) return OWNER;
  return grouped(
    rolesOn(c, who, list.kind)
      .filter((role) => listOpen(c, role, list))
      .map((role) => ({
        role,
        named: !list.where || !mayRead(c, role, allReads(c, list.where, list.kind)),
      })),
  );
};

/** The first role that may read everything a figure is made of. */
export const wayToFigure = (c: C, who: Who, node: Node): Way | undefined => {
  if (who.owner) return {};
  const role = who.roles.find(
    (one) => c.roles[one] !== undefined && mayRead(c, one, allReads(c, node, "")),
  );
  return role === undefined ? undefined : { roles: [role], as: [role] };
};
