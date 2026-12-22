import { allReads, canHave, grantOf, listOpen, mayRead } from "../engine.ts";
import type { C, CList } from "../lang.ts";
import type { RawRow, Who } from "../types.ts";

/** What one person's roles let them read and do, before any one record is looked at. */
export const rightsOf = (c: C, who: Who) => {
  const roles = who.owner ? ["owner"] : who.roles.filter((role) => c.roles[role] !== undefined);
  const doing = (role: string, kind: string) => {
    if (role === "owner") return () => true;
    const grant = grantOf(c, role, kind);
    // A part follows its parent: whoever adds or edits the parent changes its parts.
    if (c.kinds[kind]!.part)
      return () => grant !== undefined && (grant.do.has("add") || grant.do.has("edit"));
    return (act: string) => grant?.do.has(act) ?? false;
  };
  const holds = (role: string, kind: string) =>
    role === "owner" || grantOf(c, role, kind) !== undefined;
  /**
   * The roles that count for one record. A store that doesn't say which roles show it gets only
   * what every one of the person's roles for the kind allows.
   */
  const forRow = (row: RawRow, act: string) => {
    if (who.owner) return roles;
    const kinds = roles.filter((role) => holds(role, row.kind));
    if (row.through) return kinds.filter((role) => row.through!.includes(role) && doing(role, row.kind)(act));
    return kinds.every((role) => doing(role, row.kind)(act)) ? kinds : [];
  };
  return {
    opens: (kind: string) => roles.some((role) => holds(role, kind)),
    reads: (kind: string, name: string) =>
      roles.some((role) => holds(role, kind) && canHave(c, role, kind, name)),
    may: (kind: string, act: string) => roles.some((role) => doing(role, kind)(act)),
    /** Fields this person could fill while doing this. */
    fills: (kind: string, act: string, name: string) =>
      roles.some((role) => doing(role, kind)(act) && canHave(c, role, kind, name)),
    mayWith: (row: RawRow, act: string) => forRow(row, act).length > 0,
    list: (list: CList) => roles.some((role) => listOpen(c, role, list)),
    figure: (name: string) => {
      const figure = c.figures[name];
      if (figure === undefined) return false;
      const reads = allReads(c, figure.node, "");
      return roles.some((role) => mayRead(c, role, reads));
    },
  };
};
export type Rights = ReturnType<typeof rightsOf>;
