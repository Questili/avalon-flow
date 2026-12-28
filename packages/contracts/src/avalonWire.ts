import type { AvalonDocListRow, AvalonDocRow } from "./avalonDocs.ts";
import type { AvalonPulseFact } from "./avalonPulse.ts";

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
