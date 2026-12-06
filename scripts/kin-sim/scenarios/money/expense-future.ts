import { scene, tap, type } from "./fixtures.ts";

export default scene(
  "expense.future",
  "An expense scheduled for a future day is not paid",
  "money",
  "A day still ahead saves it as to pay.",
  {
    steps: [
      tap("Add"),
      tap("Expense"),
      type("What it was", "Paper sample courier"),
      type("Amount", "1245"),
      type("Paid on", "2099-01-04"),
    ],
    covers: ["web.money-forms-invoice-expense-receipt-budget.variant-draft-paidon-today"],
  },
);
