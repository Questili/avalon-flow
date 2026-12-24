import { isMap, isSeq, type Document, type YAMLMap } from "yaml";

import { problem, type ProblemLine } from "../build/body.ts";
import { listed, roleWord } from "../build/words.ts";
import type { Def } from "../lang.ts";
import { knownBy } from "../roles.ts";
import { labelOf } from "../service/words.ts";
import {
  asMap,
  flowList,
  grantsAt,
  movesIn,
  stringList,
  takenIn,
  type MoveNode,
} from "./yamlParts.ts";

type Step = { readonly id: string; readonly label: string };

const slugged = (base: string, taken: ReadonlySet<string>) => {
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base}_${n}`;
  return name;
};
/** A move that only comes back to its own step says something else, such as "keep". */
const leads = (move: MoveNode) => !(move.from.length === 1 && move.from[0] === move.to);
const moveLabel = (move: MoveNode, doc: Document) =>
  labelOf(move.id, move.node.toJS(doc) as { words?: unknown });

/**
 * Joins new steps to the ones around them without letting anyone skip a step. A new step leads
 * where the one before it leads. It is reached from that one, and from any other that can already
 * go back to it and on to everything it leads to.
 */
export function joinSteps(input: {
  readonly doc: Document;
  readonly kind: string;
  /** What its records are called. */
  readonly many: string;
  readonly moves: YAMLMap;
  /** Every step in its new order. */
  readonly steps: ReadonlyArray<Step>;
  readonly added: ReadonlyArray<Step>;
  /** Steps where a record is still being worked on. */
  readonly open: ReadonlyArray<string>;
  /** Steps a record can't be at while some field is empty. */
  readonly asking: ReadonlySet<string>;
}): { readonly summary: ReadonlyArray<string>; readonly problems: ReadonlyArray<ProblemLine> } {
  const { doc, kind, many, moves, steps, added, asking } = input;
  const summary: Array<string> = [];
  const problems: Array<ProblemLine> = [];
  const open = new Set(input.open);
  const labels = new Map(steps.map((one) => [one.id, one.label]));

  for (const step of added) {
    const at = steps.findIndex((one) => one.id === step.id);
    const first = at === 0;
    const beside =
      steps.slice(0, at).findLast((one) => open.has(one.id)) ??
      steps.slice(at + 1).find((one) => open.has(one.id));
    if (beside === undefined) {
      problems.push(
        problem(
          `kinds.${kind}.stages.${step.id}`,
          `Every other step is an end or locks the record, so nothing could go on from “${step.label}”. Ask your agent to add it.`,
        ),
      );
      continue;
    }
    const now = movesIn(moves).filter(leads);
    const others = [...open].filter((id) => id !== beside.id);
    const onward = now.filter((move) =>
      move.to === beside.id
        ? others.length > 0 && others.every((id) => move.from.includes(id))
        : move.from.includes(beside.id) && !(first && asking.has(beside.id)),
    );
    const outOf = now.filter((move) => move.from.includes(beside.id));
    const made: Array<string> = [];
    const make = (to: Step, from: ReadonlyArray<string>) => {
      const id = slugged(`to_${to.id}`, new Set(movesIn(moves).map((move) => move.id)));
      moves.set(
        id,
        doc.createNode(
          { words: `Move to ${to.label}`, from: [...from], to: to.id },
          { flow: true },
        ),
      );
      made.push(id);
      return id;
    };

    for (const move of onward) move.node.set("from", flowList(doc, [...move.from, step.id]));
    // New records start at a first step, so the step they used to start at needs a way in.
    const start = first
      ? (onward.find((move) => move.to === beside.id)?.id ?? make(beside, [step.id]))
      : undefined;
    const back = others.filter(
      (id) =>
        now.some((move) => move.to === beside.id && move.from.includes(id)) &&
        onward.every((move) => move.to === id || move.from.includes(id)),
    );
    const reachedFrom = first && back.length === 0 ? [] : [beside.id, ...back];
    const entry = reachedFrom.length === 0 ? undefined : make(step, reachedFrom);
    open.add(step.id);

    const names = [
      ...onward.map((move) => moveLabel(move, doc)),
      ...(start !== undefined && !onward.some((move) => move.id === start)
        ? [`Move to ${beside.label}`]
        : []),
    ];
    const from = listed(reachedFrom.map((id) => `“${labels.get(id) ?? id}”`));
    summary.push(
      `Adds step “${step.label}”, ${first ? `where new ${many} start` : `reached from ${from}`}.${names.length > 0 ? ` From it: ${listed(names)}.` : ""}`,
    );

    const working = new Set(outOf.map((move) => move.id));
    const may: Array<string> = [];
    for (const role of asMap(doc, ["roles"])?.items ?? []) {
      let gained = false;
      for (const grant of isMap(role.value) ? grantsAt(role.value, kind) : []) {
        const acts = stringList(grant.get("do", true));
        if (!acts.some((act) => working.has(act))) continue;
        grant.set("do", flowList(doc, [...new Set([...acts, ...made])]));
        gained = true;
      }
      if (!gained) continue;
      may.push(
        ...knownBy(doc.toJS() as Def, String((role.key as { value?: unknown })?.value ?? role.key)),
      );
    }
    if (may.length > 0)
      summary.push(
        `${listed([...new Set(may)].map(roleWord))} can move ${many} ${entry === undefined ? "on from" : "to"} “${step.label}”.`,
      );

    const stories = doc.getIn(["examples"], true);
    if (!isSeq(stories)) continue;
    const each = stories.items.flatMap((story) => {
      const told = isMap(story) ? story.get("steps", true) : undefined;
      return isMap(story) && isSeq(told) ? [{ story, told }] : [];
    });
    if (start !== undefined) {
      let said = false;
      for (const { story, told } of each)
        told.items = told.items.flatMap((item) => [
          item,
          ...addedHere(item, kind).flatMap((name) => {
            const expect = said ? [] : [{ expect: { [`${name}.done`]: false } }];
            said = true;
            const step = { move: name, by: start, ...takenIn(doc, story, kind, start, [item]) };
            return [...expect, step].map((one) => doc.createNode(one, { flow: true }));
          }),
        ]);
    } else if (entry !== undefined)
      for (const { story, told } of each)
        if (visit(doc, story, told.items, { kind, moves, step, entry, starts: steps[0]!.id }))
          break;
  }
  return { summary, problems };
}

/** The names a story gives records of this kind that this step of it adds. */
const addedHere = (item: unknown, kind: string): ReadonlyArray<string> => {
  if (!isMap(item)) return [];
  const together = item.get("together", true);
  if (isSeq(together)) return together.items.flatMap((one) => addedHere(one, kind));
  return String(item.get("add") ?? "") === kind && item.has("as") ? [String(item.get("as"))] : [];
};

/** Sends one record of a story through the new step, where the rest of the story still holds. */
function visit(
  doc: Document,
  story: YAMLMap,
  items: Array<unknown>,
  at: {
    readonly kind: string;
    readonly moves: YAMLMap;
    readonly step: Step;
    readonly entry: string;
    readonly starts: string;
  },
): boolean {
  const moves = new Map(movesIn(at.moves).map((move) => [move.id, move]));
  const entry = moves.get(at.entry)!;
  const stages = new Map<string, string>();
  for (const [index, item] of items.entries()) {
    const here = addedHere(item, at.kind).map((name) => [name, at.starts] as const);
    if (isMap(item) && item.has("move")) {
      const to = moves.get(String(item.get("by") ?? ""))?.to;
      const name = String(item.get("move"));
      if (to !== undefined && stages.has(name)) here.push([name, to]);
    }
    for (const [name, stage] of here) {
      stages.set(name, stage);
      if (!entry.from.includes(stage)) continue;
      const after = items.slice(index + 1);
      const said = after.findIndex((one) => !(isMap(one) && one.has("expect")));
      const expects = said === -1 ? after.length : said;
      const rest = after.slice(expects);
      const next = rest.findIndex((one) => isMap(one) && String(one.get("move") ?? "") === name);
      const until = next === -1 ? rest : rest.slice(0, next);
      const told = (one: unknown) => JSON.stringify(isMap(one) ? one.toJS(doc) : one) ?? "";
      if (until.some((one) => told(one).includes(`"${name}.stage"`))) continue;
      const by = next === -1 ? undefined : String((rest[next] as YAMLMap).get("by") ?? "");
      if (by !== undefined && !moves.get(by)?.from.includes(at.step.id)) continue;
      const last = expects === 0 ? undefined : after[expects - 1];
      const expect = isMap(last)
        ? (last.toJS(doc) as { expect: Record<string, unknown> }).expect
        : {};
      items.splice(
        index + 1 + expects,
        0,
        doc.createNode(
          {
            move: name,
            by: at.entry,
            ...takenIn(doc, story, at.kind, at.entry, [rest[next], item]),
          },
          { flow: true },
        ),
        doc.createNode(
          { expect: { [`${name}.done`]: false, ...expect, [`${name}.stage`]: at.step.id } },
          { flow: true },
        ),
      );
      return true;
    }
  }
  return false;
}
