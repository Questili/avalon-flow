// closedNotes.ts: records that are over and can still be given new ones, such as a bill for a closed site.
import * as Schema from "effect/Schema";

import { looseFigures, stoppedMoves } from "../closes.ts";
import { ANY, type C, type CKind } from "../lang.ts";
import { cx, empty, run } from "../reader.ts";
import { allReads } from "../sight.ts";

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The steps at which one is over: locked, or finished by the step alone. */
const endsOf = (c: C, k: CKind): string[] => {
  const { done } = k;
  if (!done) return [];
  const isByStep = allReads(c, done, k.name).every((r) => r.name === "stage" && !r.steps.length);
  const x = cx(c, empty(c, "2026-12-22"));
  const at = (stage: string) => ({
    id: "",
    kind: k.name,
    rev: 1,
    stage,
    cur: "",
    f: {},
    by: "",
    at: "",
    changed: "",
    since: "",
  });
  return k.stages.filter(
    (stage, i) =>
      i > 0 &&
      (k.d.stages?.[stage]?.locks === true || (isByStep && run(x, done, at(stage)) === true)),
  );
};

/** What to ask of whoever wrote it: often it is meant, as a payment for a finished job is. */
export function closedNotes(c: C): string[] {
  return Object.values(c.kinds).flatMap((k) => {
    // Rows of a locked record are refused with it, and what only a step makes comes from that step.
    if (k.part) return [];
    return Object.values(k.fields).flatMap((f) => {
      if (f.ty.t !== "link" || f.ty.to === ANY || !f.d.need || f.d.auto) return [];
      const to = c.kinds[f.ty.to]!;
      const ends = endsOf(c, to);
      if (ends.length === 0) return [];
      const isAsked =
        [...k.rules, ...(k.only.add ?? [])].some((rule) =>
          rule.reads.some(({ steps: [first] }) => first && "up" in first && first.up === f.name),
        ) || to.rules.some((rule) => rule.reads.some((r) => r.kind === k.name));
      if (isAsked) return [];
      const is =
        ends.length === 1
          ? `${f.name}.stage != '${ends[0]}'`
          : `${f.name}.stage not in (${ends.map((stage) => `'${stage}'`).join(", ")})`;
      const say = `That one is ${ends.join(" or ")}.`.replaceAll("_", " ");
      const fix =
        k.d.only_if === undefined
          ? toJson({ set: { [`kinds.${k.name}.only_if`]: { say, is } } })
          : `add a test to its \`only_if\`: "${is}"`;
      return [
        `New ${k.name} can still be added to ${to.name} at ${ends.map((stage) => `"${stage}"`).join(" or ")}. If they shouldn't: ${fix}`,
      ];
    });
  });
}

/** What a closing stops that its author may not have thought of, and what it leaves free. */
export const closingNotes = (c: C): string[] => [
  ...stoppedMoves(c).map(({ by, stage, kind, moves }) => {
    const { still } = c.kinds[by]!.d.stages![stage]!.closes!;
    const set = {
      [`kinds.${by}.stages.${stage}.closes.still`]: {
        ...still,
        [kind]: [...(still?.[kind] ?? []), ...moves],
      },
    };
    return `Once one of the ${by} is ${stage}, ${kind} in it can't do this any more: ${moves.join(", ")}. If they still should: ${toJson({ set })}`;
  }),
  ...looseFigures(c).map(
    ({ figure, by, from }) =>
      `The figure ${figure} can still change for days that ${by} closed, because it goes by ${from}. Keep that on the record when it happens, with a \`start\` or a move's \`sets\``,
  ),
];
