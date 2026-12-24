// walk.ts: what somebody who holds a role would find they can't do in their own job. Nothing here is
// wrong for certain, so whoever builds the Space reads it and nobody else does.
import * as Equal from "effect/Equal";

import { either, listed, manyOf } from "../build/words.ts";
import {
  alsoIn,
  asksWho,
  inside,
  walk,
  type C,
  type CGrant,
  type Def,
  type Node,
} from "../lang.ts";
import { heldIn, knownBy, offeredIn, withHeldRoles } from "../roles.ts";
import { atStage, finishes, nameOf, stageOnly } from "../service/shapes.ts";
import { figureLabel, labelOf, stageLabel } from "../service/words.ts";
import { grantsBy } from "../sight.ts";
import { isOwners, type Taken } from "./stories.ts";

/** A place in a definition, and what is hard for people there. */
export type Hard = { readonly at: string; readonly say: string };
type Role = { readonly role: string; readonly on: (kind: string) => ReadonlyArray<CGrant> };

const quoted = (words: string) => `"${words}"`;
const does = (grants: ReadonlyArray<CGrant>, act: string) => grants.some((one) => one.do.has(act));
const parts = (node: Node | undefined): ReadonlyArray<Node> =>
  node === undefined ? [] : node.op === "and" ? inside(node).flatMap(parts) : [node];

/** Steps no role may take, on records their holders open, that no example gives an owner. */
function onlyOwners(
  c: C,
  def: Def,
  roles: ReadonlyArray<Role>,
  kind: string,
  taken: ReadonlyArray<Taken>,
): ReadonlyArray<Hard> {
  const moves = Object.entries(c.kinds[kind]!.d.moves ?? {});
  const open = roles.filter(({ on }) => on(kind).length > 0);
  const left = moves.filter(
    ([move]) => !isOwners(taken, kind, move) && !open.some(({ on }) => does(on(kind), move)),
  );
  if (open.length === 0 || left.length === 0) return [];
  const steps = left.map(([move, one]) => quoted(labelOf(move, one as object)));
  const names = left.map(([move]) => move).join(", ");
  return [
    {
      at: `kinds.${kind}.moves`,
      say: `Only an owner can take these steps on ${manyOf(def, kind)}: ${listed(steps)}. If that is part of the job of ${either(open.map((one) => one.role))}, add it to their do (${names}). If an owner does it, have an example say so: people: {<name>: owner}.`,
    },
  ];
}

/** Whoever may add one but never correct it. What is posted is reversed instead. */
const uncorrected = (
  c: C,
  def: Def,
  roles: ReadonlyArray<Role>,
  kind: string,
): ReadonlyArray<Hard> =>
  c.kinds[kind]!.d.posted
    ? []
    : roles.flatMap(({ role, on }) =>
        does(on(kind), "add") && !does(on(kind), "edit")
          ? [
              {
                at: `roles.${role}.${kind}`,
                say: `${role} can add ${manyOf(def, kind)} and never correct one: after a slip they remove it and start again. Add edit to do, on the ones that may still change.`,
              },
            ]
          : [],
      );

/** Roles whose holders a wait asks: the role it names, or those that open what names them there. */
const askedBy = (
  def: Def,
  roles: ReadonlyArray<Role>,
  kind: string,
  wait: C["kinds"][string]["waits"][number],
) => {
  if (wait.who === undefined) {
    const named = knownBy(def, wait.on);
    return roles.filter(({ role }) => named.includes(role));
  }
  const field = nameOf(wait.who);
  const namesThem = (see: Node | undefined) => {
    let found = false;
    if (see !== undefined && field !== undefined)
      walk(see, (one) => {
        found ||= one.op === "cmp" && one.o === "=" && nameOf(one.a) === field && one.b.op === "me";
      });
    return found;
  };
  return roles.filter(({ on }) => on(kind).some((grant) => namesThem(grant.see)));
};

/** The steps a wait holds at from which nothing in these grants leads out of it. */
function stuckAt(
  c: C,
  kindName: string,
  wait: C["kinds"][string]["waits"][number],
  grants: ReadonlyArray<CGrant>,
): ReadonlyArray<string> {
  const kind = c.kinds[kindName]!;
  const tests = parts(wait.while).filter((one) => !asksWho(c, one));
  // Anything else it goes by may change without a step, so only what the step alone decides is judged.
  if (!tests.every((one) => stageOnly(c, kind, one))) return [];
  if (kind.done === undefined || !stageOnly(c, kind, kind.done)) return [];
  const waits = new Set(
    kind.stages.filter(
      (stage) =>
        !finishes(c, kind, stage) && tests.every((one) => atStage(c, kind, one, stage) === true),
    ),
  );
  const moves = Object.entries(kind.d.moves ?? {}).filter(([move]) => does(grants, move));
  const out = new Set<string>();
  for (let size = -1; size !== out.size;) {
    size = out.size;
    for (const [, { from, to }] of moves)
      if (to === "previous" || !waits.has(to) || out.has(to)) for (const one of from) out.add(one);
  }
  return [...waits].filter((stage) => !out.has(stage));
}

function unanswered(c: C, def: Def, roles: ReadonlyArray<Role>, kind: string): ReadonlyArray<Hard> {
  const held = c.kinds[kind]!;
  return held.waits.flatMap((wait) =>
    askedBy(def, roles, kind, wait).flatMap(({ role, on }) => {
      const stuck = stuckAt(c, kind, wait, on(kind));
      if (stuck.length === 0) return [];
      const at = either(stuck.map((stage) => quoted(stageLabel(held, stage))));
      return [
        {
          at: `kinds.${kind}.waits`,
          say: `At ${at}, ${manyOf(def, kind)} wait on ${role}, and no step in ${role}'s do ends that. Add the step that does, or wait on whoever has it.`,
        },
      ];
    }),
  );
}

/** A count of what waits that also counts what its reader is never asked about, such as their own. */
function miscounted(c: C, def: Def): ReadonlyArray<Hard> {
  return Object.keys(def.figures ?? {}).flatMap((name) => {
    const key = Object.hasOwn(c.figures, name) ? name : `${def.space}__${name}`;
    const node = c.figures[key]?.node;
    if (node?.op !== "agg" || node.fn !== "count") return [];
    const counted = parts(node.where);
    const kind = c.kinds[node.kind]!;
    const wait = kind.waits.find((one) => {
      const [theirs, plain] = [true, false].map((mine) =>
        parts(one.while).filter((test) => asksWho(c, test) === mine),
      );
      return (
        theirs!.length > 0 &&
        plain!.length === counted.length &&
        plain!.every((test) => counted.some((other) => Equal.equals(test, other)))
      );
    });
    return wait === undefined
      ? []
      : [
          {
            at: `figures.${name}`,
            say: `${quoted(figureLabel(c, key))} also counts what its reader is never asked to act on, and doesn't say so. Give it the whole test in kinds.${kind.name}.waits, the part with me too.`,
          },
        ];
  });
}

/** What is hard for the people of one Space, by its own roles. */
export function walked(
  company: C,
  def: Def,
  taken: ReadonlyArray<Taken> = [],
): ReadonlyArray<Hard> {
  const c = withHeldRoles(company);
  const roles = offeredIn(def).map((role): Role => {
    const held = [role, ...alsoIn(def, role)].map((one) => heldIn(def.space, one));
    return { role, on: (kind) => held.flatMap((one) => grantsBy(c, one, kind)) };
  });
  const kinds = Object.keys(def.kinds ?? {}).filter((kind) => c.kinds[kind]?.part === undefined);
  return [
    ...kinds.flatMap((kind) => [
      ...onlyOwners(c, def, roles, kind, taken),
      ...uncorrected(c, def, roles, kind),
      ...unanswered(c, def, roles, kind),
    ]),
    ...miscounted(c, def),
  ].map((one) => ({ ...one, at: `${def.space}: ${one.at}` }));
}
