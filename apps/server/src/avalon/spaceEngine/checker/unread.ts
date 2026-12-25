// unread.ts: fields a change adds that people would then look for and not find: on no page of the
// record, or kept from a role that reads the rest of it without anybody having said so. Only one
// that nothing else goes by either is wrong for certain, as whatever is written there is gone.
import { listed, manyOf } from "../build/words.ts";
import { alsoIn, grantsIn, type Block, type C, type Def, type Grant, type Node } from "../lang.ts";
import { offeredIn } from "../roles.ts";
import { partLabel } from "../service/words.ts";
import { allReads } from "../sight.ts";
import type { Hard } from "./walk.ts";

export type Unread = Hard & { readonly blocks: boolean };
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

const isObject = (part: unknown): part is object => typeof part === "object" && part !== null;
/** Every formula in something compiled. */
const formulasIn = (part: unknown): ReadonlyArray<Node> =>
  !isObject(part)
    ? []
    : "op" in part
      ? [part as Node]
      : Object.entries(part).flatMap(([key, one]) => (key === "d" ? [] : formulasIn(one)));
/** Every name in something as it is written. */
const namesIn = (part: unknown): ReadonlyArray<string> =>
  typeof part === "string"
    ? (part.match(/[a-z_]\w*/g) ?? [])
    : !isObject(part)
      ? []
      : Object.entries(part).flatMap(([key, one]) => (key === "words" ? [] : namesIn(one)));

/** What the app itself goes by, as `kind.field`: in a formula, or by name on a page or in what a kind says of itself. */
const goneBy = (c: C, defs: ReadonlyArray<Def>): ReadonlySet<string> => {
  const read = (node: Node, kind: string) =>
    allReads(c, node, kind).map((one) => `${one.kind}.${one.name}`);
  const named = (kind: string, part: unknown) => namesIn(part).map((name) => `${kind}.${name}`);
  return new Set([
    ...Object.values(c.figures).flatMap(({ node }) => read(node, "")),
    ...Object.values(c.roles).flatMap((role) =>
      Object.entries(role).flatMap(([kind, grants]) =>
        grants.flatMap(({ see }) => (see === undefined ? [] : read(see, kind))),
      ),
    ),
    ...c.lists.flatMap(({ kind, where }) => (where === undefined ? [] : read(where, kind))),
    ...c.automations.flatMap(({ when, does }) =>
      "kind" in when
        ? named(when.kind, ["field" in when ? when.field : [], "tell" in does ? does.tell : []])
        : [],
    ),
    ...defs.flatMap((def) =>
      Object.values(def.screens ?? {}).flatMap((screen) =>
        Object.values((screen ?? {}) as Record<string, Block | string | null>).flatMap((block) =>
          isObject(block) && block.list !== undefined
            ? named(block.list, [block.by, block.on, block.sort, block.total])
            : [],
        ),
      ),
    ),
    ...Object.values(c.kinds).flatMap((held) => {
      const { d, name } = held;
      const prints = isObject(d.prints) && !Array.isArray(d.prints) ? Object.values(d.prints) : [];
      return [
        ...formulasIn(held).flatMap((node) => read(node, name)),
        ...held.closings.map((one) => `${name}.${one.field}`),
        ...named(name, [
          [
            held.unique?.fields,
            held.same?.fields,
            held.apart?.by,
            held.repeat?.on,
            held.repeat?.every,
          ],
          [held.follows, d.tick, d.takes, prints.map((print) => ({ ...print, lists: null }))],
          Object.values(held.fields).map((field) => [
            [field.until, field.d.who_set, field.d.currency, field.d.at],
            field.applies?.map((one) => one.field),
          ]),
        ]),
        ...prints.flatMap((print) =>
          Object.values(print?.lists ?? {}).flatMap((one) => [
            ...named(one.list, [one.show, one.sort]),
            ...named(name, one.none),
          ]),
        ),
      ];
    }),
  ]);
};

/** A record's own page shows only what its blocks name, once one of them names anything. */
function unfound(
  c: C,
  def: Def,
  kind: string,
  added: ReadonlyArray<string>,
  read: ReadonlySet<string>,
): ReadonlyArray<Unread> {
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
  const unseen = Map.groupBy(
    added.filter((name) => !shown.has(name)),
    (name) => !read.has(`${kind}.${name}`),
  );
  return [...unseen].map(([blocks, lost]) => {
    const words = listed(lost.map((name) => `"${partLabel(c.kinds[kind]!, name)}"`));
    return {
      at: `${first.at}.record`,
      say: `Nobody who opens one of the ${manyOf(def, kind)} finds ${words}: that page shows only what this lists. Add ${lost.join(", ")} here.`,
      blocks,
    };
  });
}

function unshown(
  c: C,
  def: Def,
  kind: string,
  added: ReadonlyArray<string>,
): ReadonlyArray<Unread> {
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
      blocks: false,
    };
  });
}

/** What a change adds that somebody who reads the record wouldn't find. `old` is what it was made from. */
export const unread = (
  c: C,
  def: Def,
  old: Def | undefined,
  /** Every Space there is, as any of them may go by a field of this one. */
  defs: ReadonlyArray<Def>,
): ReadonlyArray<Unread> => {
  const read = goneBy(c, defs);
  return Object.keys(def.kinds ?? {}).flatMap((kind) => {
    const added = addedTo(c, def, old, kind);
    if (added.length === 0) return [];
    const kept = old?.kinds?.[kind] === undefined ? [] : unshown(c, def, kind, added);
    return [...unfound(c, def, kind, added, read), ...kept];
  });
};
