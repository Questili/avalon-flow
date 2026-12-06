import failedLimit, { budgetRead } from "./company-daily-limit-failed.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  ...failedLimit,
  id: "other.daily-limit.confirm",
  title: "Company details: confirm changing to no daily limit",
  covers: ["web.confirm-dialog-kin.dialog"],
  rules: [budgetRead],
  steps: failedLimit.steps.slice(0, 2),
  settle: { text: "Set no daily limit?" },
} satisfies SimScenario;
