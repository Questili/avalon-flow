import { scene, tap } from "./fixtures.ts";

export default scene(
  "expense.new",
  "An owner starts a handwritten expense",
  "money",
  "New expense",
  {
    phone: "Money → Add → Expense",
    steps: [tap("Add"), tap("Expense")],
    covers: ["phone.expense-new.ready"],
  },
);
