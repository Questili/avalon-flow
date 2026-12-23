// traps.ts: what is written correctly and seldom means what it says.
import { inside, type C, type Node } from "../lang.ts";

export type Traps = {
  readonly problems: ReadonlyArray<{ readonly at: string; readonly why: string }>;
  readonly notices: ReadonlyArray<string>;
};

/** What a test says isn't `me`, however it is reached. */
const awayFrom = (node: Node, isNot: boolean) => {
  if (node.op !== "cmp" || node.o !== (isNot ? "=" : "!=")) return undefined;
  let held = node.a.op === "me" ? node.b : node.b.op === "me" ? node.a : undefined;
  while (held?.op === "via" || held?.op === "this") held = held.x;
  return held;
};
/** Tests that must all hold, taken apart. */
const together = (c: C, node: Node, isNot = false): ReadonlyArray<readonly [Node, boolean]> => {
  if (node.op === "not") return together(c, node.a, !isNot);
  if (node.op === (isNot ? "or" : "and"))
    return [...together(c, node.a, isNot), ...together(c, node.b, isNot)];
  const named = node.op === "value" ? c.kinds[node.kind]?.values[node.name]?.node : undefined;
  return named === undefined ? [[node, isNot]] : together(c, named, isNot);
};
/** The fields that alone turn someone away: with no test beside them of who added that record. */
const alone = (
  c: C,
  tests: ReturnType<typeof together>,
  kept: ReadonlySet<string> = new Set(),
): ReadonlyArray<Extract<Node, { op: "field" }>> => {
  const away = tests.map(([node, isNot]) => awayFrom(node, isNot));
  const added = away.flatMap((one) =>
    one?.op === "fact" && one.name === "added_by" ? [one.kind] : [],
  );
  const all = new Set([...kept, ...added]);
  return tests.flatMap(([node, isNot], at) => {
    const one = away[at];
    if (one !== undefined) return one.op === "field" && !all.has(one.kind) ? [one] : [];
    return inside(node).flatMap((each) => alone(c, together(c, each, isNot), all));
  });
};

/** How this field comes to name someone else than whoever added the record, if it can. */
const handedOn = (c: C, kind: string, name: string) => {
  const k = c.kinds[kind];
  const field = k?.fields[name];
  if (k === undefined || field === undefined) return undefined;
  if (field.d.who_set !== undefined) return `someone else changes ${field.d.who_set}`;
  if (field.start?.op !== "me") return undefined;
  const move = Object.keys(k.sets).find((one) =>
    k.sets[one]!.some(
      ({ name: set, node }) => set === name && !(node.op === "fact" && node.name === "added_by"),
    ),
  );
  return move && `someone else uses ${move}`;
};

/** Steps that turn away whoever entered a record, by a field that forgets them. */
const forgetful = (c: C): Traps["problems"] =>
  Object.values(c.kinds).flatMap((k) =>
    Object.entries(k.only).flatMap(([step, rules]) => {
      const tests = rules.flatMap((rule) => together(c, rule.node));
      return alone(c, tests).flatMap((one) => {
        const how = handedOn(c, one.kind, one.name);
        if (how === undefined) return [];
        const link = one.kind === k.name ? "" : "the link and a dot, then ";
        const place = step === "add" ? `kinds.${k.name}` : `kinds.${k.name}.moves.${step}`;
        return [
          {
            at: `${place}.only_if`,
            why: `${one.name} names someone new once ${how}, and then whoever added the record may do this to it. Write ${link}\`added_by != me and\` in front: that never changes.`,
          },
        ];
      });
    }),
  );

export function trapsIn(c: C): Traps {
  const problems: Array<{ at: string; why: string }> = [...forgetful(c)];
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
