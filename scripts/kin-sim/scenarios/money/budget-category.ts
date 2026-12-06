import { scene, tap } from "./fixtures.ts";

export default scene(
  "budget.category",
  "A budget can span every category",
  "money",
  "Every category",
  {
    steps: [tap("Add"), tap("Set a budget"), tap("Category")],
    covers: ["web.money-owed-back.popover-kin-budgets-anycategory"],
  },
);
