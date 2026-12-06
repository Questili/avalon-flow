import { hang, scene, tap } from "./fixtures.ts";
import { budgetRows, budgetSave, morePage } from "./ledger-fixtures.ts";

export default scene(
  "budget.remove-pending",
  "Removing a budget is waiting for the host",
  morePage,
  "Change budget",
  {
    rules: [...budgetRows, hang(budgetSave)],
    steps: [tap("Budgets"), tap("Change budget: Paper Room"), tap("Remove budget")],
    covers: [
      "web.money-owed-back.pending-kin-budgets-remove",
      "web.money-owed-back.pending-kin-work-copy-cancel-2",
      "web.money-owed-back.pending-kin-budgets-save",
    ],
  },
);
