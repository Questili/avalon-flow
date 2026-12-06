import { hang, scene, tap, type } from "./fixtures.ts";

export default scene(
  "expense.save-pending",
  "Saving an expense is taking time",
  "money",
  "Saving…",
  {
    rules: [hang("kin.work.newExpense")],
    phone: "Money → Add → Expense → fill the title and amount → Save expense",
    steps: [
      tap("Add"),
      tap("Expense"),
      type("What it was", "Paper sample courier"),
      type("Amount", "1245"),
      tap("Save expense"),
    ],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.pending-kin-work-copy-cancel",
      "web.money-forms-invoice-expense-receipt-budget.pending-kin-work-copy-saving",
      "web.money-forms-invoice-expense-receipt-budget.loading-props-busy",
      "web.money-forms-invoice-expense-receipt-budget.loading-kin-work-copy-saving",
    ],
  },
);
