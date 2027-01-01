// What a connected service keeps of a company's records, and what that closes to everyone else.
// Beside decide(), pure and in memory, and like it knows no business.
import * as Equal from "effect/Equal";

import type { C } from "../lang.ts";
import type { Rec } from "../reader.ts";
import { partLabel } from "../service/words.ts";
import { canHave } from "../sight.ts";
import type { Cmd, Refusal, Who } from "../types.ts";

/** One kind a service keeps: what the service is called here, and the fields it fills. */
export type Fed = { readonly label: string; readonly fields: ReadonlySet<string> };
export type Feds = ReadonlyMap<string, Fed>;

const marked = new WeakMap<C, { readonly feds: Feds; readonly plain: C }>();

/** The same definition, knowing which of its kinds a service keeps. */
export const withFed = (c: C, feds: Feds): C => {
  if (feds.size === 0) return c;
  const own = { ...c };
  marked.set(own, { feds, plain: c });
  return own;
};
/** As it is for the service itself, whose own fields these are. */
export const unfed = (c: C): C => marked.get(c)?.plain ?? c;
export const fedIn = (c: C, kind: string): Fed | undefined => marked.get(c)?.feds.get(kind);

const comes = ({ label }: Fed, does: string) => `These come from ${label}. ${does} there.`;
const filled = (c: C, who: Who, kind: string, name: string, { label }: Fed) => {
  const called =
    name !== "currency" && canHave(c, who, kind, name)
      ? `“${partLabel(c.kinds[kind]!, name)}”`
      : "This";
  return `${called} comes from ${label}. Change it there.`;
};
const RULE = "service";

/** Why records leave or come back only as their service says. */
export const keptThere = (c: C, kind: string): string | undefined => {
  const fed = fedIn(c, kind);
  return fed && comes(fed, "Remove or bring them back");
};

/** The first thing in what would be written that only a service may say. */
export const fedRefusal = (
  c: C,
  who: Who,
  was: (id: string) => Rec | undefined,
  wrote: ReadonlyArray<Rec>,
  commands: ReadonlyArray<Cmd>,
): Refusal | undefined => {
  for (const now of wrote) {
    const fed = fedIn(c, now.kind);
    if (fed === undefined) continue;
    const had = was(now.id);
    const asked = commands.findIndex((cmd) =>
      cmd.do === "add" ? had === undefined && cmd.kind === now.kind : cmd.id === now.id,
    );
    const step = Math.max(0, asked);
    if (had === undefined) return { no: comes(fed, "Add one"), rule: RULE, step };
    if (had.undone !== now.undone) return { no: comes(fed, "Remove it"), rule: RULE, step };
    for (const field of fed.fields) {
      const same =
        field === "currency"
          ? had.cur === now.cur
          : Equal.equals(had.f[field] ?? null, now.f[field] ?? null);
      if (!same) return { no: filled(c, who, now.kind, field, fed), rule: RULE, step, field };
    }
  }
  return undefined;
};

/** The same of commands not decided yet, where that is told from what they say alone. */
export const unitRefusal = (c: C, who: Who, unit: ReadonlyArray<Cmd>): Refusal | undefined => {
  for (const [step, cmd] of unit.entries()) {
    const kind = cmd.do === "add" ? cmd.kind : cmd.id.slice(0, cmd.id.indexOf(":"));
    const fed = fedIn(c, kind);
    if (fed === undefined) continue;
    if (cmd.do === "add") return { no: comes(fed, "Add one"), rule: RULE, step };
    if (cmd.do === "reverse") return { no: comes(fed, "Remove it"), rule: RULE, step };
    const field = Object.keys(cmd.with ?? {}).find((name) => fed.fields.has(name));
    if (field !== undefined)
      return { no: filled(c, who, kind, field, fed), rule: RULE, step, field };
  }
  return undefined;
};
