import { replace } from "./list-variants.ts";
import { readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

export const budgetRead = replace("kin.budget.get", {
  orgId: "kin-default",
  day: "2026-12-06",
  leadUnits: 75,
  workerUnits: 0,
  limits: { leadUnits: 100000, workerUnits: 100000 },
  usual: { leadUnits: 100000, workerUnits: 100000 },
});

export default {
  id: "other.daily-limit.refused",
  title: "Company details: the host cannot save a daily limit change",
  covers: [
    "web.daily-limit.failed-failed",
    "web.daily-limit.failed-setfailed-asyncresult-isfailure-outcome",
  ],
  as: "owner",
  open: { web: "/kin?settings=company&at=kin-daily-limit" },
  rules: [budgetRead, readFault("kin.budget.set", "busy")],
  steps: [
    { do: "tap", target: "Daily limit" },
    { do: "tap", target: "No limit" },
    { do: "tap", target: "Set no limit" },
  ],
  settle: { text: "Couldn't change the daily limit." },
} satisfies SimScenario;
