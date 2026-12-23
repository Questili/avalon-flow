// roleGaps.ts: what a role is given and can never have: a step that always refuses it, or a list it is never shown.
import type { C, CKind, Makes, Node } from "../lang.ts";
import { withAlso } from "../roles.ts";
import {
  canHave,
  directReads,
  grantsOf,
  isLink,
  mayRead,
  maySet,
  shows,
  topKind,
  wayOf,
} from "../sight.ts";

type Asker = { readonly owner: false; readonly roles: ReadonlyArray<string> };
export type Gaps = {
  readonly problems: ReadonlyArray<{ readonly at: string; readonly why: string }>;
  readonly notices: ReadonlyArray<string>;
};

/** What a formula names that none of these roles shows, as `kind.name`. */
const unshownIn = (c: C, who: Asker, node: Node, kind: string): string[] => [
  ...new Set(
    directReads(c, node, kind).flatMap((r) => {
      if (r.name === "today") return [];
      const grants = grantsOf(c, who, r.kind);
      const gives = grants.some((g) =>
        c.kinds[r.kind]!.values[r.name]
          ? wayOf(c, who, g, r.kind, r.name) !== undefined
          : isLink(r) || shows(c, g, r.kind, r.name),
      );
      return gives ? [] : [`${r.kind}.${r.name}`];
    }),
  ),
];

/** Whether one of these roles may do this to a kind. Whoever edits a record takes the steps of its parts. */
const mayDo = (c: C, who: Asker, k: CKind, act: string) =>
  grantsOf(c, who, k.name).some((g) => g.do.has(k.part ? "edit" : act));

export function roleGaps(c: C): Gaps {
  const problems: Array<{ at: string; why: string }> = [];
  const notices: string[] = [];
  const parts = new Set(Object.values(c.also).flat());
  const offered = [...new Set([...Object.keys(c.roles), ...Object.keys(c.also)])].filter(
    (role) => !parts.has(role) && !role.includes("/"),
  );
  for (const role of offered) {
    const who: Asker = { owner: false, roles: withAlso(c, [role]) };
    const giver = (kind: string) => grantsOf(c, who, kind)[0]!.at;
    for (const k of Object.values(c.kinds))
      for (const [move, mk] of Object.entries(k.makes)) {
        if (!mayDo(c, who, k, move)) continue;
        const why = neverMakes(c, who, k, mk);
        if (why === undefined) continue;
        const top = topKind(c, k.name);
        const without = k.part
          ? `Whoever may edit ${top} takes the steps of its ${k.name}, so give them that, or make ${k.name} a kind of its own with \`follows\` instead of \`part\`.`
          : `Give them that, or take ${move} out of \`do\`.`;
        const says = `${role} is given ${k.name}.${move} and it always refuses them: ${why}. ${without}`;
        // Someone may hold a role of that other Space beside this one, which gives them the rest.
        if (c.kinds[mk.kind]!.space === k.space)
          problems.push({ at: `${giver(k.name)}.do.${move}`, why: says });
        else notices.push(`Unless they hold a role there too, ${says}`);
      }
    for (const [kind, lists] of Map.groupBy(c.lists, (l) => l.kind)) {
      const { space } = c.kinds[kind]!;
      if (grantsOf(c, who, kind).length === 0) continue;
      const own = lists.filter((l) => !l.id.includes("__") || l.id.startsWith(`${space}__`));
      const lost = own.filter((l) => l.where && !mayRead(c, who, l.where, kind));
      const place = (id: string) => `screens.${id.replace(/^\w+?__/, "")}`;
      for (const l of own)
        if (!lost.includes(l) && l.sort && !canHave(c, who, kind, l.sort))
          notices.push(
            `${role} sees ${place(l.id)} without its order, since they aren't shown ${kind}.${l.sort}. Add it to ${giver(kind)}.show`,
          );
      if (lost.length === 0) continue;
      const names = [...new Set(lost.flatMap((l) => unshownIn(c, who, l.where!, kind)))];
      const goesBy = names.length
        ? `goes by ${names.join(", ")}, which they aren't shown. Add ${names.map((name) => name.split(".")[1]).join(", ")} to \`show\` in roles.${role}.${[...new Set(names.map((name) => name.split(".")[0]))].join(` and roles.${role}.`)}`
        : "goes by things no one role shows them together";
      const which = lost.map((l) => place(l.id)).join(", ");
      const isShut = names.some((name) => c.kinds[name.split(".")[0]!]!.space !== space);
      if (lost.length === own.length && !isShut)
        problems.push({
          at: `${giver(kind)}.show`,
          why: `${role} opens ${kind} and is never shown a list of them: \`where\` in ${which} ${goesBy}, or give them a list without it.`,
        });
      else
        notices.push(
          `${role} isn't shown ${which}: its \`where\` ${goesBy}, if they should see it`,
        );
    }
  }
  return { problems, notices };
}

/** Why a step of theirs can never add what it adds. */
function neverMakes(c: C, who: Asker, k: CKind, mk: Makes): string | undefined {
  const into = c.kinds[mk.kind]!;
  const adding = grantsOf(c, who, mk.kind).filter((g) => g.do.has(into.part ? "edit" : "add"));
  if (adding.length === 0)
    return into.part
      ? `it adds ${mk.kind}, which takes \`edit\` on ${topKind(c, mk.kind)}`
      : `it makes ${mk.kind}, which they may not add (\`add\` in \`do\` for ${mk.kind})`;
  if (mk.each) {
    const { kind, where } = mk.each;
    if (grantsOf(c, who, kind).length === 0)
      return `it makes one for each of the ${kind}, and they open none (\`see\` for ${kind})`;
    const hidden = where ? unshownIn(c, who, where, kind) : [];
    if (where && !mayRead(c, who, where, kind))
      return `which ${kind} get one goes by ${hidden.join(", ") || "things they aren't shown together"}, which they aren't shown`;
  }
  if (into.part) return undefined;
  const kept = [
    ...mk.with.map(({ name }) => name),
    ...(mk.link ? [mk.link] : []),
    ...(mk.each ? [mk.each.field] : []),
  ].filter((f) => !into.fields[f]!.d.auto && !adding.some((g) => maySet(c, g, mk.kind, f)));
  return kept.length
    ? `it fills in ${mk.kind}.${kept.join(", ")}, which they may not set (show it to them, or make it \`auto: true\`)`
    : undefined;
}
