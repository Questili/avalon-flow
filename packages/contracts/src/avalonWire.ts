import type { AvalonPulseFact } from "./avalonPulse.ts";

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
