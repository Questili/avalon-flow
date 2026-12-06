import { scene, tap } from "./fixtures.ts";

export default scene(
  "budget.form",
  "New budget for a category or project",
  "money",
  "A monthly limit on paid expenses, in the currency you type.",
  {
    phone: "Money → Add → Set a budget",
    steps: [tap("Add"), tap("Set a budget")],
    covers: [
      "web.money-owed-back.dialog-2",
      "web.money-owed-back.dialog-kin-budgets-add",
      "phone.budget.ready",
    ],
  },
);
