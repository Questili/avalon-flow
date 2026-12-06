import { ORG } from "../../../kin-verify/instance.ts";
import { answer } from "./fixtures.ts";

export const dailyBudget = answer("kin.budget.get", {
  orgId: ORG,
  day: "2026-12-06",
  leadUnits: 1000,
  workerUnits: 0,
  limits: { leadUnits: 1000, workerUnits: 250 },
  usual: { leadUnits: 1000, workerUnits: 250 },
});
