import { expenseLists } from "./expense-fixtures.ts";
import { scene, tap } from "./fixtures.ts";

export default scene(
  "expense.category",
  "Choose a category or leave it blank",
  "money",
  "No category",
  {
    setup: expenseLists(),
    steps: [tap("Add"), tap("Expense"), tap("Category")],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.popover-kin-money-forms-expense-nocategory",
    ],
  },
);
