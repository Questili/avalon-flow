import { scene, tap, type } from "./fixtures.ts";

export default scene(
  "expense.discard",
  "Closing an edited expense asks before discarding",
  "money",
  "Discard this expense?",
  {
    phone: "Money → Add → Expense → fill two fields → Close",
    steps: [
      tap("Add"),
      tap("Expense"),
      type("What it was", "Paper sample courier"),
      type("Amount", "1245"),
      tap("Cancel"),
    ],
    covers: ["phone.expense-new.discard"],
  },
);
