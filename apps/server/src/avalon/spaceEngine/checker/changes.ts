// changes.ts: what a new version takes away or opens up, compared with the one that is live.
import * as Equal from "effect/Equal";

import { show, type C, type CKind, type Field } from "../lang.ts";
import { print } from "../formula.ts";
import { asOffered, givesName, isWhole, joined, widened } from "../roles.ts";

export type Changes = {
  readonly problems: ReadonlyArray<{ readonly at: string; readonly say: string }>;
  readonly notices: ReadonlyArray<string>;
};
const words = (names: Iterable<string>) => [...names].map((n) => n.replaceAll("_", " ")).join(", ");
/** What happens to records saved before a field was needed, as `draft` in the engine does it. */
const later = (field: Field, kind: CKind) =>
  `${
    field.start?.op === "lit"
      ? `take "${field.start.v}" at their next change`
      : "will ask for it at their next change"
  }${Object.values(kind.d.stages ?? {}).some((stage) => stage?.locks) ? ", and locked ones go on without it" : ""}`;
const without = (a: Iterable<string>, b: ReadonlySet<string>) => [...a].filter((x) => !b.has(x));

function access(was: C, now: C, role: string, kind: string): string[] {
  const who = words([role]);
  const things = words([kind]);
  const [had, has] = [was.roles[role]?.[kind], now.roles[role]?.[kind]];
  if (!had && !has) return [];
  if (!had) return [`${who} can now open ${things}.`];
  if (!has) return [`${who} can no longer open ${things}.`];
  const [before, after] = [joined(had), joined(has)];
  const out: string[] = [];
  const names = (c: C) =>
    new Set([
      "stage",
      ...Object.keys(c.kinds[kind]!.fields),
      ...Object.keys(c.kinds[kind]!.values),
    ]);
  const shownBefore = before.show ?? names(was);
  const shownAfter = after.show ?? names(now);
  const seesMore = without(shownAfter, shownBefore);
  const seesLess = without(shownBefore, shownAfter).filter((name) => names(now).has(name));
  const some = (isAll: boolean) => (isAll ? things : `some of the ${things}`);
  for (const [on, more] of Map.groupBy(seesMore, (name) => some(isWhole(has, givesName(name)))))
    out.push(`${who} can now see ${words(more)} on ${on}.`);
  if (seesLess.length) out.push(`${who} can no longer see ${words(seesLess)} on ${things}.`);
  const wholeMore = without(after.full, before.full);
  const wholeLess = without(before.full, after.full).filter((name) => shownAfter.has(name));
  if (wholeMore.length)
    out.push(
      `${who} can now see ${words(wholeMore)} on ${things} worked out from records they can't open.`,
    );
  if (wholeLess.length)
    out.push(
      `${who} now sees ${words(wholeLess)} on ${things} worked out only from what they can open.`,
    );
  const doesMore = without(after.do, before.do);
  const doesLess = without(before.do, after.do);
  for (const [on, more] of Map.groupBy(doesMore, (act) =>
    some(isWhole(has, (one) => one.do.has(act))),
  ))
    out.push(`${who} can now do this with ${on}: ${words(more)}.`);
  if (doesLess.length) out.push(`${who} can no longer do this with ${things}: ${words(doesLess)}.`);
  const stayed = [...names(now)].filter((name) => names(was).has(name));
  const wider = widened(had, has, stayed, print);
  const fewer = widened(has, had, stayed, print);
  if (wider.shows.length)
    out.push(`${who} can now see ${words(wider.shows)} on more of the ${things}.`);
  if (wider.does.length)
    out.push(`${who} can now do this with more of the ${things}: ${words(wider.does)}.`);
  if (fewer.shows.length)
    out.push(`${who} can no longer see ${words(fewer.shows)} on some of the ${things}.`);
  if (fewer.does.length)
    out.push(`${who} can no longer do this with some of the ${things}: ${words(fewer.does)}.`);
  const [from, to] = [before.see && print(before.see), after.see && print(after.see)];
  if (from && !to) out.push(`${who} can now open all ${things}, not only those where ${from}.`);
  else if (!from && to) out.push(`${who} can now open only the ${things} where ${to}.`);
  else if (from !== to)
    out.push(`Which ${things} ${who} can open changes from "${from}" to "${to}".`);
  return out;
}

export function changesBetween(was: C, now: C): Changes {
  const problems: Array<{ at: string; say: string }> = [];
  const notices: string[] = [];
  for (const [kind, before] of Object.entries(was.kinds)) {
    const after = now.kinds[kind];
    if (!after) {
      problems.push({
        at: `kinds.${kind}`,
        say: `${words([kind])} are live now and the new version has no place for them. Say where they go.`,
      });
      continue;
    }
    if (!!before.d.posted !== !!after.d.posted)
      problems.push({
        at: `kinds.${kind}.posted`,
        say: `Records that could${before.d.posted ? "n't" : ""} be changed now could${after.d.posted ? "n't" : ""}. Make a new kind instead.`,
      });
    if (before.d.posted) {
      for (const [name, field] of Object.entries(after.fields)) {
        const old = before.fields[name]?.d;
        if (
          !old?.need &&
          (field.d.need || field.d.need_at?.some((stage) => !old?.need_at?.includes(stage)))
        )
          problems.push({
            at: `kinds.${kind}.fields.${name}`,
            say: "Already posted records cannot be edited to supply a new required field. Leave it optional.",
          });
      }
    }
    for (const [stage, names] of Object.entries(before.kept)) {
      const kept = after.kept[stage] ?? [];
      const loose = names.filter((name) => after.values[name] && !kept.includes(name));
      const other = kept.filter(
        (name) =>
          before.values[name] && !Equal.equals(before.values[name].node, after.values[name]!.node),
      );
      if (loose.length)
        notices.push(`${words(loose)} on ${words([kind])} at "${stage}" can change from now on.`);
      if (other.length)
        notices.push(
          `${words(other)} on ${words([kind])} is worked out another way, also on those already at "${stage}".`,
        );
    }
    for (const stage of before.stages)
      if (!after.stages.includes(stage))
        problems.push({
          at: `kinds.${kind}.stages.${stage}`,
          say: `${words([kind])} can be at "${stage}" now, and the new version has no such stage. Say where they go.`,
        });
    for (const [name, field] of Object.entries(before.fields)) {
      const next = after.fields[name];
      const at = `kinds.${kind}.fields.${name}`;
      if (!next) {
        notices.push(
          `${words([kind])} no longer have ${words([name])}. What people wrote there stops being shown.`,
        );
        continue;
      }
      if (field.ty.t === "choice" && next.ty.t === "choice") {
        const kept = new Set(next.ty.of);
        const gone = field.ty.of.filter((x) => !kept.has(x));
        if (gone.length)
          problems.push({
            at,
            say: `${words([kind])} can have ${words([name])} "${gone.join('", "')}" now, and the new version has no such choice. Say what they become.`,
          });
      } else if (show(field.ty) !== show(next.ty))
        problems.push({
          at,
          say: `This holds ${show(field.ty)} now and would hold ${show(next.ty)}. Add a new field instead.`,
        });
      if (next.d.need && !field.d.need)
        notices.push(
          `${words([name])} is now needed on ${words([kind])}. Those without it ${later(next, after)}.`,
        );
    }
    for (const [name, field] of Object.entries(after.fields))
      if (!before.fields[name] && field.d.need)
        notices.push(
          `${words([kind])} now need ${words([name])}. The ones you have ${later(field, after)}.`,
        );
  }
  for (const figure of Object.keys(was.figures))
    if (!now.figures[figure]) notices.push(`The figure ${words([figure])} goes away.`);
  const [had, has] = [asOffered(was), asOffered(now)];
  for (const role of new Set([...Object.keys(had.roles), ...Object.keys(has.roles)]))
    for (const kind of Object.keys(now.kinds)) notices.push(...access(had, has, role, kind));
  return { problems, notices };
}
