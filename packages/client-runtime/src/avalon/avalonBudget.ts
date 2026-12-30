import {
  formatAvalonBudgetUnits,
  AVALON_DAILY_LIMIT_STEPS,
  type AvalonBudget,
  type AvalonBudgetLimits,
} from "@t3tools/contracts/avalonLead";
import { avalonCount } from "./avalonCount.ts";
import { avalonLimitsOn } from "./avalonLimitsOff.ts";

// What a host that doesn't send its own usual limit means by it; choices scale both.
const FALLBACK_USUAL = { leadUnits: 5_000_000, workerUnits: 6_000_000 };

export const AVALON_DAILY_LIMIT = {
  title: "Daily limit",
  detail:
    "How much work your agents do each day. Once they reach it, only your urgent messages run until midnight.",
  none: "No limit",
  noneAsk: {
    title: "Set no daily limit?",
    detail:
      "With no limit, Avalon Flow never pauses agents for cost. You can see today's use here and set a limit again any time.",
    confirm: "Set no limit",
  },
  custom: "Set elsewhere",
  failed: "Couldn't change the daily limit.",
  waiting: "Waiting until tomorrow",
  reached: "Reached",
  used: "Used today",
};

export interface AvalonDailyLimitChoice {
  readonly value: string;
  readonly label: string;
  readonly limits: AvalonBudgetLimits;
}

const NO_LIMIT = "none";

/** Choosing no limit is asked once first; any other choice is made at once. */
export const avalonDailyLimitAsks = (choice: AvalonDailyLimitChoice) => choice.value === NO_LIMIT;

/** The limits on offer, with the host's current one first named if it is none of them. */
export function avalonDailyLimitChoices(budget: AvalonBudget | null): {
  readonly choices: ReadonlyArray<AvalonDailyLimitChoice>;
  readonly current: string | null;
} {
  // A teammate's own share is set apart from the steps, so picking one keeps it; No limit is none.
  const teammateUnits = budget?.limits.teammateUnits;
  const usual = budget?.usual ?? FALLBACK_USUAL;
  const kept = teammateUnits === undefined ? {} : { teammateUnits };
  const choices: Array<AvalonDailyLimitChoice> = [
    {
      value: NO_LIMIT,
      label: AVALON_DAILY_LIMIT.none,
      limits: { leadUnits: null, workerUnits: null, teammateUnits: null },
    },
    ...AVALON_DAILY_LIMIT_STEPS.map(({ times, label }) => {
      const leadUnits = Math.round(usual.leadUnits * times);
      return {
        value: String(times),
        label: `${label} (${formatAvalonBudgetUnits(leadUnits)} units a day)`,
        limits: { leadUnits, workerUnits: Math.round(usual.workerUnits * times), ...kept },
      };
    }),
  ];
  if (budget === null) return { choices, current: null };
  const { leadUnits, workerUnits } = budget.limits;
  const match = choices.find(
    (choice) =>
      choice.limits.leadUnits === leadUnits &&
      choice.limits.workerUnits === workerUnits &&
      (choice.value !== NO_LIMIT || (teammateUnits ?? null) === null),
  );
  if (match !== undefined) return { choices, current: match.value };
  const custom = {
    value: "custom",
    label:
      leadUnits === null
        ? AVALON_DAILY_LIMIT.custom
        : `${formatAvalonBudgetUnits(leadUnits)} units a day`,
    limits: budget.limits,
  };
  return { choices: [custom, ...choices], current: custom.value };
}

/** Work held for the limit, one line per agent: "Finance: 2 messages, 1 task". None while limits are off. */
export function avalonDailyLimitWaiting(budget: AvalonBudget | null): ReadonlyArray<{
  readonly agentId: string;
  readonly name: string;
  readonly line: string;
}> {
  if (!avalonLimitsOn(budget)) return [];
  return (budget?.waiting?.agents ?? []).flatMap((agent) => {
    const parts = [
      agent.requests === 0 ? null : avalonCount(agent.requests, "message", "messages"),
      agent.tasks === 0 ? null : avalonCount(agent.tasks, "task", "tasks"),
      agent.other === 0 ? null : avalonCount(agent.other, "other job", "other jobs"),
    ].filter((part) => part !== null);
    return parts.length === 0
      ? []
      : [{ agentId: agent.agentId, name: agent.name, line: parts.join(", ") }];
  });
}

const share = (used: number, limit: number | null) =>
  limit === null
    ? `${formatAvalonBudgetUnits(used)} units`
    : `${Math.round((used / Math.max(limit, 1)) * 100)}% of the limit`;

/**
 * Today's spend against each limit: "agents 40% of the limit, tasks they started 1.2M units".
 */
export function avalonDailyLimitUsed(budget: AvalonBudget | null): string | null {
  if (budget === null) return null;
  const { leadUnits, workerUnits, teammateUnits = null } = budget.limits;
  const teammates = budget.teammateUnits ?? 0;
  const owner = leadUnits === null ? budget.leadUnits : (budget.ownerUnits ?? budget.leadUnits);
  const parts = [`agents ${share(owner, leadUnits)}`];
  if (teammates > 0 || teammateUnits !== null) {
    if (teammateUnits !== null) parts.push(`teammates ${share(teammates, teammateUnits)}`);
    else if (leadUnits !== null)
      parts.push(`combined for teammates ${share(budget.leadUnits, leadUnits)}`);
  }
  parts.push(`tasks they started ${share(budget.workerUnits, workerUnits)}`);
  return parts.join(", ");
}
