import type { AvalonDocListRow, AvalonDocRow } from "./avalonDocs.ts";
import type {
  AvalonPulseChange,
  AvalonPulseFact,
  AvalonPulseOutline,
  AvalonPulseScreenRead,
} from "./avalonPulse.ts";

/** The server's side of `acceptSlimLatest`: what a row's line says, and no more. */
export const avalonSlimDocRow = (row: AvalonDocRow): AvalonDocListRow => ({
  ...row,
  latest: {
    version: row.latest.version,
    at: row.latest.at,
    kind: row.latest.kind,
    summary: row.latest.summary,
    provenance: { by: row.latest.provenance.by },
    ...(row.latest.afterReading !== undefined ? { afterReading: row.latest.afterReading } : {}),
  },
});

/** Senses a screen puts first, and calls late. */
export const AVALON_PULSE_URGENT: ReadonlySet<AvalonPulseFact["sense"]> = new Set<
  AvalonPulseFact["sense"]
>([
  "task_late",
  "theirs_late",
  "invoice_overdue",
  "budget_over",
  "task_stuck",
  "goal_behind",
  "milestone_late",
]);

/** The task a fact's row opens, when it opens one. */
const avalonPulseFactRecord = (fact: AvalonPulseFact): string | null =>
  fact.family === "goals" || fact.subject.kind !== "record" ? null : fact.subject.key;

/**
 * The server's side of a screen's `limit`: the first `limit` open facts in the order Needs you
 * shows them (urgent first, money last, as sensed otherwise), every handled one after them, and
 * the outline of all of them.
 */
export function avalonPulsePage<F extends AvalonPulseFact>(
  facts: ReadonlyArray<F>,
  limit: number,
): { readonly facts: ReadonlyArray<F>; readonly outline: AvalonPulseOutline } {
  // "N more not listed" closes its group on every page and is no thing to answer.
  const more = facts.filter((fact) => fact.sense === "sense_overflow");
  const open = facts.filter((fact) => fact.handled === null && fact.sense !== "sense_overflow");
  const rank = (fact: F) =>
    (fact.family === "money" ? 2 : 0) + (AVALON_PULSE_URGENT.has(fact.sense) ? 0 : 1);
  const money = open.filter((fact) => fact.family === "money");
  return {
    facts: [
      ...[...open].sort((a, b) => rank(a) - rank(b)).slice(0, limit),
      ...more,
      ...facts.filter((fact) => fact.handled !== null && fact.sense !== "sense_overflow"),
    ],
    outline: {
      open: open.length,
      money: money.length,
      moneyUrgent: money.some((fact) => AVALON_PULSE_URGENT.has(fact.sense)),
      records: [...new Set(facts.flatMap((fact) => avalonPulseFactRecord(fact) ?? []))],
      invoiceOverdue: facts.some((fact) => fact.key.startsWith("invoice_overdue:")),
    },
  };
}

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((key, index) => key === b[index]);

/** The held order less `removed`, then the new keys in their order: what `order` may leave out. */
const avalonPulseNaturalOrder = (
  held: ReadonlyArray<string>,
  removed: ReadonlySet<string>,
  updated: ReadonlyArray<AvalonPulseFact>,
) => {
  const kept = held.filter((key) => !removed.has(key));
  const known = new Set(kept);
  return [...kept, ...updated.map((fact) => fact.key).filter((key) => !known.has(key))];
};

/**
 * What moved from the page `held` to `next`, as `avalon.pulse.subscribe` sends it; null when nothing
 * a screen shows did. `avalonPulseApply(held, change)` gives `next` back.
 */
export function avalonPulseDiff(
  held: AvalonPulseScreenRead,
  next: AvalonPulseScreenRead,
): Omit<AvalonPulseChange, "_tag" | "hash"> | null {
  const before = new Map(held.facts.map((fact) => [fact.key, JSON.stringify(fact)]));
  const nextKeys = new Set(next.facts.map((fact) => fact.key));
  const removed = held.facts.map((fact) => fact.key).filter((key) => !nextKeys.has(key));
  const updated = next.facts.filter((fact) => before.get(fact.key) !== JSON.stringify(fact));
  const order = next.facts.map((fact) => fact.key);
  const natural = avalonPulseNaturalOrder(
    held.facts.map((fact) => fact.key),
    new Set(removed),
    updated,
  );
  const outlineMoved = JSON.stringify(held.outline) !== JSON.stringify(next.outline);
  const asideMoved = JSON.stringify(held.setAside ?? []) !== JSON.stringify(next.setAside ?? []);
  const orderMoved = !sameKeys(natural, order);
  const countMoved = held.tasksNeedsYou !== next.tasksNeedsYou;
  if (
    removed.length === 0 &&
    updated.length === 0 &&
    !orderMoved &&
    !outlineMoved &&
    !asideMoved &&
    !countMoved &&
    held.total === next.total
  )
    return null;
  return {
    asOf: next.asOf,
    total: next.total,
    ...(outlineMoved && next.outline !== undefined ? { outline: next.outline } : {}),
    ...(asideMoved ? { setAside: next.setAside ?? [] } : {}),
    ...(countMoved && next.tasksNeedsYou !== undefined
      ? { tasksNeedsYou: next.tasksNeedsYou }
      : {}),
    updated,
    removed,
    ...(orderMoved ? { order } : {}),
  };
}

/** The page `held` with `change` applied: what the host read when it sent it. */
export function avalonPulseApply(
  held: AvalonPulseScreenRead,
  change: Omit<AvalonPulseChange, "_tag" | "hash">,
): AvalonPulseScreenRead {
  const byKey = new Map(held.facts.map((fact) => [fact.key, fact]));
  for (const key of change.removed) byKey.delete(key);
  for (const fact of change.updated) byKey.set(fact.key, fact);
  const order =
    change.order ??
    avalonPulseNaturalOrder(
      held.facts.map((fact) => fact.key),
      new Set(change.removed),
      change.updated,
    );
  const outline = change.outline ?? held.outline;
  const setAside = change.setAside ?? held.setAside;
  const tasksNeedsYou = change.tasksNeedsYou ?? held.tasksNeedsYou;
  return {
    asOf: change.asOf,
    total: change.total,
    facts: order.flatMap((key) => byKey.get(key) ?? []),
    ...(outline === undefined ? {} : { outline }),
    ...(setAside === undefined ? {} : { setAside }),
    ...(tasksNeedsYou === undefined ? {} : { tasksNeedsYou }),
  };
}
