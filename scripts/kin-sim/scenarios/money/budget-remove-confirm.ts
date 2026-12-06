import { scene } from "./fixtures.ts";
import { budgetRows } from "./ledger-fixtures.ts";

export default scene(
  "budget.remove-confirm",
  "Removing a budget asks first on the phone",
  undefined,
  "Remove this budget?",
  {
    rules: [...budgetRows],
    phone: "Money → More in Money → Budgets → Paper Room → Remove budget",
    covers: ["phone.budget.confirm"],
  },
);
