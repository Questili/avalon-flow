// answers.ts: who can do something about what waits on them.
import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineWaitNext } from "@t3tools/contracts/avalonEngineWaits";

import type { C, CKind, Wait } from "../lang.ts";
import { mayPay } from "../service/paying.ts";
import {
  addDoable,
  finishes,
  fitting,
  recordDoables,
  stageLabels,
  toldBy,
} from "../service/shapes.ts";
import { barredAt } from "../service/stageSaid.ts";
import { kindWords } from "../service/words.ts";
import { allReads, grantsBy, topKind } from "../sight.ts";
import { payingFields } from "../takes.ts";
import type { RawRow, Who } from "../types.ts";
import { isReversible, reversibleReads } from "./reversible.ts";

/**
 * Whether these roles let someone answer what a record at this stage waits on them for: change it,
 * or what it takes to be done, as a payment does an invoice. Removing it answers nothing. Without
 * a stage, whether they could at any.
 */
export const mayAnswer = (
  c: C,
  held: ReadonlyArray<string>,
  name: string,
  stage?: string | null,
): boolean => {
  const kind = c.kinds[name]!;
  const { moves = {}, stages = {} } = kind.d;
  const fits = (act: string) => {
    if (act === "add" || act === "reverse") return false;
    if (stage == null) return true;
    return act === "edit"
      ? stages[stage]?.locks !== true
      : moves[act]?.from.includes(stage) === true;
  };
  const isOwn = held.some((role) =>
    grantsBy(c, role, name).some(
      ({ do: acts, see }) =>
        [...acts].some(fits) &&
        (stage == null || see === undefined || !barredAt(c, kind, see, stage)),
    ),
  );
  if (isOwn) return true;
  const beside = [kind.done, ...kind.waits.map((wait) => wait.while)].flatMap((node) =>
    node === undefined ? [] : allReads(c, node, name).map((read) => read.kind),
  );
  return beside.some(
    (of) =>
      c.kinds[of] !== undefined &&
      // Its own parts are changed by whoever changes it.
      topKind(c, of) !== name &&
      held.some((role) => grantsBy(c, role, of).some((grant) => grant.do.size > 0)),
  );
};

type Asking = Parameters<typeof recordDoables>[0] & { readonly now: string; readonly who: Who };

/** The one kind whose records pay this one, starting from what it still has to pay. */
const paidBy = ({ c, rights }: Asking, kind: CKind, paused: ReadonlySet<string>) => {
  const [one, ...others] = Object.values(c.kinds).flatMap((by) => {
    const fields = by.d.posted ? payingFields(kind, by) : undefined;
    return fields && toldBy(by.fields[fields.amount])?.link === fields.link
      ? [{ kind: by.name, space: by.space, ...fields }]
      : [];
  });
  return one !== undefined && others.length === 0 && !paused.has(one.space) && mayPay(rights, one)
    ? one.kind
    : undefined;
};

/** Asks nothing, adds nothing and can be taken back. */
const isOneTap = (one: AvalonEngineDoable) =>
  one.asks.length === 0 &&
  !one.confirm &&
  one.final !== true &&
  one.makes === undefined &&
  one.adds === undefined;

/**
 * What `asking` may do about one of a kind's waits right where it is listed: record what pays it,
 * or make the move its lists offer as a tick. A wait with no day beside others, as "no update for 3
 * days", isn't answered by finishing. `reads` is what `on` needs of a record.
 */
export const nextStep = (
  asking: Asking,
  kind: CKind,
  wait: Wait,
  { money, paused }: { readonly money: boolean; readonly paused: ReadonlySet<string> },
) => {
  const { c, rights } = asking;
  const pays = money ? paidBy(asking, kind, paused) : undefined;
  const answers = wait.until !== undefined || kind.waits.length === 1;
  const tick = recordDoables(asking, kind.name, { edits: [] }).find(
    (one) =>
      answers &&
      one.id === kind.d.tick &&
      isOneTap(one) &&
      one.to !== undefined &&
      finishes(c, kind, one.to),
  );
  if (pays === undefined && tick === undefined) return undefined;
  const rules = pays === undefined ? [] : c.kinds[pays]!.rules;
  const on = (row: RawRow): AvalonEngineWaitNext | undefined => {
    if (pays !== undefined && addDoable(asking, pays, row) !== undefined)
      return { kind: pays, label: kindWords(pays, c.kinds[pays]!.d as never).add };
    if (tick === undefined || row.stage === null) return undefined;
    const direct = tick.back?.[row.stage];
    const back = direct === undefined ? tick.backSteps?.[row.stage] : [direct];
    const done = stageLabels(kind).find((stage) => stage.id === tick.to)?.label;
    if (back === undefined || done === undefined) return undefined;
    if (fitting(c, rights, row, [tick], asking).length === 0) return undefined;
    if (!isReversible(asking, kind, row, tick, back)) return undefined;
    return { kind: kind.name, label: tick.label, tap: { move: tick.id, rev: row.rev, done, back } };
  };
  return {
    reads: [
      ...(tick === undefined ? [] : reversibleReads(asking, kind, tick)),
      ...rules.flatMap(({ node }) =>
        allReads(c, node, pays!).flatMap((read) => (read.kind === kind.name ? [read.name] : [])),
      ),
    ],
    on,
  };
};
