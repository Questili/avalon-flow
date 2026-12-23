// traps.ts: what is written correctly and seldom means what it says.
import type { C } from "../lang.ts";

export type Traps = {
  readonly problems: ReadonlyArray<{ readonly at: string; readonly why: string }>;
  readonly notices: ReadonlyArray<string>;
};

export function trapsIn(c: C): Traps {
  const problems: Array<{ at: string; why: string }> = [];
  const notices: string[] = [];
  for (const k of Object.values(c.kinds))
    for (const [move, m] of Object.entries(k.d.moves ?? {})) {
      if (m.to !== "previous") continue;
      const [first] = k.stages;
      const stay = `To leave each where it is, write one move for each step, with \`to\` that same step.`;
      const at = `kinds.${k.name}.moves.${move}.to`;
      const before = m.from.filter((stage) =>
        Object.values(k.d.moves ?? {}).some(
          (one) => one.to === stage && one.from.some((from) => from !== stage),
        ),
      );
      if (first !== undefined && m.from.includes(first))
        problems.push({
          at,
          why: `\`previous\` is the step one was at before, and a new one at "${first}" has none. ${stay}`,
        });
      // Going back is all that most of these do. One that also asks for something may only want that.
      else if (before.length > 0 && (m.asks?.length || m.offers?.length || m.makes))
        notices.push(
          `"${move}" sends one of the ${k.name} back to the step it was at before ${before.map((stage) => `"${stage}"`).join(" or ")}. ${stay}`,
        );
    }
  for (const [name, { node }] of Object.entries(c.figures)) {
    if (node.op !== "bin" || node.o !== "-") continue;
    const [all, some] = [node.a, node.b];
    if (all.op !== "agg" || some.op !== "agg" || all.fn !== "count" || some.fn !== "count")
      continue;
    if (all.kind === some.kind) continue;
    notices.push(
      `The figure ${name} says how many ${all.kind} are missing and not which. To list them and remind them, give each one a row first: a move that \`makes\` ${some.kind} with \`each\`, then list and count the rows still open`,
    );
  }
  /** Who brings each role, by its Space: two may each have a role called the same. */
  const bringers = new Map<string, string[]>();
  for (const [held, brings] of Object.entries(c.also))
    if (held.includes("/"))
      for (const one of brings) bringers.set(one, [...(bringers.get(one) ?? []), held]);
  const nameOf = (held: string) => held.slice(held.indexOf("/") + 1);
  for (const some of Map.groupBy([...bringers], ([one]) => one.split("/")[0]).values())
    notices.push(
      `Nobody can be given ${some.map(([one, by]) => `${nameOf(one)} (comes with ${by.map(nameOf).join(", ")})`).join(" or ")} alone, because \`also\` brings it. If someone should hold just that, take it out of \`also\``,
    );
  return { problems, notices };
}
