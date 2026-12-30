import type { AvalonScheduledRow, AvalonScheduledRun } from "@t3tools/contracts/avalonScheduled";

export const scheduledText = {
  agentRuns: "Agent runs",
  justReminds: "Just reminds",
  paused: "Paused",
  failed: "Couldn't run",
  posted: "Posted",
  nothingNew: "Nothing new to report",
  handedOff: "Handed to agent",
  pausedAfterFailures: "Paused after 3 failed runs",
  waits: "Waits until tomorrow: today's runs are used up",
} as const;

export const scheduledBehavior = (agentRuns: boolean) =>
  agentRuns ? scheduledText.agentRuns : scheduledText.justReminds;

export function scheduledPauseLabel(pause: NonNullable<AvalonScheduledRow["pause"]>) {
  if (pause.by?.name) return `Paused by ${pause.by.name}`;
  return pause.note === scheduledText.pausedAfterFailures
    ? scheduledText.pausedAfterFailures
    : scheduledText.paused;
}

export function scheduledOutcome(run: AvalonScheduledRun) {
  switch (run.outcome) {
    case "could_not_run":
      return `${scheduledText.failed}: ${run.reason}`;
    case "posted":
      return scheduledText.posted;
    case "nothing_new":
      return scheduledText.nothingNew;
    case "handed_off":
      return scheduledText.handedOff;
  }
}

export const scheduledAllowance = (allowance: {
  readonly usedToday: number;
  readonly cap: number;
}) => `${allowance.usedToday} of ${allowance.cap} agent runs used today`;

export function scheduledRelativeTime(nextAt: string, now: number): string {
  const minutes = Math.ceil((Date.parse(nextAt) - now) / 60_000);
  if (minutes <= 0) return "Due now";
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return `in ${hours} h${remainder === 0 ? "" : ` ${remainder} min`}`;
  }
  const days = Math.floor(minutes / (24 * 60));
  return `in ${days} ${days === 1 ? "day" : "days"}`;
}
