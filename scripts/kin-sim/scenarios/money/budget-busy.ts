import { busy, plainMoney, scene, tap } from "./fixtures.ts";
import { budgetRead, morePage } from "./ledger-fixtures.ts";

export default scene(
  "budget.busy",
  "Budgets: temporarily unavailable",
  morePage,
  "Couldn't load budgets.",
  {
    rules: [plainMoney, busy(budgetRead)],
    phone: "Money → More in Money → Budgets",
    steps: [tap("Budgets")],
    covers: ["phone.money.budgets.budgets-failed-busy"],
  },
);
