import { replace } from "./list-variants.ts";
import { readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = { web: "/usage", phone: "Open Usage and select the isolated Avalon Flow host" };
const method = "kin.host.cacheDaily";

export const usageFailure = {
  id: "other.usage.cache-failed",
  title: "Usage: the host's cache figures did not load",
  covers: ["web.usage.failed-asyncresult-isfailure-result"],
  as: "owner",
  open,
  rules: [readFault(method, "offline")],
  settle: { text: "Couldn't read Avalon Flow's cache figures. Retry" },
} satisfies SimScenario;

const tokens = { input: 10000, output: 300, cacheRead: 8250, cacheWrite: 1000 };
const noTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export const usageReady = {
  ...usageFailure,
  id: "other.usage.cache-ready",
  title: "Usage: today's and yesterday's cache summary",
  covers: ["web.usage.variant-lines-null"],
  rules: [
    replace(method, {
      localDate: "2026-12-06",
      turns: 12,
      turnsWithoutUsage: 0,
      tokens,
      readShare: 0.825,
      carried: 10,
      fresh: 2,
      freshByReason: { first: 2 },
      turnBudgetUnits: 7200,
      turnCostUsd: null,
      costPerTurnUsd: null,
      upkeep: {
        count: 0,
        failedOrWithoutUsage: 0,
        tokens: noTokens,
        budgetUnits: 0,
        costUsd: null,
        byKind: [],
      },
      byWake: [
        {
          kind: "user_message",
          turns: 12,
          carried: 10,
          fresh: 2,
          postedNothing: 0,
          tokens,
          costUsd: null,
        },
      ],
    }),
  ],
  settle: { text: "By kind of work" },
} satisfies SimScenario;
