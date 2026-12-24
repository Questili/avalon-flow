// keyRole.ts: what an owner's coding agent key opens, which is all but what is kept to owners.
import * as Equal from "effect/Equal";

import { asksWho, named, type C, type CGrant, type Node, type T } from "./lang.ts";
import { topKind } from "./sight.ts";
import type { Who } from "./types.ts";

/** Held by an owner's key alone. No Space writes it and nobody is offered it. */
const KEY_ROLE = "key:owner";
/** An owner as their key reads for them. */
export const throughKey = (id: string): Who => ({ id, owner: false, roles: [KEY_ROLE] });

const YES_NO = ["yes", "no"];
const isYesNo = (ty: T): boolean =>
  ty.t === "bool" || (ty.t === "choice" && ty.of.every((one) => YES_NO.includes(one)));
const BOOL: T = { t: "bool" };
type Test = Node | boolean;
const both = (op: "and" | "or", a: Test, b: Test): Test => {
  const settles = op === "or";
  if (a === settles || b === settles) return settles;
  if (typeof a === "boolean") return b;
  if (typeof b === "boolean") return a;
  return Equal.equals(a, b) ? a : { op, a, b, ty: BOOL };
};

/**
 * What of a role's `see` holds for whoever has the role: a yes or no kept on a record, such as
 * "Owners only", or on what it is under. Who is asking, and how far a record has come, open it to some
 * of the team and not to others, so they count as met (`met`, or its opposite under a `not`).
 */
const marksIn = (c: C, node: Node, met = true): Test => {
  switch (node.op) {
    case "and":
    case "or":
      return both(node.op, marksIn(c, node.a, met), marksIn(c, node.b, met));
    case "not": {
      const inner = marksIn(c, node.a, !met);
      return typeof inner === "boolean" ? !inner : { ...node, a: inner };
    }
    case "value":
      return marksIn(c, c.kinds[node.kind]!.values[node.name]!.node, met);
    case "cmp":
    case "in":
      return isYesNo(node.a.ty) && !asksWho(c, node) ? node : met;
    case "field":
    case "via":
    case "if":
      return asksWho(c, node) ? met : node;
    default:
      return met;
  }
};

/**
 * The company with the role an owner's key reads by: every kind, less the records that no role could
 * open for anybody. A kind no role opens at all has nothing marked, and is an owner's as it stands.
 */
export const withKeyRole = (c: C): C => {
  const grants: Record<string, ReadonlyArray<CGrant>> = named();
  for (const kind of Object.values(c.kinds)) {
    if (topKind(c, kind.name) !== kind.name) continue;
    const given = Object.values(c.roles).flatMap((role) => role[kind.name] ?? []);
    const opens = given
      .map((grant) => (grant.see === undefined ? true : marksIn(c, grant.see)))
      .reduce<Test>((all, one) => both("or", all, one), given.length === 0);
    if (opens === false) continue;
    grants[kind.name] = [
      {
        at: `roles.${KEY_ROLE}.${kind.name}`,
        see: opens === true ? undefined : opens,
        full: new Set(),
        fixed: new Set(),
        do: new Set(["add", "edit", "reverse", ...Object.keys(kind.d.moves ?? {})]),
      },
    ];
  }
  // Left out of every list of roles, so no screen, check or count takes it for one of theirs.
  const roles: C["roles"] = Object.defineProperty(named(Object.entries(c.roles)), KEY_ROLE, {
    value: grants,
  });
  return { ...c, roles };
};
