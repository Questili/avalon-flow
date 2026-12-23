import { canHave, grantsOf, listOpen, maySet, mayRead, topKind } from "../engine.ts";
import type { C, CGrant, CList } from "../lang.ts";
import { leavesOut } from "../sight.ts";
import type { RawRow, Who } from "../types.ts";

/** What one person's roles let them read and do, before any one record is looked at. */
export const rightsOf = (c: C, who: Who) => {
  const isPart = (kind: string) => c.kinds[kind]!.part !== undefined;
  // A part follows what it belongs to: whoever edits that adds and changes its parts.
  const gives = (grant: CGrant, kind: string, act: string) =>
    grant.do.has(
      isPart(kind) ? "edit" : act === "reverse" && !c.kinds[kind]!.d.posted ? "add" : act,
    );
  /**
   * What counts for one record. A store that doesn't say which roles show it gets only what every
   * one of the person's roles for the kind allows.
   */
  const mayWith = (row: RawRow, act: string) => {
    if (who.owner) return true;
    const { d, part } = c.kinds[row.kind]!;
    if (act === "reverse" && !d.posted && !part && row.asAdded !== true) return false;
    const top = topKind(c, row.kind);
    const held = who.roles.flatMap((role) => {
      const grant = c.roles[role]?.[top];
      return grant === undefined ? [] : [{ role, grant }];
    });
    if (row.through === undefined)
      return held.length > 0 && held.every(({ grant }) => gives(grant, row.kind, act));
    return held.some(
      ({ role, grant }) => row.through!.includes(role) && gives(grant, row.kind, act),
    );
  };
  return {
    opens: (kind: string) => who.owner || grantsOf(c, who, kind).length > 0,
    reads: (kind: string, name: string) => canHave(c, who, kind, name),
    may: (kind: string, act: string) =>
      who.owner || grantsOf(c, who, kind).some((grant) => gives(grant, kind, act)),
    /** Fields this person could fill while doing this. */
    fills: (kind: string, act: string, name: string) =>
      !c.kinds[kind]!.fields[name]?.d.auto &&
      (who.owner ||
        grantsOf(c, who, kind).some(
          (grant) => gives(grant, kind, act) && maySet(c, grant, kind, name),
        )),
    mayWith,
    list: (list: CList) => listOpen(c, who, list),
    figure: (name: string) => {
      const figure = c.figures[name];
      return figure !== undefined && mayRead(c, who, figure.node, "");
    },
    leavesOut: (name: string) => leavesOut(c, who, c.figures[name]!.node),
  };
};
export type Rights = ReturnType<typeof rightsOf>;
