import { canHave, grantsOf, listOpen, maySet, mayRead } from "../engine.ts";
import type { C, CGrant, CList, Node } from "../lang.ts";
import { isKeptIn } from "../promises/builtIn.ts";
import { isWholeValue, knows, leavesOut } from "../sight.ts";
import { fedIn } from "../sync/fed.ts";
import type { RawRow, Who } from "../types.ts";

/** The person fields a role's `see` holds to whoever is asking: "funded_by = me and hidden = 'no'". */
const heldToMe = (node: Node | undefined): ReadonlyArray<string> => {
  if (node?.op === "and") return [...heldToMe(node.a), ...heldToMe(node.b)];
  if (node?.op !== "cmp" || node.o !== "=") return [];
  const [field, me] = node.a.op === "me" ? [node.b, node.a] : [node.a, node.b];
  return field.op === "field" && me.op === "me" ? [field.name] : [];
};

/** What one person's roles let them read and do, before any one record is looked at. */
export const rightsOf = (c: C, who: Who) => {
  const isPart = (kind: string) => c.kinds[kind]!.part !== undefined;
  // A part follows what it belongs to: whoever edits that adds and changes its parts.
  const gives = (grant: CGrant, kind: string, act: string) =>
    grant.do.has(
      isPart(kind) ? "edit" : act === "reverse" && !c.kinds[kind]!.d.posted ? "add" : act,
    );
  /** Not for a kind nobody meets yet, nor a step that only files something under one. */
  const stands = (kind: string, act: string) => {
    if (!Object.hasOwn(c.kinds, kind)) return false;
    // What a service keeps is added and removed there.
    if ((act === "add" || act === "reverse") && fedIn(c, kind) !== undefined) return false;
    const moves = c.kinds[kind]!.d.moves;
    return moves?.[act] === undefined || Object.hasOwn(moves, act);
  };
  /**
   * What counts for one record. A store that doesn't say which grants open it gets only what every
   * one of the person's grants for the kind allows.
   */
  const mayWith = (row: RawRow, act: string) => {
    if (!stands(row.kind, act)) return false;
    if (who.owner) return true;
    const { d, part } = c.kinds[row.kind]!;
    if (act === "reverse" && !d.posted && !part && row.asAdded !== true) return false;
    const held = grantsOf(c, who, row.kind);
    if (row.through === undefined)
      return held.length > 0 && held.every((grant) => gives(grant, row.kind, act));
    return held.some((grant) => row.through!.includes(grant.at) && gives(grant, row.kind, act));
  };
  return {
    opens: (kind: string) => knows(c, who, kind),
    reads: (kind: string, name: string) => canHave(c, who, kind, name),
    may: (kind: string, act: string) =>
      stands(kind, act) &&
      (who.owner || grantsOf(c, who, kind).some((grant) => gives(grant, kind, act))),
    /** Fields this person could fill while doing this, on any record or on this one. */
    fills: (kind: string, act: string, name: string, row?: RawRow) =>
      !isKeptIn(kind, name) &&
      fedIn(c, kind)?.fields.has(name) !== true &&
      !c.kinds[kind]!.fields[name]?.d.auto &&
      (who.owner ||
        grantsOf(c, who, kind).some(
          (grant) =>
            gives(grant, kind, act) &&
            maySet(c, grant, kind, name) &&
            (row?.through === undefined || row.through.includes(grant.at)),
        )),
    mayWith,
    /** The fields that have to name them on one they add, or they couldn't open it afterwards. */
    ownOn: (kind: string): ReadonlySet<string> => {
      // A part inherits its parent's grants, not its field names.
      if (who.owner || isPart(kind)) return new Set();
      const [first, ...rest] = grantsOf(c, who, kind)
        .filter((grant) => gives(grant, kind, "add"))
        .map((grant) => heldToMe(grant.see));
      return new Set(first?.filter((name) => rest.every((names) => names.includes(name))));
    },
    list: (list: CList) => listOpen(c, who, list),
    figure: (name: string) => {
      const figure = c.figures[name];
      return (
        Object.hasOwn(c.figures, name) && figure !== undefined && mayRead(c, who, figure.node, "")
      );
    },
    /** Whether a value they are shown is the one everything is judged by, and not their part of it. */
    whole: (kind: string, name: string) => isWholeValue(c, who, kind, name),
    leavesOut: (name: string) => leavesOut(c, who, c.figures[name]!.node),
  };
};
export type Rights = ReturnType<typeof rightsOf>;
