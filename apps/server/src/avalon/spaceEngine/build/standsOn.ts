// oxlint-disable effecttsgo/node-builtin-import -- names what a check was about by its content.
import * as NodeCrypto from "node:crypto";

import { ANY, type Def } from "../lang.ts";
import { withoutPromises } from "../promises/builtIn.ts";
import type { Source } from "../types.ts";
import { defsOf } from "./whole.ts";

const keys = (part: object | undefined) => Object.keys(part ?? {});
const shares = (some: ReadonlyArray<string>, others: ReadonlyArray<string>) =>
  some.some((one) => others.includes(one));

/**
 * Whether what one Space does can reach the other, either way: a kind it uses, a Space it holds, a
 * figure of it on a page, a role of the same name, which a check tries as one, or a link to any
 * record there is. Said too often, a check runs once more; never said, it would be trusted wrongly.
 */
const linked = (a: Def, b: Def, bodies: ReadonlyMap<string, string>) => {
  const reaches = (one: Def, other: Def) =>
    shares(keys(one.uses), keys(other.kinds)) ||
    shares(keys(one.kinds), keys(other.kinds)) ||
    one.holds?.includes(other.space) === true ||
    bodies.get(one.space)?.includes(ANY) === true ||
    new RegExp(`\\b${other.space}\\.\\w`).test(bodies.get(one.space) ?? "");
  return shares(keys(a.roles), keys(b.roles)) || reaches(a, b) || reaches(b, a);
};

type Side = {
  readonly sources: ReadonlyArray<Source>;
  readonly asleep: ReadonlySet<string>;
};
/**
 * What a check of these Spaces is about, in one word: them and every Space linked to them, however
 * far, as they are live and as they would be. The rest of the company can change without it.
 */
export const standsOn = (spaces: ReadonlyArray<string>, live: Side, then: Side): string => {
  const { sources, before } = withoutPromises({ sources: then.sources, before: live.sources });
  const both = [
    { ...live, sources: before },
    { ...then, sources },
  ];
  const sides = both.map((side) => ({ ...side, defs: defsOf(side.sources) }));
  const near = new Set(spaces);
  // A set grows while it is read.
  for (const space of near)
    for (const { sources, defs } of sides) {
      const def = defs.get(space);
      if (def === undefined) continue;
      const bodies = new Map(sources.map((one) => [one.space, one.body]));
      for (const other of defs.values()) if (linked(def, other, bodies)) near.add(other.space);
    }
  const hash = NodeCrypto.createHash("sha256");
  for (const { sources, asleep } of sides)
    hash.update(
      JSON.stringify(
        sources
          .filter((one) => near.has(one.space))
          .map((one) => [one.space, asleep.has(one.space), one.body])
          .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
      ),
    );
  return hash.digest("hex").slice(0, 32);
};
