import { hang, plainMoney, scene, tap } from "./fixtures.ts";
import { budgetRead, morePage } from "./ledger-fixtures.ts";

export default scene(
  "budget.loading",
  "More in Money: waiting for budgets",
  morePage,
  "Loading Budgets",
  {
    rules: [plainMoney, hang(budgetRead)],
    steps: [tap("Budgets")],
    covers: ["web.money-owed-back.loading-state-tag-loading-2"],
  },
);
