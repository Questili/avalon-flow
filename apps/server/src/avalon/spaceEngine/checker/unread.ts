// unread.ts: fields a change adds that people would then look for and not find: on no page of the
// record, or kept from a role that reads the rest of it without anybody having said so.
import { listed, manyOf } from "../build/words.ts";
import { alsoIn, grantsIn, type C, type Def, type Grant } from "../lang.ts";
import { offeredIn } from "../roles.ts";
import { partLabel } from "../service/words.ts";
import type { Hard } from "./walk.ts";

type Given = Grant & { readonly at: string; readonly names: ReadonlyArray<string> };

/** Fields people fill in that weren't there before. What the app fills in is told in other ways. */
const addedTo = (c: C, def: Def, old: Def | undefined, kind: string): ReadonlyArray<string> => {
  const held = c.kinds[kind]!;
  return Object.entries(def.kinds[kind]!.fields ?? {}).flatMap(([name, field]) =>
    old?.kinds?.[kind]?.fields?.[name] !== undefined ||
    field.auto ||
    field.who_set !== undefined ||
    held.part?.field === name ||
    held.title.includes(name)
      ? []
      : [name],
  );
};

/** A record's own page shows only what its blocks name, once one of them names anything. */
function unfound(c: C, def: Def, kind: string, added: ReadonlyArray<string>): ReadonlyArray<Hard> {
  const blocks = Object.entries(def.screens ?? {}).flatMap(([screen, held]) =>
    Object.entries(held ?? {}).map(([name, block]) => ({
      at: `screens.${screen}.${name}`,
      isOwn: held?.of === kind,
      ...(block as { list?: string; show?: string[]; record?: string[] } | null),
    })),
  );
  const own = blocks.filter((one) => one.isOwn && one.record !== undefined);
  const [first] = own;
  if (first === undefined) return [];
  const shown = new Set([
    ...own.flatMap((one) => one.record ?? []),
    ...blocks.flatMap((one) => (one.list === kind ? (one.show ?? []) : [])),
  ]);
  const lost = added.filter((name) => !shown.has(name));
  if (lost.length === 0) return [];
  const words = listed(lost.map((name) => `"${partLabel(c.kinds[kind]!, name)}"`));
  return [
    {
      at: `${first.at}.record`,
      say: `Nobody who opens one of the ${manyOf(def, kind)} finds ${words}: that page shows only what this lists. Add ${lost.join(", ")} here.`,
    },
  ];
}

function unshown(c: C, def: Def, kind: string, added: ReadonlyArray<string>): ReadonlyArray<Hard> {
  const { part, title } = c.kinds[kind]!;
  // Whoever opens what a part belongs to is shown all of the part.
  if (part !== undefined) return [];
  const kept = offeredIn(def).flatMap((role) => {
    const grants = [role, ...alsoIn(def, role)].flatMap((one) =>
      grantsIn(def, one).flatMap(([on, given]): ReadonlyArray<Given> =>
        on !== kind
          ? []
          : [given].flat().map((grant, at) => ({
              ...grant,
              at: `roles.${one}.${kind}${Array.isArray(given) ? `.${at + 1}` : ""}`,
              names: Array.isArray(grant.show) ? grant.show : [],
            })),
      ),
    );
    if (grants.length === 0 || grants.some((one) => !Array.isArray(one.show))) return [];
    const said = new Set(grants.flatMap((one) => [...one.names, ...(one.hides ?? [])]));
    // Someone shown only what it is called reads nothing else that this could be missing from.
    if (!grants.some((one) => one.names.some((name) => !title.includes(name)))) return [];
    const widest = grants.reduce((a, b) => (b.names.length > a.names.length ? b : a));
    return added.flatMap((name) => (said.has(name) ? [] : [{ role, name, at: widest.at }]));
  });
  return [...Map.groupBy(kept, (one) => one.at)].map(([at, some]) => {
    const names = [...new Set(some.map((one) => one.name))];
    const words = listed(names.map((name) => `"${partLabel(c.kinds[kind]!, name)}"`));
    const roles = [...new Set(some.map((one) => one.role))];
    return {
      at,
      say: `${listed(roles)} can read ${manyOf(def, kind)} but not ${words}. Add ${names.join(", ")} to show here, or to hides if they aren't meant to see it: hides: [${names.join(", ")}].`,
    };
  });
}

/** What a change adds that somebody who reads the record wouldn't find. `old` is what it was made from. */
export const unread = (c: C, def: Def, old: Def | undefined): ReadonlyArray<Hard> =>
  Object.keys(def.kinds ?? {}).flatMap((kind) => {
    const added = addedTo(c, def, old, kind);
    return added.length === 0
      ? []
      : [...unfound(c, def, kind, added), ...unshown(c, def, kind, added)];
  });
