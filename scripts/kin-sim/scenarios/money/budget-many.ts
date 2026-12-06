import { scene, tap } from "./fixtures.ts";
import { budgetRows, morePage } from "./ledger-fixtures.ts";

export default scene("budget.many", "Budgets: six projects, one over its limit", morePage, "Over", {
  rules: [...budgetRows],
  phone: "Money → More in Money → Budgets",
  steps: [tap("Budgets")],
  covers: [
    "web.money-owed-back.badge-badge-kin-budgets-overbadge",
    "web.money-owed-back.many-views-length-peek",
    "web.money-owed-back.role-props-canchange",
    "phone.money.budgets.many",
  ],
});
