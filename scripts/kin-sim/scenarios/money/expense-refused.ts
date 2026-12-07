import { failure, scene, tap, type } from "./fixtures.ts";

export default scene(
  "expense.save-refused",
  "The host refused a new expense",
  "money",
  "Avalon Flow is unavailable.",
  {
    rules: [failure("kin.work.newExpense", "unavailable")],
    phone: "Money → Add → Expense → fill the title and amount → Save expense",
    steps: [
      tap("Add"),
      tap("Expense"),
      type("What it was", "Paper sample courier"),
      type("Amount", "1245"),
      tap("Save expense"),
    ],
    covers: [
      "phone.expense-new.problem",
      "web.money-forms-invoice-expense-receipt-budget.banner-error",
    ],
  },
);
