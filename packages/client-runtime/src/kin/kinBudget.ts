import {
  formatKinBudgetUnits,
  KIN_DAILY_LIMIT_STEPS,
  type KinBudget,
  type KinBudgetLimits,
} from "@t3tools/contracts";
import { mFallback, msg, type M, type Msg } from "gt-i18n";

import { kinCount } from "./kinCount.ts";

// What a host that doesn't send its own usual limit means by it; choices scale both.
const FALLBACK_USUAL = { leadUnits: 5_000_000, workerUnits: 6_000_000 };

export const KIN_DAILY_LIMIT = {
  title: msg("Daily limit"),
  detail: msg(
    "How much work your agents do each day. Once they reach it, only your urgent messages run until midnight.",
  ),
  none: msg("No limit"),
  noneAsk: {
    title: msg("Set no daily limit?"),
    detail: msg(
      "With no limit, Avalon Flow never pauses agents for cost. You can see today's use here and set a limit again any time.",
    ),
    confirm: msg("Set no limit"),
    cancel: msg("Cancel"),
  },
  custom: msg("Set elsewhere"),
  failed: msg("Couldn't change the daily limit."),
  waiting: msg("Waiting until tomorrow"),
  reached: msg("Reached"),
  used: msg("Used today"),
};

/** The phone's footer while work waits for tomorrow: the agents held, by name. */
export const kinDailyLimitWaitingFor = (agents: string, resolve: M = mFallback) =>
  resolve(msg`Waiting until tomorrow: ${{ agents }}`);

// Each step's label with its amount, one sentence per step so a language can order it freely.
const STEP_LABELS: Readonly<
  Record<(typeof KIN_DAILY_LIMIT_STEPS)[number]["times"], (units: string) => string | Msg>
> = {
  0.5: (units) => msg`Half the usual (${{ units }} units a day)`,
  1: (units) => msg`The usual (${{ units }} units a day)`,
  2: (units) => msg`Twice the usual (${{ units }} units a day)`,
  5: (units) => msg`Five times the usual (${{ units }} units a day)`,
};

export interface KinDailyLimitChoice {
  readonly value: string;
  readonly label: string;
  readonly limits: KinBudgetLimits;
}

const NO_LIMIT = "none";

/** Choosing no limit is asked once first; any other choice is made at once. */
export const kinDailyLimitAsks = (choice: KinDailyLimitChoice) => choice.value === NO_LIMIT;

/** The limits on offer, with the host's current one first named if it is none of them. */
export function kinDailyLimitChoices(
  budget: KinBudget | null,
  resolve: M = mFallback,
): {
  readonly choices: ReadonlyArray<KinDailyLimitChoice>;
  readonly current: string | null;
} {
  // A teammate's own share is set apart from the steps, so picking one keeps it; No limit is none.
  const teammateUnits = budget?.limits.teammateUnits;
  const usual = budget?.usual ?? FALLBACK_USUAL;
  const kept = teammateUnits === undefined ? {} : { teammateUnits };
  const choices: Array<KinDailyLimitChoice> = [
    {
      value: NO_LIMIT,
      label: resolve(KIN_DAILY_LIMIT.none),
      limits: { leadUnits: null, workerUnits: null, teammateUnits: null },
    },
    ...KIN_DAILY_LIMIT_STEPS.map(({ times }) => {
      const leadUnits = Math.round(usual.leadUnits * times);
      return {
        value: String(times),
        label: resolve(STEP_LABELS[times](formatKinBudgetUnits(leadUnits))),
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
        ? resolve(KIN_DAILY_LIMIT.custom)
        : resolve(msg`${{ units: formatKinBudgetUnits(leadUnits) }} units a day`),
    limits: budget.limits,
  };
  return { choices: [custom, ...choices], current: custom.value };
}

/** Work held for the limit, one line per agent: "Finance: 2 messages, 1 task". */
export function kinDailyLimitWaiting(budget: KinBudget | null): ReadonlyArray<{
  readonly agentId: string;
  readonly name: string;
  readonly line: string;
}> {
  return (budget?.waiting?.agents ?? []).flatMap((agent) => {
    const parts = [
      agent.requests === 0 ? null : kinCount(agent.requests, "message", "messages"),
      agent.tasks === 0 ? null : kinCount(agent.tasks, "task", "tasks"),
      agent.other === 0 ? null : kinCount(agent.other, "other job", "other jobs"),
    ].filter((part) => part !== null);
    return parts.length === 0
      ? []
      : [{ agentId: agent.agentId, name: agent.name, line: parts.join(", ") }];
  });
}

const share = (used: number, limit: number | null) =>
  limit === null
    ? { units: formatKinBudgetUnits(used) }
    : { percent: String(Math.round((used / Math.max(limit, 1)) * 100)) };

/** Today's spend against each limit: "agents 40% of the limit, tasks they started 1.2M units". */
export function kinDailyLimitUsed(budget: KinBudget | null, resolve: M = mFallback): string | null {
  if (budget === null) return null;
  const agents = share(budget.leadUnits, budget.limits.leadUnits);
  const tasks = share(budget.workerUnits, budget.limits.workerUnits);
  // Whole sentences, one per pair, so no language has to join fragments.
  if ("percent" in agents)
    return "percent" in tasks
      ? resolve(
          msg`agents ${{ agents: agents.percent }}% of the limit, tasks they started ${{ tasks: tasks.percent }}% of the limit`,
        )
      : resolve(
          msg`agents ${{ agents: agents.percent }}% of the limit, tasks they started ${{ tasks: tasks.units }} units`,
        );
  return "percent" in tasks
    ? resolve(
        msg`agents ${{ agents: agents.units }} units, tasks they started ${{ tasks: tasks.percent }}% of the limit`,
      )
    : resolve(
        msg`agents ${{ agents: agents.units }} units, tasks they started ${{ tasks: tasks.units }} units`,
      );
}
