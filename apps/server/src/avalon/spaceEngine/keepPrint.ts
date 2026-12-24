// keepPrint(): puts the PDF the app made of a record into the field that asks for it. Beside
// decide(), pure and in memory: a locked record is printed too, so this isn't an edit.
import { affected, put } from "./engine.ts";
import type { C } from "./lang.ts";
import { cx, find, momentOf, type Rec, type State } from "./reader.ts";
import { eyes, maySet } from "./sight.ts";
import type { PrintToKeep, Who } from "./types.ts";

/** Nothing when this person may not fill the field, or a rule wouldn't hold with it. */
export function keepPrint(
  c: C,
  state: State,
  who: Who,
  { id, field, file }: Omit<PrintToKeep, "via">,
): { readonly state: State; readonly wrote: ReadonlyArray<Rec> } | undefined {
  const kind = c.kinds[id.slice(0, id.lastIndexOf(":"))];
  const was = find(state, id);
  if (!kind || !was || was.undone || kind.fields[field]?.d.print === undefined) return undefined;
  const e = eyes(c, state, who);
  if (e.see && !e.see(was)) return undefined;
  const may =
    who.owner ||
    e.through(was).some((grant) => grant.do.has("edit") && maySet(c, grant, was.kind, field));
  if (!may) return undefined;
  if (was.f[field] === file) return { state, wrote: [] };
  const now: Rec = {
    ...was,
    rev: was.rev + 1,
    changed: momentOf(state),
    f: { ...was.f, [field]: file },
  };
  const after = put(state, now, false);
  const x = cx(c, after, who.id);
  const broken = affected(c, state, after, was, now).some(({ check, rec }) => check.bad(x, rec));
  return broken ? undefined : { state: after, wrote: [now] };
}
